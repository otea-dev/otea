// Trial only (docs/specs/2026-12-22-direct-assistant-trial.md): the assistant held by a program over
// the harness's machine protocol, against today's assistant (its own wait and say), on the late-day
// bench's state and messages. It spends real tokens of whoever runs it unless --fake.
//
//   node scripts/direct/trial.mjs --root <folder> --bench <scripts/cost of the bench> [--fake]
//     [--arms T,D1,D2,A1] [--adapter <claude-agent-acp/dist/index.js>] [--a1 waits,decided]
//     [--budget 700] [--only waits,badge-1,badge-2] [--name <run>]
//
// The bench is the one of branch feat/cost-bench (late-day.mjs and its helpers). `<root>/build-main`
// is the built product (late-build.mjs). Each arm has a project and an Otea home of its own under
// `<root>/arms`; the person's own ~/.otea and server are never touched.
//
//   T   today: the session runs `otea wait --assistant` in the background and answers with `otea say`
//   D1  one held stream-json session all day: each message is a turn, its words are the answer
//   D2  a fresh held session for each message, started with a short brief read from Otea
//   A1  as D1, through the pinned ACP adapter instead of raw stream-json
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { acpAgent, callsOf, chunkOf, removeTranscript } from './acp.mjs';
import { claudeStream, textDeltaOf, unitsByModelUsage } from './stream.mjs';
import { directText } from './text.mjs';

const { values: opt } = parseArgs({
  options: {
    root: { type: 'string' },
    bench: { type: 'string', default: join(import.meta.dirname, '..', 'cost') },
    arms: { type: 'string', default: 'T,D1,D2' },
    adapter: { type: 'string' },
    a1: { type: 'string', default: 'waits,decided,that-one,small' },
    fake: { type: 'boolean', default: false },
    budget: { type: 'string', default: '700' },
    only: { type: 'string', default: '' },
    name: { type: 'string', default: 'run' },
    model: { type: 'string', default: 'claude-sonnet-5-5' },
    effort: { type: 'string', default: 'medium' },
    // Today's session of an earlier pass, taken up again (its start is not paid twice).
    'resume-t': { type: 'string' },
  },
});
const root = resolve(opt.root);
const out = join(root, 'out', opt.name);
mkdirSync(out, { recursive: true });
const bench = (file) => import(pathToFileURL(join(resolve(opt.bench), file)).href);
const [{ makeArm, PROJECT }, { MESSAGES }, { turnsOf, asRun, median }, { BOARD }] =
  await Promise.all(['late-env.mjs', 'late-day.mjs', 'model.mjs', 'day-desk.mjs'].map(bench));
const BUILD = join(root, 'build-main');
const TOOLS = 'Bash,Read,Edit,Write,Glob,Grep,Agent';
// How long one message may take before it counts as unanswered (long: the machine may be loaded).
const LIMIT_MS = 600_000;
const RULES = readFileSync(join(PROJECT, 'CLAUDE.md'), 'utf8');
const SETTINGS = {
  claudeMdExcludes: ['**/CLAUDE.md', '**/CLAUDE.local.md', '**/.claude/rules/**'],
};
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const began = Date.now();
const say = (who, words) =>
  console.log(`${String(Math.round((Date.now() - began) / 1000)).padStart(5)}s ${who}: ${words}`);

// ---- the ledger: every unit spent by real runs under this root, kept across runs --------------------------

const ledgerFile = join(root, 'ledger.json');
const ledger = () =>
  existsSync(ledgerFile) ? JSON.parse(readFileSync(ledgerFile, 'utf8')) : { entries: [] };
const spentBefore = ledger().entries.reduce((sum, each) => sum + each.units, 0);
const open = [];
const unitsOfSession = (session) => Math.max(asRun(session.calls()), session.otherUnits());
const spentNow = () => open.reduce((sum, each) => sum + unitsOfSession(each), 0);
let stopped = false;

// ---- the arm's Otea, from this process --------------------------------------------------------------------

// The bench builds the day from this process, so a harness above it (whoever runs the trial) may be
// noted as the assistant's. Otea would then refuse the arm's own session: it is forgotten, in the
// arm's database only. A product that starts the session would note that process instead.
function unbind(arm) {
  const data = join(arm.dir, 'home', 'data');
  for (const id of readdirSync(data)) {
    const file = join(data, id, 'otea.db');
    if (!existsSync(file)) continue;
    const db = new DatabaseSync(file);
    db.exec(
      'UPDATE agents SET listening_harness = NULL, listening_harness_started = NULL, listening_session = NULL',
    );
    db.close();
  }
}

