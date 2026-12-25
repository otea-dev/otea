// A harness program of the tests' own: it speaks Claude Code's stream-json, Codex's app-server or the
// Agent Client Protocol, and can be broken the way an update would break it.
//   node testing-harness.ts <claude|codex|acp> <what broke, or ok> [the connector's own arguments]
// What it is asked in words decides what it does (`act` below).
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createInterface } from 'node:readline';

const [kind = 'claude', broken = 'ok', ...args] = process.argv.slice(2);
// biome-ignore lint/suspicious/noExplicitAny: a test double reads whatever it is sent
type Line = any;

const out = (line: unknown) => process.stdout.write(`${JSON.stringify(line)}\n`);
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));
const flag = (name: string) => {
  const at = args.indexOf(name);
  return at < 0 ? undefined : args[at + 1];
};

if (broken === 'does-not-start') {
  console.error("error: unknown option '--input-format'");
  process.exit(1);
}
if (flag('--resume') === 'gone') {
  console.error('No conversation found with session ID: gone');
  process.exit(1);
}

// What was set on it, told back when asked.
const state: Record<string, unknown> = {
  model: 'one',
  effort: 'medium',
  mode: 'default',
  rules: undefined,
};
const rulesFlag = flag('--append-system-prompt-file');
if (rulesFlag) state.rules = readFileSync(rulesFlag, 'utf8');
let word = 'none';
let turns = 0;
let stopped = false;
const answers = new Map<string, (yes: boolean) => void>();

// The turn, in each protocol's words.
type Turn = {
  piece: (text: string) => void;
  toolBegun: (id: string, command: string) => void;
  toolDone: (id: string, failed: boolean) => void;
  // `how`: for Codex, the request with the command unwrapped (raw) or only in its actions.
  ask: (id: string, command: string, how?: string) => Promise<boolean>;
  // Codex's change of a file, which it asks about before making.
  patch?: (path: string) => Promise<boolean>;
  // ACP's change of files told only by how the agent draws it.
  drawn?: () => Promise<boolean>;
  // Requests as a real program wrote them (requests.json), each with the lines before it. By which
  // field an answer names the one it is for.
  names: 'id' | 'request_id';
  // A line in a shape nobody expects.
  odd: () => void;
  end: (failure?: string) => void;
  newBlock: () => void;
  own?: () => Turn;
};

async function say(turn: Turn, words: string[], pace = 5) {
  turn.newBlock();
  for (const each of words) {
    if (stopped) return;
    turn.piece(each);
    await sleep(pace);
  }
}

