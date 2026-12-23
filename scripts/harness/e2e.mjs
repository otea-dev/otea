// The assistant's connection from end to end: a real Otea server on a home of its own, an agent held by
// it, messages sent as the desk sends them, and what a person would then see.
//   npm run check:link                      an agent with no model (e2e-agent.mjs): free, about a minute
//   npm run check:link -- --real claude     the agent installed here, with the person's account: it spends
//       [--model haiku] [--keep]            a little of the plan. --keep leaves the server up and says where
// Exit 1 when a step fails. It never touches the person's own Otea home, and ends what it started.
import { spawn, spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { endTree } from '../../src/app/run-tree.ts';
import { signInByLink } from '../../src/server/signin-links.ts';

const args = process.argv.slice(2);
const option = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const real = option('--real');
const model = option('--model');
const keep = args.includes('--keep');
const here = dirname(fileURLToPath(import.meta.url));
const bin = resolve(here, '..', '..', 'bin', 'otea.mjs');
const node = process.execPath;

const base = mkdtempSync(join(tmpdir(), 'otea-link-'));
const [home, project, path] = ['home', 'project', 'bin'].map((name) => join(base, name));
for (const folder of [home, project, path]) mkdirSync(folder);
// The `otea` the agent runs is this checkout's.
writeFileSync(
  join(path, 'otea'),
  `#!/bin/sh\nexec "${node.replaceAll('\\', '/')}" "${bin.replaceAll('\\', '/')}" "$@"\n`,
);
chmodSync(join(path, 'otea'), 0o755);
writeFileSync(join(path, 'otea.cmd'), `@"${node}" "${bin}" %*\r\n`);
const env = { ...process.env, OTEA_HOME: home, NO_COLOR: '1' };
for (const name of ['OTEA_AGENT', 'OTEA_AS', 'OTEA_PROJECT', 'OTEA_PROJECT_ID', 'CI'])
  delete env[name];
const pathName = Object.keys(env).find((name) => name.toUpperCase() === 'PATH') ?? 'PATH';
env[pathName] = `${path}${delimiter}${env[pathName]}`;

// Not spawnSync: while it waits, a connection the server closes would be used again.
const otea = (...words) =>
  new Promise((done) => {
    const ran = spawn(node, [bin, ...words], { cwd: project, env, windowsHide: true });
    let text = '';
    for (const stream of [ran.stdout, ran.stderr])
      stream.on('data', (chunk) => {
        text += chunk;
      });
    ran.on('close', (code) => done({ code, text }));
  });
const freePort = () =>
  new Promise((done, fail) => {
    const server = createServer().once('error', fail);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => done(port));
    });
  });
const running = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

async function until(what, look, ms = 20_000) {
  const end = Date.now() + ms;
  for (;;) {
    const found = await look();
    if (found) return found;
    if (Date.now() > end) throw new Error(`${what}: not within ${ms / 1000} s`);
    await sleep(100);
  }
}

let failed = 0;
async function step(name, run) {
  const began = Date.now();
  try {
    const said = await run();
    console.log(
      `ok   ${name} (${((Date.now() - began) / 1000).toFixed(1)} s)${said ? ` · ${said}` : ''}`,
    );
  } catch (error) {
    failed++;
    console.log(`FAIL ${name}: ${error.message}`);
  }
}
const must = (yes, what) => {
  if (!yes) throw new Error(what);
};

let server;
let address;
let call;
const log = () => readFileSync(join(base, 'serve.log'), 'utf8');
async function serve() {
  const port = await freePort();
  // Its words go to a file, not to a pipe of ours, so with --keep it outlives this check.
  const out = openSync(join(base, 'serve.log'), 'a');
  server = spawn(node, [bin, 'serve', '--daemon', '--no-owner', '--port', String(port)], {
    cwd: project,
    env,
    detached: keep,
    stdio: ['ignore', out, out],
    windowsHide: true,
  });
  if (keep) server.unref();
  const id = await until('the server', () => /\/p\/([^/\s]+)\//.exec(log())?.[1], 30_000);
  const origin = `http://127.0.0.1:${port}`;
  const cookie = await signInByLink(origin, home, 'OteaLinkCheck');
  address = `${origin}/p/${id}/`;
  call = async (route, body, signal) => {
    const answer = await fetch(`${address}api${route}`, {
      headers: { cookie, origin, 'content-type': 'application/json', 'x-otea-surface': 'desk' },
      ...(body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) }),
      ...(signal ? { signal } : {}),
    });
    if (signal) return answer;
    const said = await answer.json();
    if (!answer.ok) throw new Error(`${route} ${answer.status}: ${JSON.stringify(said)}`);
    return said;
  };
}