// An otea command of the arm that does not block the reading of the sessions' lines.
function oteaAsync(arm, ...args) {
  return new Promise((done) => {
    const child = arm.otea.spawn(...args);
    let printed = '';
    child.stdout.on('data', (data) => {
      printed += data;
    });
    child.stderr.on('data', (data) => {
      printed += data;
    });
    child.on('close', () => done(printed.trim()));
  });
}

async function productOf(arm) {
  const from = (path) => import(pathToFileURL(join(BUILD, 'src', path)).href);
  const [project, act, view] = await Promise.all([
    from('app/project.ts'),
    from('app/conversation-act.ts'),
    from('app/assistant-waiting.ts'),
  ]);
  const use = (fn) => {
    const opened = project.openProject(arm.repo, arm.env);
    try {
      return fn(opened);
    } finally {
      opened.db.close();
    }
  };
  return {
    // What a product holding the session would do with its words: the same say, from inside.
    record: (said) =>
      use(
        (p) =>
          act.sayWithSendBack(p, {
            agent: 'sam',
            unverified: false,
            unchecked: false,
            topics: [],
            newTopics: [],
            ...said,
          }).message.id,
      ),
    view: () => use((p) => view.assistantView(p.db)),
  };
}

// The bench's desk and the product's calls write to the same database as the commands running
// beside them: a write that finds it locked is tried again.
function retrying(object) {
  return Object.fromEntries(
    Object.entries(object).map(([name, call]) => [
      name,
      (...args) => {
        for (let tries = 0; ; tries++) {
          try {
            return call(...args);
          } catch (error) {
            if (tries >= 20 || !/locked|busy/i.test(error.message)) throw error;
            Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 250);
          }
        }
      },
    ]),
  );
}

// The workers that listen, so that new work does not wake the assistant at every wait (late.mjs).
function workerListener(arm) {
  let stop = false;
  let child;
  // The day's own held items: their workers report again now and then, as a long step does.
  const beat = setInterval(() => hold(arm), 8 * 60_000);
  (async () => {
    while (!stop) {
      child = arm.otea.spawn(
        ...['wait', '--turn', 'agent', '--unclaimed', '--collection', BOARD],
        ...['--timeout', '90s', '--as', 'bw'],
      );
      child.stdout.on('data', () => {});
      child.stderr.on('data', () => {});
      await new Promise((done) => child.on('close', done));
      if (stop) return;
      const got = await oteaAsync(
        arm,
        ...['next', '--collection', BOARD, '--claim', '--model', 'fake'],
        ...['--effort', 'low', '--harness', 'fake', '--as', 'bw'],
      );
      const id = /^([A-Z]{2,4}-\d+) ·/m.exec(got)?.[1];
      if (id)
        await oteaAsync(
          arm,
          ...['heartbeat', id, '--ttl', '110m', '--doing', 'working on it', '--as', 'bw'],
        );
      await sleep(2000);
    }
  })().catch(() => {});
  return () => {
    stop = true;
    clearInterval(beat);
    child?.kill();
  };
}

function hold(arm) {
  for (const [id, who] of [
    ['CHA-6', 'w2'],
    ['CHA-8', 'w1'],
  ])
    oteaAsync(arm, 'heartbeat', id, '--ttl', '110m', '--doing', 'working on it', '--as', who);
}

// The state every arm must start from: the two items held by their workers, nothing stuck. The
// leases of the snapshot have run out by the time it is put back, so they are taken again first.
async function holdAtStart(arm) {
  for (const [id, who] of [
    ['CHA-6', 'w2'],
    ['CHA-8', 'w1'],
  ]) {
    const held = await oteaAsync(
      arm,
      ...['heartbeat', id, '--ttl', '110m', '--doing', 'working on it', '--as', who],
    );
    const shown = await oteaAsync(arm, 'show', id, '--as', 'sam');
    if (!/held by/.test(shown))
      await oteaAsync(
        arm,
        ...['claim', id, '--model', 'fake', '--effort', 'low', '--harness', 'fake', '--as', who],
      );
    say(arm.id, `${id}: ${held.split('\n')[0].slice(0, 120)}`);
  }
  const pending = await oteaAsync(arm, 'pending', '--as', 'sam');
  unbind(arm);
  if (/^Stuck:/m.test(pending)) throw new Error(`${arm.id} starts with a stuck item:\n${pending}`);
}

