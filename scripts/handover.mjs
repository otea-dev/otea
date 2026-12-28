// The hand-over between programs: one agent leaves an item half done and its program is ended, another
// program takes it over and must be told who held it, what its copy holds and what the first one left
// written. The two programs are fakes (no model, no quota): each is a Node process of its own, named as
// a harness, so Otea notes it as the agent's session the way it does a real one.
//
//   node scripts/handover.mjs            the whole relay; exit 1 names what was not told
//   node scripts/handover.mjs --manual   leaves the item half done and prints how to hand it to a
//                                        real program (that run uses your own quota)
//
// src/cli/handover-relay.test.ts runs it, so a release does not go out with the hand-over broken.
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const BIN = fileURLToPath(new URL('../bin/otea.mjs', import.meta.url));
const NOTE = 'Tried raising the bar; the keyboard still covers it. Left: use the visible height.';
const manual = process.argv.includes('--manual');

const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'otea-handover-')));
const cwd = join(root, 'shop');
const home = join(root, 'home');
for (const dir of [cwd, home]) mkdirSync(dir);
const env = Object.fromEntries(
  Object.entries(process.env).filter(
    ([key]) => !/^(CLAUDECODE|CLAUDE_|ORCA_|AI_AGENT|OTEA_)/.test(key),
  ),
);
Object.assign(env, { OTEA_HOME: home, OTEA_NO_UPDATE_CHECK: '1', OTEA_SESSION_READ_MS: '60000' });

const git = (...args) =>
  execFileSync('git', ['-c', 'user.name=demo', '-c', 'user.email=demo@example.invalid', ...args], {
    cwd,
    encoding: 'utf8',
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'ignore'],
  });
const otea = (...args) => {
  const run = spawnSync(process.execPath, [BIN, ...args], {
    cwd,
    env,
    encoding: 'utf8',
    windowsHide: true,
    timeout: 60_000,
  });
  if (run.status !== 0) throw new Error(`otea ${args.join(' ')}\n${run.stdout}${run.stderr}`);
  return run.stdout;
};

// A fake program. It claims as a worker does; the first one then works in its copy, commits part of
// it, leaves the rest unsaved, writes its note and stays running until it is ended.
const PROGRAM = `
const { execFileSync, spawnSync } = require('node:child_process');
const { writeFileSync, renameSync } = require('node:fs');
const { join } = require('node:path');
const [bin, name, harness, out, note, id] = process.argv.slice(2);
const otea = (...args) => spawnSync(process.execPath, [bin, ...args], { encoding: 'utf8', windowsHide: true });
const say = (answer) => { writeFileSync(out + '.part', JSON.stringify(answer)); renameSync(out + '.part', out); };
const taken = otea('next', '--claim', '--as', name, '--harness', harness, '--model', 'fake', '--effort', 'high');
const text = taken.stdout + taken.stderr;
if (note === undefined) return say({ text });
const copy = /^Your copy: (.+?) \\(branch /m.exec(text)?.[1];
if (copy === undefined) return say({ text, failed: 'no copy was given' });
const git = (...args) => execFileSync('git', ['-c', 'user.name=demo', '-c', 'user.email=demo@example.invalid', ...args], { cwd: copy, windowsHide: true, stdio: 'ignore' });
writeFileSync(join(copy, 'bar.css'), '.bar { position: sticky }\\n');
git('add', 'bar.css');
git('commit', '-m', 'feat: first try at the bar');
writeFileSync(join(copy, 'styles.css'), 'body { margin: 0 }\\n');
writeFileSync(join(copy, 'keyboard.js'), '// visible height\\n');
const left = otea('heartbeat', id, '--as', name, '--note', note);
say({ text, copy, failed: left.status === 0 ? undefined : left.stdout + left.stderr });
setInterval(() => {}, 1000);
`;

const running = new Set();
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Starts a program under a harness's name and waits for what it says.
async function program(harness, name, note, id) {
  const dir = join(root, name);
  mkdirSync(dir);
  const script = join(dir, `${harness}.js`);
  const out = join(dir, 'answer.json');
  writeFileSync(script, PROGRAM);
  const child = spawn(
    process.execPath,
    [script, BIN, name, harness, out, ...(note === undefined ? [] : [note, id])],
    { cwd, env, windowsHide: true, stdio: 'ignore' },
  );
  running.add(child);
  const over = new Promise((resolve) => child.once('exit', resolve));
  void over.then(() => running.delete(child));
  for (const until = Date.now() + 90_000; Date.now() < until; await pause(100)) {
    try {
      return { child, over, answer: JSON.parse(readFileSync(out, 'utf8')) };
    } catch {
      if (child.exitCode !== null) break;
    }
  }
  throw new Error(`${name} said nothing`);
}

let failed = [];
try {
  git('init', '--quiet', '--initial-branch=main');
  writeFileSync(join(cwd, 'styles.css'), 'body {}\n');
  git('add', '-A');
  git('commit', '--quiet', '-m', 'feat: start');
  otea('init');
  otea('board', 'add', 'Changes', '--template', 'changes', '--lang', 'en');
  const created = JSON.parse(
    otea(
      ...['create', '--collection', 'Changes', '--title', 'The save button is hidden on the phone'],
      ...['--field', 'What I want=The save button shows whole on narrow screens'],
      ...['--field', 'Impact=medium', '--field', 'Effort=Small', '--as', 'vega', '--json'],
    ),
  );
  const id = created.id;

  const first = await program('claude-code', 'quill', NOTE, id);
  if (first.answer.failed !== undefined) {
    throw new Error(`${first.answer.failed}\n${first.answer.text}`);
  }
  // Its program ends half way, with nothing released: what a crash or a closed window leaves.
  first.child.kill();
  await first.over;

  if (manual) {
    console.log(`${id} is half done: quill's program ended with a note and unsaved files.
To hand it to a real program, open one in ${cwd}
with these set: OTEA_HOME=${home} OTEA_NO_UPDATE_CHECK=1
and give it the text of: otea prompt --role worker --board Changes
It should be told who held it, what its copy holds and this note: ${NOTE}
Delete ${root} when you are done.`);
  } else {
    const second = await program('codex', 'wren');
    await second.over;
    const told = second.answer.text;
    // Its program has ended, so its lease reads as one whose holder left.
    const shown = JSON.parse(otea('show', id, '--json'));
    const holder = (shown.lease ?? shown.expiredLease)?.holder;
    const expected = {
      'the second program holds the item': holder === 'wren',
      'who held it before': told.includes('Held before by quill'),
      'the copy it left': told.includes(`Its copy (${first.answer.copy}) now:`),
      'its unsaved files': /2 files with uncommitted changes \(.*keyboard\.js.*\)/.test(told),
      'its commit': told.includes('first try at the bar'),
      'the progress note': told.includes('Progress note from quill') && told.includes(NOTE),
    };
    failed = Object.keys(expected).filter((what) => !expected[what]);
    console.log(
      failed.length === 0
        ? `hand-over ok: wren was told ${Object.keys(expected).slice(1).join(', ')}`
        : `hand-over broken, not told: ${failed.join(', ')}\n\n${told}`,
    );
  }
} finally {
  // Only what this run started, by its own handle.
  for (const child of running) child.kill();
  if (!manual) {
    try {
      rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
    } catch {
      console.log(`left behind: ${root}`);
    }
  }
}
process.exitCode = failed.length === 0 ? 0 : 1;