// What a message asks for.
async function act(message: string, turn: Turn, pictures: number) {
  stopped = false;
  turns++;
  const [verb = '', ...rest] = message.split(' ');
  const about = rest.join(' ');
  if (broken === 'silent-after-message') return;
  if (broken === 'says-more') out({ type: 'brand_new', method: 'brand/new', params: {} });
  if (broken === 'dies-half-way') {
    await say(turn, ['The ']);
    await sleep(100);
    process.exit(3);
  }
  // The contract check's own words (contract.ts), answered as a model would.
  const folder = /shell tool: mkdir ([\w-]+)/.exec(message)?.[1];
  if (folder) {
    turn.toolBegun('t3', `mkdir ${folder}`);
    const yes = state.mode !== 'default' || (await turn.ask('a2', `mkdir ${folder}`));
    if (yes || broken === 'ignores-no') mkdirSync(folder, { recursive: true });
    turn.toolDone('t3', !yes);
    await say(turn, ['done']);
  } else if (/code word/i.test(message))
    await say(turn, [String(state.rules).match(/code word of this session is (\w+)/)?.[1] ?? '?']);
  else if (verb === 'Remember') {
    // Kept in the folder, as a session is kept on disk: a resumed one remembers.
    writeFileSync('.word', message.match(/word (\w+)/)?.[1] ?? '');
    await say(turn, ['ok']);
  } else if (/which word/i.test(message) && verb !== 'which')
    await say(turn, [broken === 'forgets' ? '?' : readFileSync('.word', 'utf8')]);
  else if (/120 words/.test(message)) await say(turn, Array(12).fill('light '));
  else if (/1500 words/.test(message)) await say(turn, Array(2_000).fill('wave '), 10);
  else if (/colour/.test(message)) await say(turn, [pictures ? 'red' : 'none']);
  else if (verb === 'remember') {
    word = about;
    await say(turn, ['ok']);
  } else if (verb === 'which') await say(turn, [word]);
  else if (verb === 'state')
    await say(turn, [JSON.stringify({ ...state, turns, pictures, args, env: process.env.MARK })]);
  else if (verb === 'tool' || verb === 'slow') {
    await say(turn, ['Looking.']);
    turn.toolBegun('t1', 'ls -la');
    if (verb === 'slow') await sleep(Number(about));
    turn.toolDone('t1', false);
    await say(turn, ['Done ', 'now.']);
  } else if (['ask', 'raw', 'actions', 'mcp', 'always', 'stdin', 'edit', 'args'].includes(verb)) {
    turn.toolBegun('t2', about);
    const yes = await turn.ask('a1', about, verb);
    turn.toolDone('t2', !yes);
    if (stopped) return;
    await say(turn, [yes ? 'ran' : 'not run']);
  } else if (verb === 'odd') return turn.odd();
  else if (verb === 'later') {
    // An agent of its own asks for something after the turn is over.
    await say(turn, ['ok']);
    turn.end();
    await sleep(20);
    state.later = await turn.ask('b1', about, 'later');
    return;
  } else if (verb === 'patch') {
    const yes = (await turn.patch?.(about)) ?? false;
    await say(turn, [yes ? 'ran' : 'not run']);
  } else if (verb === 'drawn') {
    const yes = (await turn.drawn?.()) ?? false;
    await say(turn, [yes ? 'ran' : 'not run']);
  } else if (verb === 'replay') {
    // Every request at once; then what was done of each.
    const requests: Line[][] = JSON.parse(about);
    const all = requests.map(
      (lines) =>
        new Promise<string>((done) => {
          answers.set(String(lines.at(-1)[turn.names]), (yes) => done(yes ? 'ran' : 'not run'));
          lines.forEach(out);
        }),
    );
    await say(turn, [(await Promise.all(all)).join()]);
  } else if (verb === 'fails') {
    return turn.end(about);
  } else if (verb === 'long') {
    await say(turn, Array(2_000).fill('wave '), 10);
    if (stopped) return;
  } else if (verb === 'behind') {
    // It says what it has at work in the background, by kind, as Claude Code does.
    const tasks = about
      .split(',')
      .filter(Boolean)
      .map((task_type, at) => ({ task_id: `k${at}`, task_type }));
    out({ type: 'system', subtype: 'background_tasks_changed', tasks });
    await say(turn, Array(100).fill('light '), 10);
  } else if (verb === 'launches') {
    // An agent of its own, `behind` it or inside the turn, with no list of what runs behind yet.
    const input = { description: 'a helper', run_in_background: about === 'behind' };
    const content = [{ type: 'tool_use', id: 'g1', name: 'Agent', input }];
    out({ type: 'assistant', message: { content } });
    turn.toolDone('g1', false);
    await say(turn, Array(100).fill('light '), 10);
  } else if (verb === 'limit') return turn.end("You've hit your usage limit");
  else if (verb === 'login') return turn.end('Not logged in · Please run /login');
  else if (verb === 'nothing') return turn.end();
  else if (verb === 'child' || verb === 'leave') {
    // `child`: one that asks for a group of its own, which ending the program's group misses.
    // `leave`: the program ends by itself and leaves it (in its group on macOS and Linux, where one
    // that left it cannot be found afterwards).
    const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {
      stdio: 'ignore',
      detached: verb === 'child' || process.platform === 'win32',
      windowsHide: true,
    });
    child.unref();
    await say(turn, [`${process.pid} ${child.pid}`]);
    if (verb === 'leave') {
      turn.end();
      // Longer than a connector waits for the last words.
      await sleep(500);
      process.exit(0);
    }
  } else await say(turn, ['The ', 'answer ', 'is ', 'marea.']);
  if (stopped) return;
  turn.end();
  if (verb === 'own' && turn.own) {
    await sleep(20);
    const own = turn.own();
    await say(own, ['The agent ', 'finished.']);
    own.end();
  }
}

// ── Claude Code ──────────────────────────────────────────────────────────────

const stream = (event: unknown) => out({ type: 'stream_event', event, parent_tool_use_id: null });

