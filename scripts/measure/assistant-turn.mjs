// What Otea itself adds between a person's message and the assistant's first word, measured with no
// model and no tokens: real processes on a throwaway Otea home, never the person's own.
//
//   node scripts/measure/assistant-turn.mjs --pkg <package> [--size small|large] [--runs 20]
//        [--label <name>] [--seed <checkout>] [--out <file.json>] [--trace]
//   node scripts/measure/assistant-turn.mjs pack <checkout> <outdir>
//
// `pack` builds what the npm package runs (bin/, the bundled dist/, presets/, schemas/) from a
// checkout, so a run measures the bundle a person gets, not the source. `--pkg` is such a folder (or
// a checkout, which runs its source). `--seed` is a checkout whose source fills the large project
// (default: this one). Everything else is the path itself, in the order it happens:
//
//   1. the person's message, by the desk's route (POST /conversation/messages, signed in);
//   2. the assistant's `otea wait --assistant`, already waiting, notices it and ends;
//   3. what the assistant runs after the wake: `otea conversation` only when the wake did not carry
//      the person's words, then `otea say --reply-to`;
//   4. the page: a desk's live stream (SSE) says `change`, the page reads /conversation, and the
//      words are there.
//
// Each command runs the way a harness runs it: a process called claude-code that starts every command
// line in a shell of its own, so Otea's checks of who speaks as the assistant (the process table, the
// noted session) are the real ones. Times are in ms, from this process's clock; the median and the
// worst of the runs are printed, with the machine's idle processor before and during.
//
// --trace also runs each command once under scripts/measure/trace.mjs and says, per command, when
// its code started, which processes it ran and for how long, when it opened the database and when
// the first byte left it.
import { spawn, spawnSync } from 'node:child_process';
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:net';
import { cpus, platform, release, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const checkoutRoot = resolve(here, '..', '..');

// --- pack ---------------------------------------------------------------------------------------

async function pack(checkout, out) {
  const root = resolve(checkout);
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  const { buildCli } = await import(pathToFileURL(join(root, 'scripts', 'build-cli.mjs')).href);
  await buildCli(join(out, 'dist', 'cli'));
  for (const name of ['bin', 'presets', 'schemas', 'whats-new', 'docs']) {
    if (existsSync(join(root, name)))
      cpSync(join(root, name), join(out, name), { recursive: true });
  }
  copyFileSync(join(root, 'package.json'), join(out, 'package.json'));
  if (existsSync(join(root, 'ui', 'dist'))) {
    cpSync(join(root, 'ui', 'dist'), join(out, 'ui', 'dist'), { recursive: true });
  }
}

// --- the harness: a process called claude-code that runs each line in a shell of its own --------

const HARNESS = `
const { spawn } = require('node:child_process');
const clock = () => performance.timeOrigin + performance.now();
const win = process.platform === 'win32';
process.on('message', ({ id, line, cwd, env }) => {
  const shell = spawn(win ? 'cmd.exe' : 'sh', win ? ['/d', '/s', '/c', '"' + line + '"'] : ['-c', line], {
    cwd, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, windowsVerbatimArguments: win,
  });
  const sent = clock();
  let out = '', err = '', first;
  shell.stdout.setEncoding('utf8').on('data', (t) => { first ??= clock(); out += t; });
  shell.stderr.setEncoding('utf8').on('data', (t) => { err += t; });
  shell.on('close', (code) => process.send({ id, sent, first, ended: clock(), code, out, err }));
});
process.send({ ready: true });
setTimeout(() => {}, 3600_000);
`;

function startHarness(dir) {
  const script = join(dir, 'claude-code.js');
  writeFileSync(script, HARNESS);
  const child = spawn(process.execPath, [script], { stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
  const waiting = new Map();
  let next = 1;
  child.on('message', (message) => {
    if (message.ready) return;
    waiting.get(message.id)?.(message);
    waiting.delete(message.id);
  });
  return {
    child,
    // Runs a command line; resolves with its times and output when the shell ends.
    run(line, cwd, env) {
      const id = next++;
      const done = new Promise((resolveRun) => waiting.set(id, resolveRun));
      child.send({ id, line, cwd, env });
      return done;
    },
  };
}

// --- helpers ------------------------------------------------------------------------------------

const clock = () => performance.timeOrigin + performance.now();
const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};
const worst = (values) => Math.max(...values);

function freePort() {
  return new Promise((resolvePort, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolvePort(port));
    });
  });
}

