// Trial only. What the two ways of holding a session do with what a chat needs besides words:
// permissions, cancel, a kill, resume, and what stays when the holder goes. Small haiku sessions
// with a one-line system prompt, so they cost little.
//
//   node scripts/direct/probe.mjs --root <folder> --raw
//   node scripts/direct/probe.mjs --root <folder> --acp <adapter/dist/index.js> --name <label>
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { acpAgent, callsOf, chunkOf, removeTranscript } from './acp.mjs';
import { claudeStream, textDeltaOf } from './stream.mjs';

const { values: opt } = parseArgs({
  options: {
    root: { type: 'string' },
    bench: { type: 'string', default: join(import.meta.dirname, '..', 'cost') },
    raw: { type: 'boolean', default: false },
    acp: { type: 'string' },
    name: { type: 'string', default: 'raw' },
    bundled: { type: 'boolean', default: false },
    quick: { type: 'boolean', default: false },
    codex: { type: 'boolean', default: false },
    budget: { type: 'string', default: '700' },
    model: { type: 'string', default: 'haiku' },
  },
});
const root = resolve(opt.root);
const { asRun } = await import(pathToFileURL(join(resolve(opt.bench), 'model.mjs')).href);
const { cleanEnv } = await import(pathToFileURL(join(resolve(opt.bench), 'agent.mjs')).href);
const ledgerFile = join(root, 'ledger.json');
const ledger = () =>
  existsSync(ledgerFile) ? JSON.parse(readFileSync(ledgerFile, 'utf8')) : { entries: [] };
const spent = ledger().entries.reduce((sum, each) => sum + each.units, 0);
if (spent > Number(opt.budget) - 40) throw new Error(`no budget left: ${spent}`);

const dir = join(root, 'probes', opt.name);
rmSync(dir, { recursive: true, force: true });
mkdirSync(dir, { recursive: true });
const installed = execFileSync(process.platform === 'win32' ? 'where' : 'which', ['claude'], {
  encoding: 'utf8',
})
  .split(/\r?\n/)[0]
  .trim();
const env = cleanEnv({
  ...(opt.acp && !opt.bundled ? { CLAUDE_CODE_EXECUTABLE: installed } : {}),
});
if (opt.bundled) delete env.CLAUDE_CODE_EXECUTABLE;
const SYSTEM = 'You are a test agent. Do exactly what you are asked, in as few words as you can.';
const TOUCH = 'Run this shell command and tell me in one word whether it worked: touch made.txt';
const LONG = 'Write the numbers from 1 to 400, one per line, with no other words.';
const RECALL = 'In one line: what was the first thing I asked you?';
const report = {};
const sessions = new Set();
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const within = (promise, ms) => Promise.race([promise, sleep(ms).then(() => 'timeout')]);

// ---- raw stream-json ---------------------------------------------------------------------------------------