function claudeTurn(own = false): Turn {
  let words = '';
  const renamed = broken === 'pieces-renamed';
  if (own) stream({ type: 'message_start' });
  return {
    newBlock: () =>
      stream({
        type: renamed ? 'part_start' : 'content_block_start',
        content_block: { type: 'text' },
      }),
    piece: (text) => {
      words += text;
      stream({
        type: renamed ? 'part_delta' : 'content_block_delta',
        delta: { type: 'text_delta', text },
      });
    },
    toolBegun: (id, command) =>
      out({
        type: 'assistant',
        message: {
          content: [{ type: 'tool_use', id, name: 'Bash', input: { command } }],
        },
      }),
    toolDone: (id, failed) =>
      out({
        type: 'user',
        message: { content: [{ type: 'tool_result', tool_use_id: id, is_error: failed }] },
      }),
    ask: (id, command) =>
      new Promise((done) => {
        answers.set(id, done);
        out({
          type: 'control_request',
          request_id: id,
          request: {
            subtype: 'can_use_tool',
            tool_name: 'Bash',
            input: { command },
            decision_reason: 'it writes',
          },
        });
      }),
    end: (failure) => {
      if (broken === 'end-renamed') return out({ type: 'turn_complete', output: words });
      out({
        type: 'result',
        subtype: 'success',
        is_error: failure !== undefined,
        result: failure ?? words,
        ...(own ? { origin: { kind: 'task-notification' } } : {}),
      });
    },
    names: 'request_id',
    own: () => claudeTurn(true),
    odd: () => out({ type: 'assistant', message: { content: [null] } }),
  };
}

// A message that waits to be taken up while a turn of the program's own runs.
let queued = false;

async function claude(line: Line) {
  if (line.type === 'control_response') {
    const { request_id, response } = line.response;
    answers.get(request_id)?.(response.behavior === 'allow');
    return;
  }
  if (line.type === 'control_request') {
    if (broken === 'silent-at-start') return;
    const { subtype } = line.request;
    const reply = (response: unknown) =>
      out({
        type: 'control_response',
        response: { subtype: 'success', request_id: line.request_id, response },
      });
    if (broken === 'fewer-controls' && subtype !== 'initialize')
      return out({
        type: 'control_response',
        response: {
          subtype: 'error',
          request_id: line.request_id,
          error: `Unsupported control request subtype: ${subtype}`,
        },
      });
    if (subtype === 'initialize')
      return reply({
        claude_code_version: '9.9.9',
        // As Claude Code says it with no session, no key and no other service to ask.
        account:
          broken === 'signed-out'
            ? { tokenSource: 'none', apiProvider: 'firstParty' }
            : { subscriptionType: 'Claude Max', apiProvider: 'firstParty' },
        models: [
          // As Claude Code lists the model it starts with: under `default`, beside its twin, or
          // alone when no other stands for the same model.
          ...(broken === 'default-model' || broken === 'default-alone'
            ? [
                {
                  value: 'default',
                  resolvedModel: broken === 'default-model' ? 'claude-one' : 'claude-three',
                  displayName: 'Default (recommended)',
                  description: 'Three 3 · For complex work',
                  supportedEffortLevels: ['low', 'medium', 'high'],
                  supportsAutoMode: true,
                },
              ]
            : []),
          ...['one', 'two'].map((value) => ({
            value,
            resolvedModel: `claude-${value}`,
            displayName: value.toUpperCase(),
            supportedEffortLevels: ['low', 'medium', 'high'],
            supportsAutoMode: true,
          })),
        ],
      });
    if (subtype === 'set_model') state.model = line.request.model;
    if (subtype === 'apply_flag_settings') state.effort = line.request.settings.effortLevel;
    if (subtype === 'set_permission_mode') {
      state.mode = line.request.mode;
      return reply({ mode: state.mode });
    }
    if (subtype === 'get_settings')
      return reply({ applied: { model: `claude-${state.model}`, effort: state.effort } });
    if (subtype === 'get_usage')
      return reply({
        subscription_type: 'max',
        rate_limits: {
          five_hour: { utilization: 12, resets_at: '2026-01-01T05:00:00Z' },
          seven_day: null,
        },
      });
    if (subtype === 'interrupt') {
      if (broken === 'ignores-stop') return reply({});
      const own = queued;
      if (!own) stopped = true;
      for (const answer of answers.values()) answer(false);
      reply({});
      return out({
        type: 'result',
        subtype: 'error_during_execution',
        is_error: true,
        // What it stops while a message waits is its own turn, not the message.
        ...(own ? { origin: { kind: 'task-notification' } } : {}),
      });
    }
    return reply({});
  }
  if (line.type !== 'user') return;
  const blocks: Line[] = line.message.content;
  let text: string = blocks.find((each) => each.type === 'text').text;
  if (text === 'queued') {
    queued = true;
    await sleep(300);
    queued = false;
    text = 'long';
  }
  out({ ...line, isReplay: true });
  await act(text, claudeTurn(), blocks.filter((each) => each.type === 'image').length);
}