// The processor's time so far, and the share of it that was idle between two readings.
const cpuTimes = () =>
  cpus().reduce(
    (sum, { times }) => ({
      idle: sum.idle + times.idle,
      all: sum.all + times.user + times.nice + times.sys + times.idle + times.irq,
    }),
    { idle: 0, all: 0 },
  );
const idleSince = (before, after = cpuTimes()) =>
  Math.round((100 * (after.idle - before.idle)) / (after.all - before.all));

async function idleOver(ms) {
  const before = cpuTimes();
  await sleep(ms);
  return idleSince(before);
}

const quote = (text) => (text.includes(' ') ? `"${text}"` : text);

// --- the flow -----------------------------------------------------------------------------------

async function measure(options) {
  const { pkg, size, runs, trace } = options;
  const base = mkdtempSync(join(tmpdir(), 'otea-measure-'));
  const home = join(base, 'home');
  const project = join(base, 'project');
  mkdirSync(home);
  mkdirSync(project);
  const env = { ...process.env, OTEA_HOME: home, NO_COLOR: '1' };
  for (const name of ['OTEA_AGENT', 'OTEA_AS', 'OTEA_PROJECT', 'OTEA_PROJECT_ID', 'CI'])
    delete env[name];
  const bin = join(pkg, 'bin', 'otea.mjs');
  const node = process.execPath;
  const otea = (args, extra = {}) =>
    spawnSync(node, [bin, ...args], {
      cwd: project,
      env: { ...env, ...extra },
      encoding: 'utf8',
      windowsHide: true,
    });
  const must = (result, what) => {
    if (result.status !== 0) throw new Error(`${what} failed: ${result.stderr || result.stdout}`);
    return result.stdout;
  };
  let server;
  let harness;
  try {
    spawnSync('git', ['init', '-q'], { cwd: project, windowsHide: true });
    must(otea(['init']), 'otea init');
    must(otea(['profile', '--role', 'assistant', '--as', 'sol']), 'otea profile');
    if (size === 'large') {
      must(
        spawnSync(
          node,
          [
            '--disable-warning=ExperimentalWarning',
            join(here, 'seed-project.mjs'),
            options.seed,
            '300',
            '2000',
          ],
          { cwd: project, env, encoding: 'utf8', windowsHide: true },
        ),
        'seeding the large project',
      );
    }
    const port = await freePort();
    server = spawn(node, [bin, 'serve', '--daemon', '--no-owner', '--port', String(port)], {
      cwd: project,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    let log = '';
    server.stdout.on('data', (chunk) => (log += chunk));
    server.stderr.on('data', (chunk) => (log += chunk));
    const projectId = await new Promise((ok, fail) => {
      const timer = setTimeout(() => fail(new Error(`the server did not start: ${log}`)), 30000);
      const look = setInterval(() => {
        const found = /\/p\/([^/\s]+)\//.exec(log);
        if (found) {
          clearTimeout(timer);
          clearInterval(look);
          ok(found[1]);
        }
      }, 50);
    });
    const origin = `http://127.0.0.1:${port}`;
    // Signed in as a program of that home is, with a single-use link. A packed Otea older than
    // sessions takes the home's own key as its cookie.
    const { signInByLink } = await import('../../src/server/signin-links.ts');
    const key = () => readFileSync(join(home, 'ui-token'), 'utf8').trim();
    const cookie = await signInByLink(origin, home, 'OteaMeasure').catch(
      () => `otea_session_${port}=${key()}`,
    );
    const headers = {
      cookie,
      origin,
      'content-type': 'application/json',
    };
    const api = (path, init = {}) =>
      fetch(`${origin}/p/${projectId}/api${path}`, {
        ...init,
        headers: { ...headers, ...init.headers },
      });

    harness = startHarness(base);
    const line = (args) => `${quote(node)} ${quote(bin)} ${args}`;
    const traced = (args) =>
      `${quote(node)} --import ${quote(pathToFileURL(join(here, 'trace.mjs')).href)} ${quote(bin)} ${args}`;

    // The desk's live stream and the page's reading of the conversation after each change.
    let watching = { marker: '', at: undefined };
    const stream = new AbortController();
    const page = async () => {
      if (!watching.marker || watching.at !== undefined) return;
      const answer = await api('/conversation?limit=20');
      const text = await answer.text();
      if (watching.marker && watching.at === undefined && text.includes(watching.marker)) {
        watching.at = clock();
      }
    };
    (async () => {
      const response = await fetch(`${origin}/p/${projectId}/api/stream`, {
        headers,
        signal: stream.signal,
      });
      const decoder = new TextDecoder();
      for await (const chunk of response.body) {
        if (decoder.decode(chunk).includes('event: change')) void page().catch(() => {});
      }
    })().catch(() => {});
    // A reading that does not wait for a change too, once a second: a missed event costs a second.
    const safety = setInterval(() => void page().catch(() => {}), 1000);

    const listening = async () => {
      for (let tries = 0; tries < 600; tries++) {
        const body = await (await api('/conversation?limit=1')).json();
        if (body.assistant?.state === 'listening') return;
        await sleep(50);
      }
      throw new Error('the assistant never read as listening');
    };

    const idleBefore = await idleOver(2000);
    const samples = [];
    const traces = join(base, 'traces.jsonl');
    // Two runs to warm up (the compile cache, the page cache, the first listing), then the ones counted.
    const total = runs + 2;
    const cpuAtStart = cpuTimes();
    for (let run = 0; run < total; run++) {
      const traceEnv = (name) => ({ ...env, OTEA_TRACE_FILE: traces, OTEA_TRACE_NAME: name });
      const waiting = harness.run(
        trace && run === total - 1
          ? traced('wait --assistant --as sol')
          : line('wait --assistant --as sol'),
        project,
        trace && run === total - 1 ? traceEnv('wait') : env,
      );
      await listening();
      // The wait's poll has a phase: the message lands at a different point of it each run.
      await sleep(200 + ((run * 53) % 250));
      const marker = `reply-${run}-${Math.random().toString(36).slice(2, 8)}`;
      watching = { marker, at: undefined };
      // Longer than what a wake quotes of a message, and ending in a word only this run has.
      const end = `end-${run}-${Math.random().toString(36).slice(2, 8)}`;
      const person = `Could you look at task 3, run ${run}? ${'It matters, and here is why. '.repeat(8)}${end}`;
      const sentAt = clock();
      const posted = await api('/conversation/messages', {
        method: 'POST',
        body: JSON.stringify({ text: person }),
      });
      const postedAt = clock();
      const { id } = await posted.json();
      const woke = await waiting;
      const steps = { wait: woke };
      // The wake carries the person's words whole, or the assistant reads them with `conversation`.
      if (!woke.out.includes(end)) {
        steps.conversation = await harness.run(
          (trace && run === total - 1 ? traced : line)('conversation --as sol'),
          project,
          trace && run === total - 1 ? traceEnv('conversation') : env,
        );
      }
      const said = await harness.run(
        (trace && run === total - 1 ? traced : line)(`say ${marker} --reply-to ${id} --as sol`),
        project,
        trace && run === total - 1 ? traceEnv('say') : env,
      );
      steps.say = said;
      if (said.code !== 0) throw new Error(`say failed: ${said.err || said.out}`);
      for (let tries = 0; watching.at === undefined && tries < 100; tries++) {
        await page().catch(() => {});
        if (watching.at === undefined) await sleep(20);
      }
      if (watching.at === undefined) throw new Error('the page never had the words');
      if (run >= 2) {
        const conv = steps.conversation;
        samples.push({
          // The desk's route: the message sent, the answer back.
          post: postedAt - sentAt,
          // The wait: from the message accepted to its first word, and to the process's end.
          wake_out: woke.first - postedAt,
          wake_end: woke.ended - woke.first,
          // `conversation`, when the wake did not carry the words.
          conversation: conv ? conv.ended - conv.sent : 0,
          // `say`: its shell started to its first word, and to its end.
          say_out: said.first - said.sent,
          say_end: said.ended - said.first,
          // The page: after say's end (negative: the page had the words first).
          page: watching.at - said.ended,
          total: watching.at - sentAt,
          carried: conv ? 0 : 1,
        });
      }
    }
    const idleDuring = idleSince(cpuAtStart);
    clearInterval(safety);
    stream.abort();

    const tracesOf = existsSync(traces)
      ? readFileSync(traces, 'utf8')
          .trim()
          .split('\n')
          .map((each) => JSON.parse(each))
      : [];
    return { samples, idleBefore, idleDuring, tracesOf };
  } finally {
    // Only what this run started: the server by its own command, the harness by its handle.
    try {
      otea(['serve', 'stop']);
    } catch {}
    try {
      server?.kill();
    } catch {}
    try {
      harness?.child.kill();
    } catch {}
    await sleep(800);
    try {
      rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
    } catch (error) {
      console.error(`left in the temp folder: ${base} (${error.code})`);
    }
  }
}

// --- report -------------------------------------------------------------------------------------

const PIECES = [
  ['post', "the desk's route accepts the message"],
  ['wake_out', 'message accepted -> the wait prints its wake'],
  ['wake_end', 'the wait printed -> its process ended'],
  ['conversation', '`otea conversation` (0 when the wake carried the words)'],
  ['say_out', '`otea say`: started -> its answer printed'],
  ['say_end', '`otea say`: printed -> its process ended'],
  ['page', 'say ended -> the page has the words'],
  ['total', 'the person sent -> the page has the words'],
];

function report(label, size, result) {
  const lines = [
    `${label} | ${platform()} ${release()} | node ${process.version} | ${size} project | ${result.samples.length} runs | idle processor ${result.idleBefore}% before, ${result.idleDuring}% during`,
  ];
  for (const [key, about] of PIECES) {
    const values = result.samples.map((sample) => sample[key]);
    lines.push(
      `  ${key.padEnd(13)} median ${String(Math.round(median(values))).padStart(6)}  worst ${String(Math.round(worst(values))).padStart(6)}   ${about}`,
    );
  }
  const carried = result.samples.filter((sample) => sample.carried).length;
  lines.push(
    `  the wake carried the person's words in ${carried} of ${result.samples.length} runs`,
  );
  for (const trace of result.tracesOf) {
    lines.push(`  trace otea ${trace.argv.join(' ')}`);
    lines.push(
      `    ${trace.modules} files loaded between ${trace.firstLoad} and ${trace.lastLoad} ms`,
    );
    for (const event of trace.events) {
      lines.push(
        `    ${String(event.at).padStart(8)} ms  ${event.what}${event.ms === undefined ? '' : `  (${event.ms} ms)`}`,
      );
    }
  }
  return lines.join('\n');
}

// --- main ---------------------------------------------------------------------------------------

function argsOf(argv) {
  const found = {};
  const rest = [];
  for (let at = 0; at < argv.length; at++) {
    const token = argv[at];
    if (!token.startsWith('--')) rest.push(token);
    else if (token === '--trace') found.trace = true;
    else found[token.slice(2)] = argv[++at];
  }
  return { found, rest };
}

const { found, rest } = argsOf(process.argv.slice(2));
if (rest[0] === 'pack') {
  await pack(rest[1], resolve(rest[2]));
} else {
  const pkg = resolve(found.pkg ?? checkoutRoot);
  const size = found.size ?? 'small';
  const result = await measure({
    pkg,
    size,
    runs: Number(found.runs ?? 20),
    trace: found.trace === true,
    seed: resolve(found.seed ?? checkoutRoot),
  });
  const text = report(found.label ?? pkg, size, result);
  process.stdout.write(`${text}\n`);
  if (found.out) {
    writeFileSync(
      found.out,
      `${JSON.stringify({ label: found.label ?? pkg, size, platform: platform(), ...result }, null, 1)}\n`,
    );
  }
}