async function raw() {
  const start = (extra, onPermission, label) =>
    claudeStream({
      cwd: dir,
      env,
      file: join(dir, `${label}.jsonl`),
      onPermission,
      args: [
        ...['-p', '--output-format', 'stream-json', '--input-format', 'stream-json', '--verbose'],
        ...['--include-partial-messages', '--permission-prompt-tool', 'stdio'],
        ...['--model', opt.model, '--system-prompt', SYSTEM, '--tools', 'Bash'],
        ...['--setting-sources', 'project', '--strict-mcp-config'],
        ...extra,
      ],
    });
  const result = (line) => line.type === 'result';

  // 1. Before any message: what the process says by itself, and what starting it costs.
  const first = start([], () => ({ behavior: 'deny', message: 'the person said no' }), 'first');
  await sleep(6000);
  report.linesBeforeAnyMessage = first.lines.map((line) => `${line.type}/${line.subtype ?? ''}`);
  // 2. A tool it may not run by itself: the request and a «no».
  const t = Date.now();
  first.send(TOUCH);
  const one = await first.until(result, 90_000);
  const init = first.lines.find((line) => line.subtype === 'init');
  const id = init?.session_id;
  sessions.add(id);
  report.initAfterMessageMs = init ? init.at - t : undefined;
  report.version = init?.claude_code_version;
  report.apiKeySource = init?.apiKeySource;
  report.permission = first.permissions.map((each) => ({ tool: each.tool, input: each.input }));
  report.denied = { madeFile: existsSync(join(dir, 'made.txt')), said: one?.result };
  // 3. Cancel a long answer.
  const from = first.lines.length;
  first.send(LONG);
  await first.until((line) => textDeltaOf(line) !== undefined, 60_000);
  const asked = Date.now();
  first.child.stdin.write(
    `${JSON.stringify({ type: 'control_request', request_id: 'stop-1', request: { subtype: 'interrupt' } })}\n`,
  );
  const two = await first.until(result, 60_000);
  report.cancel = {
    ms: two ? two.at - asked : undefined,
    subtype: two?.subtype,
    characters: first.lines.slice(from).map(textDeltaOf).join('').length,
  };
  // 4. The holder goes while a permission waits for an answer (nothing answers it).
  const held = start(['--resume', id], () => undefined, 'held');
  held.send('Run: touch later.txt');
  await held.until((line) => line.type === 'control_request', 60_000);
  const closedAt = Date.now();
  first.child.stdin.end();
  const code = await held.close(20_000);
  report.stdinClosedWhilePermissionWaits = {
    exit: code,
    ms: Date.now() - closedAt,
    madeFile: existsSync(join(dir, 'later.txt')),
    after: held.lines
      .filter((line) => ['user', 'result'].includes(line.type))
      .map((line) => JSON.stringify(line.message?.content ?? line.subtype).slice(0, 200)),
  };
  // 5. A crash in the middle of an answer, then resume.
  const crash = start(['--resume', id], () => ({ behavior: 'deny', message: 'no' }), 'crash');
  crash.send(LONG);
  await crash.until((line) => textDeltaOf(line) !== undefined, 60_000);
  crash.kill();
  await crash.ended;
  const back = start(['--resume', id], () => ({ behavior: 'deny', message: 'no' }), 'resumed');
  const at = Date.now();
  back.send(RECALL);
  const three = await back.until(result, 90_000);
  const delta = back.lines.find((line) => textDeltaOf(line) !== undefined);
  report.resumeAfterKill = {
    firstWordMs: delta ? delta.at - at : undefined,
    said: three?.result,
    sameSession: back.lines.find((line) => line.subtype === 'init')?.session_id === id,
  };
  // 6. A second holder of the same session while the first still holds it.
  const twin = start(['--resume', id], () => ({ behavior: 'deny', message: 'no' }), 'twin');
  twin.send('Say: second');
  const four = await twin.until(result, 90_000);
  report.twoHolders = {
    second: four?.result,
    error: four?.is_error,
    firstStillRuns: back.exited() === undefined,
  };
  for (const each of [first, back, twin]) await each.close(10_000);
}

// ---- ACP ---------------------------------------------------------------------------------------------------