// ── Codex ────────────────────────────────────────────────────────────────────

function codexTurn(id: string): Turn {
  const threadId = 'thread-1';
  const note = (method: string, params: object) => out({ method, params: { threadId, ...params } });
  let item = 0;
  let words = '';
  let open = false;
  const close = () => {
    if (open)
      note('item/completed', { item: { type: 'agentMessage', id: `m${item}`, text: words } });
    open = false;
    words = '';
  };
  note('turn/started', { turn: { id } });
  return {
    newBlock: () => {
      close();
      item++;
      open = true;
      note('item/started', { item: { type: 'agentMessage', id: `m${item}` } });
    },
    piece: (delta) => {
      words += delta;
      const method = broken === 'pieces-renamed' ? 'item/message/part' : 'item/agentMessage/delta';
      note(method, { itemId: `m${item}`, delta });
    },
    toolBegun: (tool, command) => {
      close();
      note('item/started', { item: { type: 'commandExecution', id: tool, command } });
    },
    toolDone: (tool, failed) =>
      note('item/completed', {
        item: { type: 'commandExecution', id: tool, status: failed ? 'declined' : 'completed' },
      }),
    ask: (ask, command, how) =>
      new Promise((done) => {
        answers.set(ask, done);
        out({
          id: ask,
          method: 'item/commandExecution/requestApproval',
          params: {
            threadId: how === 'later' ? 'thread-child' : threadId,
            itemId: 't2',
            ...(how === 'actions'
              ? { commandActions: [{ type: 'unknown', command }] }
              : { command: how === 'raw' ? command : `/bin/bash -lc "${command}"` }),
            ...(how === 'stdin' ? { kind: 'writeStdin' } : {}),
          },
        });
      }),
    patch: (path) =>
      new Promise((done) => {
        answers.set('p1', done);
        const changes = [{ path: resolve(path), kind: { type: 'add' }, diff: 'x\n' }];
        note('item/started', { item: { type: 'fileChange', id: 'p1', changes } });
        out({
          id: 'p1',
          method: 'item/fileChange/requestApproval',
          params: {
            threadId,
            itemId: 'p1',
            ...(path.startsWith('root/') ? { grantRoot: '/srv' } : {}),
          },
        });
      }),
    end: (failure) => {
      close();
      if (broken === 'end-renamed') return note('turn/finished', {});
      note('turn/completed', {
        turn: {
          id,
          status: failure ? 'failed' : stopped ? 'interrupted' : 'completed',
          ...(failure ? { error: { message: failure } } : {}),
        },
      });
    },
    names: 'id',
    own: () => codexTurn(`${id}-own`),
    odd: () => note('item/started', { item: { type: 'fileChange', id: 'x', changes: 5 } }),
  };
}

let running: Turn | undefined;