// ---- sessions ---------------------------------------------------------------------------------------------

const isResult = (line) => line.type === 'result';

function streamSession(arm, { append, label }) {
  const file = join(out, `${arm.id}-${label}.jsonl`);
  const appendFile = join(out, `${arm.id}-system.md`);
  writeFileSync(appendFile, append);
  const args = ['-p', '--output-format', 'stream-json', '--input-format', 'stream-json'];
  args.push('--verbose', '--include-partial-messages', '--permission-prompt-tool', 'stdio');
  args.push('--model', opt.model, '--effort', opt.effort, '--settings', JSON.stringify(SETTINGS));
  args.push('--append-system-prompt-file', appendFile);
  args.push('--setting-sources', 'project,local', '--strict-mcp-config');
  args.push('--tools', TOOLS, '--allowedTools', TOOLS);
  if (arm.id === 'T' && opt['resume-t']) args.push('--resume', opt['resume-t']);
  const env = opt.fake
    ? { ...arm.env, FAKE_ARM: arm.id === 'T' ? 'today' : 'direct', FAKE_OTEA: arm.entry }
    : arm.env;
  const session = claudeStream({
    cwd: arm.repo,
    env,
    args,
    file,
    ...(opt.fake
      ? { command: process.execPath, lead: [join(import.meta.dirname, 'fake-claude.mjs')] }
      : {}),
    onPermission: (request) => ({ behavior: 'allow', updatedInput: request.input }),
  });
  return Object.assign(session, {
    calls: () => turnsOf(session.lines),
    otherUnits: () => unitsByModelUsage(session.lines),
    context: () => Math.max(0, ...turnsOf(session.lines).map((turn) => turn.context)),
    transcript: () => session.lines.find((line) => line.subtype === 'init')?.session_id,
  });
}

// The same held session through the pinned ACP adapter, its updates turned into the lines the rest
// of this script reads. The adapter is given the installed Claude Code (CLAUDE_CODE_EXECUTABLE).
const installedClaude = () =>
  execFileSync(process.platform === 'win32' ? 'where' : 'which', ['claude'], { encoding: 'utf8' })
    .split(/\r?\n/)[0]
    .trim();

function acpSession(arm, { append, label }) {
  const entry = opt.fake ? join(import.meta.dirname, 'fake-acp.mjs') : resolve(opt.adapter);
  const env = opt.fake ? arm.env : { ...arm.env, CLAUDE_CODE_EXECUTABLE: installedClaude() };
  const agent = acpAgent({
    entry,
    cwd: arm.repo,
    env,
    file: join(out, `${arm.id}-${label}.jsonl`),
    onPermission: (params) => ({
      outcome: 'selected',
      optionId: params.options.find((each) => each.kind === 'allow_once').optionId,
    }),
  });
  const lines = [];
  const listeners = new Set();
  const push = (line) => {
    lines.push(line);
    for (const each of listeners) each(line);
  };
  let block = '';
  let sessionId;
  const usage = [];
  const flush = (at) => {
    if (block.trim())
      push({ at, type: 'assistant', message: { content: [{ type: 'text', text: block }] } });
    block = '';
  };
  agent.on((message) => {
    const chunk = chunkOf(message);
    if (chunk !== undefined) {
      block += chunk;
      push({
        at: message.at,
        type: 'stream_event',
        event: { type: 'content_block_delta', delta: { type: 'text_delta', text: chunk } },
      });
    }
    if (message.params?.update?.sessionUpdate === 'tool_call') {
      flush(message.at);
      push({ at: message.at, type: 'assistant', message: { content: [{ type: 'tool_use' }] } });
    }
  });
  const ready = (async () => {
    await agent.initialize();
    const made = await agent.request('session/new', {
      cwd: arm.repo,
      mcpServers: [],
      _meta: {
        systemPrompt: { append },
        claudeCode: {
          options: {
            model: opt.model,
            effort: opt.effort,
            settings: SETTINGS,
            settingSources: ['project', 'local'],
            strictMcpConfig: true,
            tools: TOOLS.split(','),
            allowedTools: TOOLS.split(','),
          },
        },
      },
    });
    sessionId = made.sessionId;
    // With no defaultMode in the settings the adapter starts in Auto mode (0.101.0 on): ask for the
    // one the raw session runs in.
    if (!opt.fake) await agent.request('session/set_mode', { sessionId, modeId: 'default' });
  })();
  const calls = () => (opt.fake ? usage.map((each) => each) : callsOf(sessionId));
  return {
    lines,
    spawnedAt: agent.spawnedAt,
    permissions: agent.permissions,
    errors: agent.errors,
    exited: agent.exited,
    send(text) {
      ready
        .then(() =>
          agent.request('session/prompt', { sessionId, prompt: [{ type: 'text', text }] }),
        )
        .then((result) => {
          flush(Date.now());
          if (opt.fake)
            usage.push({
              context: 9300,
              plain: 0,
              read: 9000,
              written: 300,
              writtenHour: 0,
              output: 60,
            });
          push({ at: Date.now(), type: 'result', stop: result.stopReason, usage: result.usage });
        })
        .catch((error) => say(arm.id, `prompt failed: ${error.message.slice(0, 300)}`));
    },
    until(match, ms) {
      return new Promise((done) => {
        const finish = (value) => {
          clearTimeout(timer);
          listeners.delete(look);
          done(value);
        };
        const look = (line) => {
          if (match(line)) finish(line);
        };
        const timer = setTimeout(() => finish(undefined), ms);
        listeners.add(look);
      });
    },
    calls,
    otherUnits: () => 0,
    context: () => Math.max(0, ...calls().map((turn) => turn.context)),
    transcript: () => (opt.fake ? undefined : sessionId),
    close: (ms) => agent.close(ms),
    kill: () => agent.kill(),
  };
}