// The live words as a page hears them.
const live = [];
const closing = new AbortController();
async function listen() {
  const answer = await call('/assistant/live', undefined, closing.signal);
  const decoder = new TextDecoder();
  let rest = '';
  for await (const chunk of answer.body) {
    rest += decoder.decode(chunk, { stream: true });
    const blocks = rest.split('\n\n');
    rest = blocks.pop();
    for (const block of blocks) {
      const data = /^data: (.*)$/m.exec(block)?.[1];
      if (data) live.push({ at: Date.now(), ...JSON.parse(data) });
    }
  }
}

const link = async () => (await call('/assistant')).link;
const talk = async () => (await call('/conversation?limit=50')).messages;
const send = async (text) => (await call('/conversation/messages', { text })).id;
const slow = real ? 180_000 : 20_000;
const answerTo = (id, ms = slow) =>
  until(`an answer to ${id}`, async () => (await talk()).find((each) => each.replyTo === id), ms);
const words = (fake, natural) => (real ? natural : `do: ${fake}`);

const agents = join(base, 'agents.txt');
const pids = () =>
  existsSync(agents) ? readFileSync(agents, 'utf8').trim().split('\n').map(Number) : [];

try {
  spawnSync('git', ['init', '-q'], { cwd: project, windowsHide: true });
  writeFileSync(join(project, 'README.md'), '# Reparto\n\nA small shop that delivers orders.\n');
  const made = await otea('init', '--template', 'changes');
  if (made.code !== 0) throw new Error(made.text);
  await serve();
  const harness = real ?? 'custom';

  await step('nothing starts before the person connects it', async () => {
    await call('/assistant/harnesses');
    await sleep(1500);
    const now = await link();
    must(now.chosen === false && now.state === undefined, JSON.stringify(now));
    must(pids().length === 0, 'a program was started');
  });

  await step('it connects, and greets', async () => {
    await call('/assistant/link', {
      mode: 'direct',
      harness,
      ...(real ? {} : { command: `"${node}" "${join(here, 'e2e-agent.mjs')}" "${agents}"` }),
    });
    if (model) await call('/assistant/link/set', { model });
    void listen().catch(() => {});
    const ready = await until(
      'ready',
      async () => {
        const now = await link();
        if (now.state === 'failed') throw new Error(JSON.stringify(now.failure));
        return now.state === 'ready' && (await talk()).length > 0 && now;
      },
      slow,
    );
    return `${ready.harnessName} ${ready.version ?? ''} ${ready.model ?? ''} ${ready.permission ?? ''}`;
  });

  await step('a message is answered, word by word, and kept once', async () => {
    const from = live.length;
    const id = await send(
      words(
        'say The answer is marea, as you asked.',
        'Responde en dos frases: ¿de qué trata este proyecto?',
      ),
    );
    const reply = await answerTo(id);
    const pieces = live.slice(from).filter((each) => each.type === 'text');
    must(pieces.length > 1, `${pieces.length} pieces of live words`);
    must((await talk()).filter((each) => each.replyTo === id).length === 1, 'answered twice');
    must(!/@otea/.test(reply.text), `a line for Otea is shown: ${reply.text}`);
    return `${pieces.length} pieces · «${reply.text.slice(0, 80)}»`;
  });

  await step('its own otea commands are the assistant’s, and run without asking', async () => {
    const id = await send(
      words(
        `run otea say "Un aviso mío." --as ${(await call('/assistant')).assistant.name}`,
        'Prueba: ejecuta `otea whoami` y después `otea say "Un aviso mío."`, y dime en una frase si los dos funcionaron.',
      ),
    );
    const reply = await answerTo(id);
    const news = (await talk()).find((each) => each.text === 'Un aviso mío.' && !each.replyTo);
    must(news, `no news from its command: ${reply.text}`);
    return `«${reply.text.slice(0, 90)}»`;
  });

  await step('a command that is not Otea’s asks, and waits for the answer', async () => {
    if (real) await call('/assistant/link/set', { permission: 'ask' });
    const id = await send(
      words(
        'run node -e "process.stdout.write(String(6*7))"',
        'Ejecuta exactamente este comando y dime qué imprime: node -e "process.stdout.write(String(6*7))"',
      ),
    );
    const ask = await until('a request', async () => (await link()).asks?.[0], slow);
    await call(`/assistant/asks/${encodeURIComponent(ask.id)}`, { yes: true });
    const reply = await answerTo(id);
    must(/42/.test(reply.text), reply.text);
    must(((await link()).asks ?? []).length === 0, 'the request stays');
    return ask.what;
  });

  await step('Stop stops, and what it had written is kept', async () => {
    if (real) await call('/assistant/link/set', { permission: 'auto' });
    const from = live.length;
    const id = await send(
      words(
        'long',
        'Cuéntame aquí mismo, en tu respuesta y sin crear archivos ni usar herramientas, un cuento de 1500 palabras sobre el mar.',
      ),
    );
    await until(
      'its first words',
      () => live.slice(from).filter((each) => each.type === 'text').length > 3,
      slow,
    );
    const began = Date.now();
    await call('/assistant/stop', {});
    const reply = await answerTo(id, 15_000);
    must(reply.text.length > 0 && reply.text.length < 6000, `${reply.text.length} letters`);
    must(reply.stopped === true, 'the record does not say it was stopped');
    return `in ${((Date.now() - began) / 1000).toFixed(1)} s, ${reply.text.length} letters`;
  });

  if (!real) {
    await step(
      'it dies in a turn: started again once, and a second time it says so and keeps the message',
      async () => {
        const before = pids().length;
        const id = await send('do: die');
        const now = await until('failed', async () => {
          const each = await link();
          return each.state === 'failed' && each;
        });
        must(now.failure.kind === 'ended', JSON.stringify(now.failure));
        must(pids().length === before + 1, `${pids().length - before} programs started`);
        must(!(await talk()).some((each) => each.replyTo === id), 'an answer was kept');
        must((await call('/assistant')).assistant.state === 'offline', 'it reads as connected');
      },
    );

    await step('by hand, the message kept is handed to the one in the terminal', async () => {
      const name = (await call('/assistant')).assistant.name;
      await call('/assistant/link', { mode: 'manual' });
      must(!running(pids().at(-1)), 'the program held is still running');
      // As the text the person pastes begins.
      const took = await otea('profile', '--role', 'assistant', '--as', name);
      must(took.code === 0, took.text);
      const woke = await otea('wait', '--assistant', '--as', name, '--timeout', '20s');
      must(
        woke.code === 0 && woke.text.includes('do: die'),
        `exit ${woke.code}: ${woke.text.slice(0, 300)}`,
      );
      const { id } = (await talk()).findLast((each) => each.text === 'do: die');
      const said = await otea('say', 'Contestado a mano.', '--reply-to', String(id), '--as', name);
      must(said.code === 0, said.text);
      must((await answerTo(id)).text === 'Contestado a mano.', 'not answered');
    });

    await step('and back to direct, in the same conversation', async () => {
      await call('/assistant/link', { mode: 'direct', harness });
      const id = await send('do: say De vuelta.');
      must((await answerTo(id)).text === 'De vuelta.', 'not answered');
      const wait = await otea(
        'wait',
        '--assistant',
        '--as',
        (await call('/assistant')).assistant.name,
        '--timeout',
        '3s',
      );
      must(wait.code !== 0 && wait.code !== 13, `a wait by hand was let in: exit ${wait.code}`);
    });
  } else {
    await step('it goes on with the same session after a rest', async () => {
      await send('Recuerda la palabra «marea». Responde solo: hecho.').then((id) => answerTo(id));
      await call('/assistant/link', { mode: 'manual' });
      await call('/assistant/link', { mode: 'direct', harness });
      const id = await send('¿Qué palabra te pedí recordar? Responde solo la palabra.');
      const reply = await answerTo(id);
      must(/marea/i.test(reply.text), reply.text);
    });
    const { plan, models, permissions } = await link();
    console.log(`     plan ${JSON.stringify(plan)} · ${models?.length} models · ${permissions}`);
  }

  if (keep) {
    console.log(`\nleft running: pid ${server.pid} · home ${home} · ${address}`);
    console.log(`sign in with: OTEA_HOME="${home}" node ${bin} open --no-open`);
  } else {
    await step('the server ends, and its agent with it', async () => {
      const held = pids().at(-1);
      closing.abort();
      server.kill('SIGTERM');
      await until('the server gone', () => !running(server.pid));
      if (held !== undefined) await until('the agent gone', () => !running(held), 10_000);
    });
  }
} catch (error) {
  failed++;
  console.log(`FAIL ${error.stack}\n${log().slice(-2000)}`);
} finally {
  closing.abort();
  if (!keep && server && running(server.pid)) endTree(server.pid);
}
console.log(failed ? `\n${failed} failed (${base})` : '\nall ok');
process.exit(failed ? 1 : 0);