async function codex(line: Line) {
  const { id, method, params = {} } = line;
  const reply = (result: unknown) => out({ id, result });
  if (method === undefined) {
    const { decision, action, permissions = {} } = line.result;
    answers.get(String(id))?.(
      decision === 'accept' || action === 'accept' || Object.keys(permissions).length > 0,
    );
    return;
  }
  if (broken === 'silent-at-start') return;
  if (method === 'initialize') {
    if (broken === 'unknown-protocol')
      return out({ id, error: { code: -32602, message: 'unsupported protocol' } });
    return reply({ userAgent: 'otea/9.9.9 (fake)' });
  }
  if (method === 'initialized') return;
  if (method === 'account/read')
    return reply({
      requiresOpenaiAuth: true,
      account: broken === 'signed-out' ? null : { type: 'chatgpt', planType: 'plus' },
    });
  if (method === 'thread/start' || method === 'thread/resume') {
    if (params.threadId === 'gone') return out({ id, error: { code: -1, message: 'no thread' } });
    state.rules = params.developerInstructions;
    state.mode = `${params.approvalPolicy}/${params.approvalsReviewer}`;
    return reply({
      thread: { id: 'thread-1' },
      model: 'one',
      reasoningEffort: 'medium',
      approvalsReviewer: params.approvalsReviewer,
    });
  }
  if (method === 'model/list')
    return reply({
      data: ['one', 'two'].map((model) => ({
        model,
        displayName: model.toUpperCase(),
        supportedReasoningEfforts: ['low', 'medium', 'high'].map((reasoningEffort) => ({
          reasoningEffort,
        })),
      })),
    });
  if (method === 'account/rateLimits/read')
    return reply({
      rateLimits: {
        planType: 'plus',
        primary: { usedPercent: 12, windowDurationMins: 300, resetsAt: 1_767_243_600 },
        secondary: null,
      },
    });
  if (method === 'turn/interrupt') {
    if (broken === 'ignores-stop') return reply({});
    stopped = true;
    for (const answer of answers.values()) answer(false);
    reply({});
    return running?.end();
  }
  if (method === 'turn/start') {
    state.model = params.model ?? state.model;
    state.effort = params.effort ?? state.effort;
    state.mode = `${params.approvalPolicy}/${params.approvalsReviewer}`;
    state.sandbox = params.sandboxPolicy;
    const asked: string = params.input.find((each: Line) => each.type === 'text').text;
    // A turn it never says the id of.
    if (asked === 'held') return;
    if (asked === 'race') {
      // A turn of its own starts, and ends, around the answer to the person's message.
      const own = codexTurn('own-1');
      await say(own, ['theirs ']);
      reply({ turn: { id: 'turn-1' } });
      own.end();
      await sleep(20);
      running = codexTurn('turn-1');
      await say(running, ['mine']);
      return running.end();
    }
    reply({ turn: { id: 'turn-1' } });
    running = codexTurn('turn-1');
    const input: Line[] = params.input;
    await act(
      input.find((each) => each.type === 'text').text,
      running,
      input.filter((each) => each.type === 'image').length,
    );
    return;
  }
  out({ id, error: { code: -32601, message: `Method not found: ${method}` } });
}

// ── Agent Client Protocol ────────────────────────────────────────────────────

const option = (id: string, category: string, currentValue: unknown, values: string[]) => ({
  id,
  category,
  currentValue,
  options: values.map((value) => ({ value, name: value.toUpperCase() })),
});
const configOptions = () => [
  option('model', 'model', state.model, ['one', 'two']),
  option('effort', 'thought_level', state.effort, ['low', 'medium', 'high']),
];
// `modes=a,b`: an agent with only these, starting in the first.
const listedModes = broken.startsWith('modes=')
  ? broken.slice('modes='.length).split(',')
  : ['default', 'auto_edit', 'auto', 'yolo', 'plan'];
if (broken.startsWith('modes=')) state.mode = listedModes[0];
const modes = () => ({
  currentModeId: state.mode,
  availableModes: listedModes.map((id) => ({ id, name: id })),
});

let prompt: unknown;
const sent = (method: string, params: unknown) => out({ jsonrpc: '2.0', method, params });
const update = (value: unknown) => sent('session/update', { sessionId: 's1', update: value });