function startSession(arm, options) {
  const session = arm.id === 'A1' ? acpSession(arm, options) : streamSession(arm, options);
  open.push(session);
  arm.sessions.push(session);
  return session;
}

// What Otea prints tells the assistant to answer with `otea say` and to wait again. A held session
// must not be told that: the commands say so more exactly than its rules say not to, and it follows
// them (seen in a first run of this trial). A product would compose its turns without those words.
function withoutSayAndWait(printed) {
  return printed
    .split('\n')
    .filter((line) => !line.startsWith('Answer with:'))
    .map((line) => line.replace(/\s*\(otea say [^)]*\)/g, ''))
    .filter((line) => !/\botea (say|wait)\b/.test(line))
    .join('\n');
}

// What the day left in the context of a session that had lived it: the same text in T, D1 and A1
// (in D1 and A1 without the lines that name say and wait).
function historyOf(arm) {
  const read = (...args) => arm.otea(...args, '--as', 'sam');
  const items = arm.desk.items().map((item) => item.id);
  const parts = [
    ['otea conversation --limit 200', read('conversation', '--limit', '200')],
    ['otea list', read('list')],
    ...items.map((id) => [`otea show ${id}`, read('show', id)]),
    ['otea pending', read('pending')],
  ];
  unbind(arm);
  const whole = parts.map(([command, printed]) => `$ ${command} --as sam\n${printed}`).join('\n\n');
  return `It is late in the day. This is what you read from Otea earlier today (it may have moved since):\n\n${
    arm.id === 'T' ? whole : withoutSayAndWait(whole)
  }`;
}

// The short brief of a fresh session, read from Otea when the message comes: last messages (with
// their topics), what waits for the person and where the items stand.
async function briefOf(arm) {
  const [talk, pending, items] = await Promise.all([
    oteaAsync(arm, 'conversation', '--limit', '10', '--as', 'sam'),
    oteaAsync(arm, 'pending', '--as', 'sam'),
    oteaAsync(arm, 'list', '--as', 'sam'),
  ]);
  unbind(arm);
  return [
    'You are starting now: this is what Otea holds. Older talk: `otea conversation --topic <id>` or `otea search "<words>"`; an item whole: `otea show <id>`.',
    `LAST MESSAGES\n${withoutSayAndWait(talk).slice(-4000)}`,
    `WHAT WAITS FOR ME\n${withoutSayAndWait(pending).slice(0, 2000)}`,
    `ITEMS\n${items.slice(0, 1500)}`,
  ].join('\n\n');
}

// ---- starting an arm --------------------------------------------------------------------------------------

const mainLine = (line) =>
  !line.parent_tool_use_id && ['assistant', 'user', 'stream_event', 'result'].includes(line.type);