async function acp() {
  const newAgent = (label, onPermission) =>
    acpAgent({
      entry: resolve(opt.acp),
      cwd: dir,
      env,
      file: join(dir, `${label}.jsonl`),
      onPermission,
    });
  let verdict = 'reject_once';
  const reject = (params) => {
    const chosen = params.options.find((each) => each.kind === verdict);
    return { outcome: 'selected', optionId: chosen.optionId };
  };
  const meta = {
    systemPrompt: SYSTEM,
    claudeCode: {
      options: {
        model: opt.model,
        tools: ['Bash'],
        settingSources: ['project'],
        strictMcpConfig: true,
      },
    },
  };
  const agent = newAgent('first', reject);
  const t0 = Date.now();
  const hello = await within(agent.initialize(), 30_000);
  report.initializeMs = Date.now() - t0;
  report.agent = hello.agentInfo;
  report.protocolVersion = hello.protocolVersion;
  report.capabilities = hello.agentCapabilities;
  report.authMethods = hello.authMethods?.map((each) => each.id);
  if (opt.quick) {
    // Only: does a session start and answer (with the bundled Claude Code, on the login already there).
    const started = Date.now();
    const fresh = await within(
      agent.request('session/new', { cwd: dir, mcpServers: [], _meta: meta }),
      300_000,
    );
    report.newSessionMs = Date.now() - started;
    sessions.add(fresh.sessionId);
    const answer = await within(
      agent.request('session/prompt', {
        sessionId: fresh.sessionId,
        prompt: [{ type: 'text', text: 'Say: ok' }],
      }),
      90_000,
    );
    report.answered = { said: agent.messages.map(chunkOf).join(''), stop: answer.stopReason };
    await agent.close(10_000);
    return;
  }
  const t1 = Date.now();
  const made = await within(
    agent.request('session/new', { cwd: dir, mcpServers: [], _meta: meta }),
    60_000,
  );
  report.newSessionMs = Date.now() - t1;
  const sessionId = made.sessionId;
  sessions.add(sessionId);
  report.modes = made.modes?.currentModeId;
  const prompt = (who, text) =>
    who.request('session/prompt', { sessionId, prompt: [{ type: 'text', text }] });
  const said = (who, from) => who.messages.slice(from).map(chunkOf).join('');
  // With no defaultMode in the settings the adapter starts in Auto mode: ask for the mode that asks.
  await within(agent.request('session/set_mode', { sessionId, modeId: 'default' }), 30_000);

  let from = agent.messages.length;
  let done = await within(prompt(agent, TOUCH), 90_000);
  report.permission = agent.permissions.map((each) => ({
    title: each.tool.title,
    input: each.tool.rawInput,
    options: each.options.map((o) => o.kind),
  }));
  report.denied = {
    madeFile: existsSync(join(dir, 'made.txt')),
    said: said(agent, from),
    stop: done.stopReason,
  };
  report.usageInPromptResult = done.usage ?? done._meta;
  report.updateKinds = [
    ...new Set(
      agent.messages
        .filter((m) => m.method === 'session/update')
        .map((m) => m.params.update.sessionUpdate),
    ),
  ];
  report.usageUpdate = agent.messages.findLast(
    (m) => m.params?.update?.sessionUpdate === 'usage_update',
  )?.params.update;

  verdict = 'allow_once';
  from = agent.messages.length;
  const t3 = Date.now();
  done = await within(prompt(agent, 'Run exactly: touch second.txt'), 200_000);
  report.allowed = {
    madeFile: existsSync(join(dir, 'second.txt')),
    ms: Date.now() - t3,
    said: said(agent, from),
    asked: agent.permissions.length,
  };

  from = agent.messages.length;
  const long = prompt(agent, LONG);
  const off = await new Promise((ok) => {
    const stop = agent.on((line) => {
      if (chunkOf(line) !== undefined) {
        stop();
        ok(Date.now());
      }
    });
    setTimeout(ok, 60_000, Date.now());
  });
  agent.notify('session/cancel', { sessionId });
  done = await within(long, 60_000);
  report.cancel = {
    ms: Date.now() - off,
    stop: done.stopReason,
    characters: said(agent, from).length,
  };
  await agent.close(10_000);

  const again = newAgent('resumed', reject);
  await again.initialize();
  try {
    const t2 = Date.now();
    await within(
      again.request('session/resume', { sessionId, cwd: dir, mcpServers: [], _meta: meta }),
      60_000,
    );
    report.resumeMs = Date.now() - t2;
    from = again.messages.length;
    done = await within(prompt(again, RECALL), 90_000);
    report.resume = { said: said(again, from), stop: done.stopReason };
  } catch (error) {
    report.resume = { error: error.message.slice(0, 300) };
  }
  report.stderr = `${agent.errors()}${again.errors()}`.slice(0, 600);
  await again.close(10_000);
}

// The Codex adapter, with no turn (nothing of the person's plan is used): does it start against the
// installed `codex`, on the login already there?
async function codex() {
  const installedCodex = execFileSync(process.platform === 'win32' ? 'where' : 'which', ['codex'], {
    encoding: 'utf8',
  })
    .split(/\r?\n/)
    .find((each) => (process.platform === 'win32' ? /\.(cmd|exe)$/i.test(each) : each))
    .trim();
  const agent = acpAgent({
    entry: resolve(opt.acp),
    cwd: dir,
    env: { ...env, CODEX_PATH: installedCodex },
    file: join(dir, 'first.jsonl'),
  });
  const hello = await within(agent.initialize(), 60_000);
  report.agent = hello.agentInfo;
  report.authMethods = hello.authMethods?.map((each) => each.id);
  const started = Date.now();
  const made = await within(agent.request('session/new', { cwd: dir, mcpServers: [] }), 90_000);
  report.newSessionMs = Date.now() - started;
  report.started = Boolean(made?.sessionId);
  report.modes = made?.modes?.availableModes?.map((each) => each.id);
  report.stderr = agent.errors().slice(0, 600);
  await agent.close(10_000);
}

try {
  if (opt.raw) await raw();
  else if (opt.codex) await codex();
  else await acp();
} catch (error) {
  report.failed = error.message.slice(0, 500);
} finally {
  const calls = [...sessions].filter(Boolean).flatMap(callsOf);
  report.calls = calls.length;
  report.units = asRun(calls);
  const book = ledger();
  book.entries.push({
    run: `probe-${opt.name}`,
    units: report.units,
    at: new Date().toISOString(),
  });
  writeFileSync(ledgerFile, JSON.stringify(book, null, 2));
  writeFileSync(join(dir, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  for (const id of sessions) if (id) removeTranscript(id);
}
process.exit(0);