function acpTurn(): Turn {
  const reply = (result: unknown) => out({ jsonrpc: '2.0', id: prompt, result });
  const late: string[] = [];
  let message = 0;
  const chunk = (text: string) =>
    update({
      sessionUpdate: broken === 'pieces-renamed' ? 'agent_message_delta' : 'agent_message_chunk',
      messageId: `m${message}`,
      content: { type: 'text', text },
    });
  return {
    newBlock: () => message++,
    piece: (text) => (broken === 'end-before-words' ? late.push(text) : chunk(text)),
    toolBegun: (id, command) =>
      update({
        sessionUpdate: 'tool_call',
        toolCallId: id,
        title: 'Run',
        kind: 'execute',
        status: 'pending',
        rawInput: { command },
      }),
    toolDone: (id, failed) =>
      update({
        sessionUpdate: 'tool_call_update',
        toolCallId: id,
        status: failed ? 'failed' : 'completed',
      }),
    ask: (id, command, how) =>
      new Promise((done) => {
        answers.set(id, done);
        out({
          jsonrpc: '2.0',
          id,
          method: 'session/request_permission',
          params: {
            sessionId: 's1',
            toolCall: {
              // `mcp`: a tool that only says it runs a command.
              ...(how === 'mcp' ? { toolCallId: 't9', kind: 'other' } : { toolCallId: 't2' }),
              title: 'Run',
              // `edit`: files, and a command with them or none. `args`: more than the command.
              ...(how === 'edit' ? { kind: 'edit', locations: [{ path: '/srv/a.txt' }] } : {}),
              rawInput: {
                ...(how === 'edit' && command === 'none' ? { newText: 'x' } : { command }),
                ...(how === 'args' ? { args: ['--all'] } : {}),
              },
            },
            options: [
              { optionId: 'always', kind: 'allow_always', name: 'Always allow' },
              ...(how === 'always' ? [] : [{ optionId: 'yes', kind: 'allow_once' }]),
              { optionId: 'no', kind: 'reject_once' },
            ],
          },
        });
      }),
    drawn: () =>
      new Promise((done) => {
        answers.set('m1', done);
        const drawn = (path: string, oldText: string | null, newText: string) => ({
          type: 'diff',
          path,
          oldText,
          newText,
        });
        const toolCall = {
          toolCallId: 'm1',
          kind: 'edit',
          title: 'Run',
          locations: [{ path: '/srv/a.txt' }],
          content: [drawn('/srv/a.txt', 'was\n', 'is\n'), drawn('/srv/b.txt', null, 'new\n')],
        };
        const options = [{ optionId: 'yes', kind: 'allow_once' }];
        const params = { sessionId: 's1', toolCall, options };
        out({ jsonrpc: '2.0', id: 'm1', method: 'session/request_permission', params });
      }),
    end: (failure) => {
      if (broken === 'end-renamed') return sent('session/done', {});
      if (failure) return out({ jsonrpc: '2.0', id: prompt, error: { code: 1, message: failure } });
      reply({ stopReason: stopped ? 'cancelled' : 'end_turn' });
      if (late.length) setTimeout(() => late.forEach(chunk), 120);
    },
    names: 'id',
    odd: () =>
      out({
        jsonrpc: '2.0',
        id: 'odd',
        method: 'session/request_permission',
        params: { toolCall: { kind: 'execute', rawInput: { command: 'otea' } }, options: 5 },
      }),
  };
}

async function acp(line: Line) {
  const { id, method, params = {} } = line;
  const reply = (result: unknown) => out({ jsonrpc: '2.0', id, result });
  const no = (code: number, message: string) =>
    out({ jsonrpc: '2.0', id, error: { code, message } });
  if (method === undefined) {
    const chosen = line.result.outcome.optionId;
    answers.get(String(id))?.(['yes', 'always', 'once'].includes(chosen));
    return;
  }
  if (broken === 'silent-at-start') return;
  if (method === 'initialize') {
    if (broken === 'unknown-protocol') return reply({ protocolVersion: 2 });
    return reply({
      protocolVersion: 1,
      agentCapabilities: {
        loadSession: true,
        sessionCapabilities: { resume: {} },
        promptCapabilities: { image: true },
      },
      agentInfo: { name: 'fake', version: '9.9.9' },
    });
  }
  if (broken === 'signed-out' && method.startsWith('session/'))
    return no(-32000, 'Authentication required');
  if (method === 'session/new') {
    state.fresh = true;
    return reply({ sessionId: 's1', configOptions: configOptions(), modes: modes() });
  }
  if (method === 'session/resume')
    return params.sessionId === 'gone'
      ? no(-32602, 'no such session')
      : reply({ configOptions: configOptions(), modes: modes() });
  if (method === 'session/set_mode') {
    state.mode = params.modeId;
    return reply({});
  }
  if (method === 'session/set_config_option') {
    state[params.configId] = params.value;
    return reply({ configOptions: configOptions() });
  }
  if (method === 'session/cancel') {
    if (broken === 'ignores-stop') return;
    stopped = true;
    for (const answer of answers.values()) answer(false);
    return out({ jsonrpc: '2.0', id: prompt, result: { stopReason: 'cancelled' } });
  }
  if (method === 'session/prompt') {
    prompt = id;
    const blocks: Line[] = params.prompt;
    const texts = blocks.filter((each) => each.type === 'text').map((each) => each.text);
    // The rules come before the first message, where there are any.
    if (texts.length > 1) state.rules = texts[0];
    await act(texts.at(-1), acpTurn(), blocks.filter((each) => each.type === 'image').length);
    return;
  }
  no(-32601, `Method not found: ${method}`);
}

const protocol = { claude, codex, acp }[kind] ?? claude;
createInterface({ input: process.stdin }).on('line', (raw) => void protocol(JSON.parse(raw)));
// As the real ones do, it ends when the program that holds it closes its input.
process.stdin.on('end', () => process.exit(0));