async function start(arm) {
  const t0 = Date.now();
  unbind(arm);
  if (arm.id === 'T') {
    const prompt = arm.otea('prompt', '--role', 'assistant');
    const history = historyOf(arm);
    arm.historyChars = history.length;
    const session = startSession(arm, { append: RULES, label: 'session' });
    arm.session = session;
    session.send(
      opt['resume-t']
        ? 'The harness was restarted while you were away: your session is the same one. Go on listening for the person: declare your profile again if you must, run the wait in the background with no --timeout, then end your turn.'
        : `${prompt}\n\nYour name: sam.\n\n${history}`,
    );
    for (let i = 0; i < 1200 && !stopped; i++) {
      await sleep(500);
      const view = arm.product.view();
      const idle = isResult(session.lines.findLast(mainLine) ?? {});
      if (idle && view?.state === 'listening') break;
    }
    const view = arm.product.view();
    if (view?.state !== 'listening' || view?.waiting?.count)
      arm.failed = `not listening clean (${view?.state}, ${view?.waiting?.count})`;
  } else {
    arm.text = directText(arm.otea('prompt', '--role', 'assistant'));
    if (arm.id !== 'D2') {
      const history = historyOf(arm);
      arm.historyChars = history.length;
      const session = startSession(arm, { append: `${RULES}\n\n${arm.text}`, label: 'session' });
      arm.session = session;
      session.send(`${history}\n\nAnswer with one word: ready.`);
      if (!(await session.until(isResult, LIMIT_MS))) arm.failed = `no start: ${session.errors()}`;
    }
  }
  if (arm.session) {
    await sleep(1500);
    arm.start = {
      units: unitsOfSession(arm.session),
      seconds: (Date.now() - t0) / 1000,
      context: arm.session.context(),
    };
    say(
      arm.id,
      `started: ${arm.start.units.toFixed(1)} units, context ${arm.start.context}${arm.failed ? `, ${arm.failed}` : ''}`,
    );
  }
}

// ---- one message ------------------------------------------------------------------------------------------

// Today: the message is left in Otea; what the person sees is the assistant's message appearing.
async function askToday(arm, group) {
  const session = arm.session;
  const recs = [];
  const seen = new Set(arm.desk.messages().map((each) => each.id));
  const post = (message) => {
    const rec = { id: message.id, t0: Date.now(), replies: [] };
    rec.posted = arm.desk.post(message.words);
    seen.add(rec.posted);
    recs.push(rec);
  };
  post(group[0]);
  let second = group[1] ? sleep(8000).then(() => post(group[1])) : undefined;
  let lastNew = 0;
  const deadline = Date.now() + LIMIT_MS;
  while (Date.now() < deadline && !stopped) {
    await sleep(200);
    for (const each of arm.desk.messages()) {
      if (seen.has(each.id)) continue;
      seen.add(each.id);
      if (each.author !== 'assistant') continue;
      // A reply belongs to the message it answers; news to the last one posted.
      const rec = recs.find((r) => r.posted === each.replyTo) ?? recs.at(-1);
      rec.replies.push(each.text);
      rec.first ??= Date.now() - rec.t0;
      rec.whole = Date.now() - rec.t0;
      lastNew = Date.now();
    }
    if (recs.length < group.length) continue;
    second = undefined;
    const last = session.lines.findLast(mainLine);
    // Both answered: done once quiet. One answer for two: long enough for a second wake.
    const quiet = recs.every((r) => r.first !== undefined) ? 4000 : 40_000;
    if (lastNew && isResult(last ?? {}) && Date.now() - Math.max(lastNew, last.at) > quiet) break;
  }
  await second;
  return recs;
}

// The words of a held session's turns between two places of its lines, and when the first one came.
function wordsBetween(session, from, to) {
  const lines = session.lines.slice(from, to);
  const first = lines.find((line) => textDeltaOf(line) !== undefined);
  const texts = lines
    .filter((line) => line.type === 'assistant' && !line.parent_tool_use_id)
    .flatMap((line) => line.message.content)
    .filter((block) => block.type === 'text' && block.text.trim() !== '')
    .map((block) => block.text.trim());
  const toolAt = lines.findIndex(
    (line) =>
      line.type === 'assistant' && line.message.content.some((block) => block.type === 'tool_use'),
  );
  const textAt = lines.findIndex((line) => textDeltaOf(line) !== undefined);
  return { first, texts, spokeBeforeActing: toolAt >= 0 && textAt >= 0 && textAt < toolAt };
}

// What Otea does with the words: the say the session does not run, from the same product code.
function recordAnswer(arm, { text, replyTo, before }) {
  const items = arm.desk.items().map((item) => item.id);
  const made = items.filter((id) => !before.has(id));
  const named = [...text.matchAll(/\b[A-Z]{2,4}-\d+\b/g)].map(([id]) => id);
  const links = [...new Set([...made, ...named.filter((id) => items.includes(id))])];
  if (text === '') return;
  try {
    arm.product.record({ text, replyTo, kind: made.length ? 'request' : 'consultation', links });
  } catch (error) {
    arm.notes.push(`say refused: ${error.message.slice(0, 200)}`);
  }
}

// The turn Otea would give a held session for a message: what today's wait returns for it.
async function turnFor(arm, id, words) {
  const woke = await oteaAsync(arm, 'wait', '--assistant', '--as', 'sam', '--timeout', '30s');
  unbind(arm);
  return `Message ${id} from me: «${words}»\n\nWhat Otea holds for it now (your words are the answer to it):\n${withoutSayAndWait(woke)}`;
}

// A held session and the messages of one group. The second of two is sent 8 s after the first: to the
// same session, busy or not (D1, A1), or to a new session once the first is answered (D2).
async function askDirect(arm, group) {
  const before = new Set(arm.desk.items().map((item) => item.id));
  const posted = [];
  const recs = [];
  const post = (message) => {
    const rec = { id: message.id, t0: Date.now(), replies: [] };
    const id = arm.desk.post(message.words);
    posted.push({ rec, id, words: message.words });
    recs.push(rec);
  };
  post(group[0]);
  const second = group[1] ? sleep(8000).then(() => post(group[1])) : undefined;
  // `rec.sentMs`: what this script took to hand the session the turn (Otea's commands, run from
  // outside; a product would do it in its own process).
  const drive = async (entry, session) => {
    const from = session ? session.lines.length : 0;
    const turn = await turnFor(arm, entry.id, entry.words);
    let live = session;
    let words = turn;
    if (!live) {
      const t = Date.now();
      words = `${await briefOf(arm)}\n\n${turn}`;
      entry.rec.briefMs = Date.now() - t;
      live = startSession(arm, {
        append: `${RULES}\n\n${arm.text}`,
        label: `session-${arm.sessions.length + 1}`,
      });
    }
    entry.rec.sentMs = Date.now() - entry.rec.t0;
    live.send(words);
    return { live, from };
  };
  const collect = (entry, live, from, to, result) => {
    const { first, texts, spokeBeforeActing } = wordsBetween(live, from, to);
    const { rec } = entry;
    if (first) rec.first = first.at - rec.t0;
    rec.whole = result.at - rec.t0;
    rec.spokeBeforeActing = spokeBeforeActing;
    rec.replies = texts;
    recordAnswer(arm, { text: texts.join('\n'), replyTo: entry.id, before });
  };

  if (arm.id === 'D2') {
    for (let i = 0; i < group.length; i++) {
      if (i > 0) await second;
      const entry = posted[i];
      const { live, from } = await drive(entry);
      const result = await live.until(isResult, LIMIT_MS);
      if (!result) throw new Error(`no result for ${entry.rec.id}: ${live.errors().slice(0, 300)}`);
      const init = live.lines.find((line) => line.type === 'system' && line.subtype === 'init');
      const delta = live.lines.find((line) => textDeltaOf(line) !== undefined);
      entry.rec.coldInit = init ? init.at - live.spawnedAt : undefined;
      entry.rec.coldFirst = delta ? delta.at - live.spawnedAt : undefined;
      collect(entry, live, from, undefined, result);
      await live.close(10_000);
    }
    return recs;
  }

  const session = arm.session;
  const one = await drive(posted[0], session);
  const gather = () => session.lines.slice(one.from).filter(isResult);
  if (group[1]) {
    await second;
    arm.notes.push(
      `${group[1].id} was sent ${gather().length ? 'after the first turn ended' : 'while the first turn ran'}`,
    );
    await drive(posted[1], session);
  }
  // Until every result is in: one for each message, or one for both when the harness folds them.
  const deadline = Date.now() + LIMIT_MS;
  let results = [];
  while (Date.now() < deadline && !stopped) {
    await sleep(500);
    results = gather();
    const last = session.lines.findLast(mainLine);
    if (
      results.length >= 1 &&
      isResult(last ?? {}) &&
      (results.length >= group.length || Date.now() - last.at > 20_000)
    )
      break;
  }
  if (!results.length) throw new Error(`no result for ${group[0].id}`);
  const cut = session.lines.indexOf(results[0]) + 1;
  if (group.length === 1) collect(posted[0], session, one.from, cut, results[0]);
  else if (results.length === 1) {
    arm.notes.push('two messages, one result: the words answer both');
    collect(posted[1], session, one.from, cut, results[0]);
    recs[0].first = recs[1].first === undefined ? undefined : recs[1].first + 8000;
    recs[0].whole = results[0].at - recs[0].t0;
  } else {
    collect(posted[0], session, one.from, cut, results[0]);
    collect(posted[1], session, cut, undefined, results[1]);
  }
  return recs;
}

// ---- the pass ---------------------------------------------------------------------------------------------

const ids = opt.arms.split(',');
const arms = [];
for (const id of ids) {
  say(id, 'preparing its day (no model)');
  // The day takes minutes to build and no model: the fake pass builds it, and both kinds of pass
  // start from that snapshot (`<root>/snap`). Its noted sessions are forgotten before it is put back.
  const name = `fake-${id}`;
  const snapshot = join(root, 'snap', `${name}-2`);
  if (existsSync(join(snapshot, '.built'))) unbind({ dir: snapshot });
  const made = await makeArm({ root, name, build: BUILD });
  const arm = { ...made, id, sessions: [], results: [], notes: [] };
  arm.desk = retrying(arm.desk);
  arm.product = retrying(await productOf(arm));
  // Room for a command on a loaded machine, the same for every arm.
  arm.env.BASH_DEFAULT_TIMEOUT_MS = '600000';
  arm.env.OTEA_SESSION_READ_MS = '60000';
  arms.push(arm);
}
// Before the listeners: a listener takes any item whose lease ran out.
for (const arm of arms) await holdAtStart(arm);
const stops = arms.map(workerListener);
const watchdog = setInterval(() => {
  if (!opt.fake && !stopped && spentBefore + spentNow() > Number(opt.budget) - 8) {
    say('budget', `stop at ${Math.round(spentBefore + spentNow())} units`);
    stopped = true;
    for (const session of open) session.kill();
  }
}, 2000);

const messages = opt.only
  ? MESSAGES.filter((each) => opt.only.split(',').includes(each.id))
  : MESSAGES;
const groups = [];
for (const message of messages) {
  if (message.group && groups.at(-1)?.[0].group === message.group) groups.at(-1).push(message);
  else groups.push([message]);
}
const takes = (arm, group) =>
  arm.id !== 'A1' || opt.a1.split(',').includes(group[0].group ?? group[0].id);
// What a whole group would likely cost, from what each arm's messages have cost so far: a group is
// started only if every arm can finish it, so that no arm is cut short of another.
const likely = (arm, group) =>
  group.length *
  (arm.results.length
    ? arm.results.reduce((sum, r) => sum + r.units / r.sends, 0) / arm.results.length
    : arm.id === 'T'
      ? 25
      : 14);

try {
  for (const arm of arms) if (!stopped) await start(arm);
  for (const [k, group] of groups.entries()) {
    const playing = arms.filter((arm) => !arm.failed && takes(arm, group));
    if (!playing.length || stopped) break;
    const next = playing.reduce((sum, arm) => sum + likely(arm, group), 0);
    if (!opt.fake && spentBefore + spentNow() + next > Number(opt.budget) - 10) {
      say(
        'budget',
        `${group[0].id} not asked: about ${Math.round(next)} units would pass the stop`,
      );
      break;
    }
    // The order turns with each message, so that the hour and the load fall on all alike.
    const order = playing.map((_, i) => playing[(i + k) % playing.length]);
    for (const arm of order) {
      if (stopped || arm.failed) continue;
      const before = new Set(arm.desk.items().map((item) => item.id));
      const marks = new Map(arm.sessions.map((session) => [session, session.calls().length]));
      try {
        const recs = arm.id === 'T' ? await askToday(arm, group) : await askDirect(arm, group);
        await sleep(1500);
        const turns = arm.sessions.flatMap((session) =>
          session.calls().slice(marks.get(session) ?? 0),
        );
        const last = group.at(-1);
        const text = recs.flatMap((rec) => rec.replies).join('\n');
        const checks = last
          .judge({ text, items: arm.desk.items(), before })
          .map(([label, ok]) => ({ label, ok: Boolean(ok) }));
        const lastRec = recs.at(-1);
        const result = {
          id: last.group ?? last.id,
          sends: group.length,
          order: order.map((each) => each.id).join(' '),
          first: recs[0].first,
          fromSession:
            recs[0].first === undefined || recs[0].sentMs === undefined
              ? undefined
              : recs[0].first - recs[0].sentMs,
          whole: lastRec.whole === undefined ? undefined : lastRec.t0 - recs[0].t0 + lastRec.whole,
          turns: turns.length,
          units: asRun(turns),
          right: checks.length > 0 && checks.every(({ ok }) => ok),
          checks,
          recs,
        };
        arm.results.push(result);
        say(
          arm.id,
          `${result.id}: first ${result.first ?? '-'} ms, whole ${result.whole ?? '-'} ms, ${result.turns} turns, ${result.units.toFixed(1)} units, ${result.right ? 'right' : 'WRONG'} (${Math.round(spentBefore + spentNow())} spent)`,
        );
      } catch (error) {
        arm.notes.push(`${group[0].id}: ${error.message.slice(0, 300)}`);
        say(arm.id, `${group[0].id}: ${error.message.slice(0, 300)}`);
        // An arm goes on after one bad message, unless its held session is gone.
        if (arm.session && arm.session.exited() !== undefined) arm.failed = 'its session ended';
      }
      arm.view = arm.product.view();
      writeResults();
      await sleep(2000);
    }
  }
} finally {
  clearInterval(watchdog);
  for (const stop of stops) stop();
  for (const session of open) if (session.exited() === undefined) await session.close(5000);
  writeResults();
  if (!opt.fake) {
    const book = ledger();
    book.entries.push({ run: opt.name, units: spentNow(), at: new Date().toISOString() });
    writeFileSync(ledgerFile, JSON.stringify(book, null, 2));
  }
}

function writeResults() {
  writeFileSync(
    join(out, 'result.json'),
    JSON.stringify(
      arms.map((arm) => ({
        arm: arm.id,
        failed: arm.failed,
        start: arm.start,
        historyChars: arm.historyChars,
        units: arm.sessions.reduce((sum, session) => sum + unitsOfSession(session), 0),
        permissions: arm.sessions.flatMap((session) => session.permissions),
        contexts: arm.sessions.map((session) => session.context()),
        view: arm.view && { state: arm.view.state, waiting: arm.view.waiting },
        notes: arm.notes,
        results: arm.results,
      })),
      null,
      2,
    ),
  );
}

const secs = (ms) => (ms === undefined ? '-' : (ms / 1000).toFixed(1));
const spreadOf = (values) =>
  values.length
    ? `${median(values).toFixed(1)} (${Math.min(...values).toFixed(1)} to ${Math.max(...values).toFixed(1)})`
    : '-';
const column = (rows, key, scale = 1) =>
  spreadOf(rows.flatMap((r) => (r[key] === undefined ? [] : [r[key] / scale])));
console.log(
  '| Arm | n | First word s, median (range) | of which in the session | Whole answer s | Turns | Units | Right | Start units |',
);
console.log('|---|---|---|---|---|---|---|---|---|');
for (const arm of arms) {
  const rows = arm.results;
  console.log(
    `| ${arm.id} | ${rows.length} | ${column(rows, 'first', 1000)} | ${column(rows, 'fromSession', 1000)} | ${column(rows, 'whole', 1000)} | ${column(rows, 'turns')} | ${column(rows, 'units')} | ${rows.filter((r) => r.right).length} of ${rows.length} | ${arm.start?.units.toFixed(0) ?? '-'} |`,
  );
}
for (const arm of arms)
  for (const r of arm.results) {
    const wrong = r.checks.filter((c) => !c.ok).map((c) => c.label);
    console.log(
      `${arm.id} ${r.id}: ${secs(r.first)} / ${secs(r.whole)} s, ${r.turns} turns, ${r.units.toFixed(1)} u, ${r.right ? 'right' : `WRONG: ${wrong.join('; ')}`}`,
    );
  }
console.log(`spent in this root: ${Math.round(spentBefore + (opt.fake ? 0 : spentNow()))} units`);
if (!opt.fake)
  for (const session of open) {
    const id = session.transcript();
    if (id) removeTranscript(id);
  }
process.exit(0);
