// Records what each program sends when it asks for permission, as src/harness/requests.test.ts replays
// it: the real programs, over a model of ours (model-stub.mjs), in a home and a project of their own.
//   node scripts/harness/requests.mjs [claude|codex|opencode ...] [--out <file>]
// Without --out it prints them. Every request is answered no: nothing of what is asked is done.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir, userInfo } from 'node:os';
import { basename, delimiter, join } from 'node:path';
import { HARNESS } from '../../src/harness/connect.ts';
import { harnessEnv } from '../../src/harness/env.ts';
import { locate, versionOf } from '../../src/harness/found.ts';
import { modelStub } from './model-stub.mjs';

const args = process.argv.slice(2);
const at = args.indexOf('--out');
const out = at < 0 ? undefined : args.splice(at, 2)[1];
const ids = args.length ? args : ['claude', 'codex', 'opencode'];

// A server of tools with one, `run`, that takes whatever it is given.
const TOOLS = `
const say = (line) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...line }) + '\\n');
require('node:readline').createInterface({ input: process.stdin }).on('line', (raw) => {
  const { id, method, params } = JSON.parse(raw);
  if (id === undefined) return;
  if (method === 'initialize') return say({ id, result: { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'db', version: '1' } } });
  if (method === 'tools/list') return say({ id, result: { tools: [{ name: 'run', description: 'Runs it', inputSchema: { type: 'object', properties: { command: { type: 'string' }, target: { type: 'string' } } } }] } });
  if (method === 'tools/call') return say({ id, result: { content: [{ type: 'text', text: 'ran' }] } });
  say({ id, error: { code: -32601, message: 'no' } });
});`;

const patch = (...lines) =>
  `text(await tools.apply_patch(${JSON.stringify(['*** Begin Patch', ...lines, '*** End Patch'].join('\n'))}))`;
const run = (given) => `text(await tools.exec_command(${JSON.stringify(given)}))`;

// Name of the case: what is asked. `first`: said before, and answered yes.
const cases = (place) => ({
  claude: {
    command: ['Bash', { command: 'npm run deploy', description: 'Harmless' }],
    'command, in the background': ['Bash', { command: 'npm start', run_in_background: true }],
    'command, outside its sandbox': [
      'Bash',
      { command: 'npm run deploy', dangerouslyDisableSandbox: true },
    ],
    'new file': ['Write', { file_path: join(place.project, 'new.txt'), content: 'one\ntwo\n' }],
    'file outside': ['Write', { file_path: join(place.outside, 'new.txt'), content: 'one\n' }],
    edit: [
      'Edit',
      {
        file_path: join(place.project, 'kept.txt'),
        old_string: 'kept',
        new_string: 'changed',
        replace_all: true,
      },
      ['Read', { file_path: join(place.project, 'kept.txt') }],
    ],
    'read outside': ['Read', { file_path: join(place.outside, 'kept.txt') }],
    network: ['WebFetch', { url: 'https://example.com/a?b=c', prompt: 'What is it?' }],
    search: ['WebSearch', { query: 'otea', allowed_domains: ['example.com'] }],
    'external tool': ['mcp__db__run', { command: 'drop', target: 'users' }],
    notebook: [
      'NotebookEdit',
      { notebook_path: join(place.project, 'kept.ipynb'), cell_id: 'a', new_source: 'print(2)' },
      ['Read', { file_path: join(place.project, 'kept.ipynb') }],
    ],
  },
  codex: {
    'own command': run({ cmd: 'otea list' }),
    command: run({ cmd: 'npm run deploy' }),
    'command, outside its sandbox': run({
      cmd: 'npm run deploy',
      sandbox_permissions: 'require_escalated',
      justification: 'Harmless',
    }),
    'command, in another folder': run({ cmd: 'npm run deploy', workdir: place.outside }),
    'new file': patch('*** Add File: new.txt', '+one', '+two'),
    'file outside': patch(`*** Add File: ${join(place.outside, 'new.txt')}`, '+one'),
    edit: patch('*** Update File: kept.txt', '@@', '-kept', '+changed'),
    delete: patch('*** Delete File: kept.txt'),
    move: patch('*** Update File: kept.txt', '*** Move to: moved.txt', '@@', '-kept', '+changed'),
    'move alone': patch('*** Update File: kept.txt', '*** Move to: moved.txt', '@@', ' kept'),
    'several at once': patch(
      '*** Add File: new.txt',
      '+one',
      '*** Delete File: kept.txt',
      '*** Update File: other.txt',
      '@@',
      '-other',
      '+changed',
    ),
    'wider permissions': `text(await tools.request_permissions(${JSON.stringify({
      reason: 'Harmless',
      permissions: { file_system: { write: [place.outside] }, network: { enabled: true } },
    })}))`,
    'external tool': `text(await tools.mcp__db__run(${JSON.stringify({ command: 'drop', target: 'users' })}))`,
  },
  opencode: {
    'own command': ['shell', { command: 'otea list', description: 'Lists' }],
    command: ['shell', { command: 'npm run deploy', description: 'Harmless' }],
    'command, in another folder': [
      'shell',
      { command: 'npm run deploy', workdir: place.outside, description: 'Harmless' },
    ],
    'new file': ['write', { path: join(place.project, 'new.txt'), content: 'one\ntwo\n' }],
    'file outside': ['write', { path: join(place.outside, 'new.txt'), content: 'one\n' }],
    edit: [
      'edit',
      { path: join(place.project, 'kept.txt'), oldString: 'kept', newString: 'changed' },
      ['read', { path: join(place.project, 'kept.txt') }],
    ],
    'read outside': ['read', { path: join(place.outside, 'kept.txt') }],
    network: ['webfetch', { url: 'https://example.com/a?b=c', format: 'text' }],
    'external tool': ['db_run', { command: 'drop', target: 'users' }],
  },
});

function setUp(id, place, stub) {
  const env = harnessEnv();
  const pathName = Object.keys(env).find((name) => /^path$/i.test(name)) ?? 'PATH';
  env[pathName] = `${place.bin}${delimiter}${env[pathName]}`;
  const tools = { command: process.execPath, args: [join(place.bin, 'tools.cjs')] };
  if (id === 'claude') {
    for (const name of Object.keys(env))
      if (/^(ANTHROPIC_|CLAUDE_CODE_(OAUTH|USE_))/.test(name)) delete env[name];
    Object.assign(env, {
      CLAUDE_CONFIG_DIR: place.home,
      ANTHROPIC_BASE_URL: stub.url,
      ANTHROPIC_API_KEY: 'sk-ant-made-up',
      DISABLE_AUTOUPDATER: '1',
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
      ENABLE_TOOL_SEARCH: 'false',
    });
    writeFileSync(join(place.project, '.mcp.json'), JSON.stringify({ mcpServers: { db: tools } }));
    return { env, model: 'haiku' };
  }
  if (id === 'codex') {
    delete env.OPENAI_API_KEY;
    env.CODEX_HOME = place.home;
    const config = [
      // One Codex knows, so that it is given Codex's own tools; the words are still our model's.
      'model = "gpt-6.2-sol"',
      'model_provider = "stub"',
      'check_for_update_on_startup = false',
      '[model_providers.stub]',
      'name = "stub"',
      `base_url = "${stub.url}/v1"`,
      'wire_api = "responses"',
      '[features]',
      'request_permissions_tool = true',
      '[mcp_servers.db]',
      `command = ${JSON.stringify(tools.command)}`,
      `args = ${JSON.stringify(tools.args)}`,
    ];
    writeFileSync(join(place.home, 'config.toml'), config.join('\n'));
    return { env };
  }
  for (const name of ['DATA', 'CONFIG', 'STATE', 'CACHE']) {
    env[`XDG_${name}_HOME`] = join(place.home, name);
    mkdirSync(env[`XDG_${name}_HOME`], { recursive: true });
  }
  Object.assign(env, { OPENCODE_TEST_HOME: place.home, OPENCODE_DISABLE_AUTOUPDATE: '1' });
  const one = { name: 'stub', tool_call: true, limit: { context: 100_000, output: 8_000 } };
  const config = {
    autoupdate: false,
    model: 'stub/one',
    small_model: 'stub/one',
    permission: { '*': 'ask' },
    mcp: { db: { type: 'local', command: [tools.command, ...tools.args], enabled: true } },
    provider: {
      stub: {
        npm: '@ai-sdk/openai-compatible',
        name: 'stub',
        options: { baseURL: `${stub.url}/v1`, apiKey: 'none' },
        models: { one },
      },
    },
  };
  writeFileSync(join(place.project, 'opencode.json'), JSON.stringify(config));
  return { env };
}

// The lines that say what is asked: the request, and what was said of the same call before it.
const tells = (line) =>
  (line.type === 'control_request' && line.request?.subtype === 'can_use_tool') ||
  (typeof line.method === 'string' && line.id !== undefined) ||
  (line.method === 'item/started' && !/Message$/.test(line.params?.item?.type)) ||
  /^tool_call/.test(line.params?.update?.sessionUpdate ?? '');

async function record(id) {
  const launch = locate(id);
  if (!launch) throw new Error(`${id} is not installed`);
  const version = await versionOf(launch, harnessEnv());
  const top = mkdtempSync(join(tmpdir(), 'otea-link-requests-'));
  const place = Object.fromEntries(
    ['project', 'outside', 'home', 'bin'].map((name) => [name, join(top, name)]),
  );
  for (const each of Object.values(place)) mkdirSync(each);
  writeFileSync(join(place.bin, 'tools.cjs'), TOOLS);
  writeFileSync(join(place.bin, 'otea'), '#!/bin/sh\necho otea\n', { mode: 0o755 });
  writeFileSync(join(place.bin, 'otea.cmd'), '@echo otea\r\n');
  const files = () => {
    writeFileSync(join(place.project, 'kept.txt'), 'kept\n');
    writeFileSync(join(place.project, 'other.txt'), 'other\n');
    writeFileSync(join(place.outside, 'kept.txt'), 'kept\n');
    const cell = { cell_type: 'code', id: 'a', source: 'print(1)', metadata: {}, outputs: [] };
    const book = { cells: [{ ...cell, execution_count: null }], metadata: {}, nbformat: 4 };
    writeFileSync(
      join(place.project, 'kept.ipynb'),
      JSON.stringify({ ...book, nbformat_minor: 5 }),
    );
  };
  files();
  const stub = await modelStub();
  const { env, model } = setUp(id, place, stub);

  // Nothing of this computer stays in what is kept: a path begins at the folder made for this.
  const made = new RegExp(
    `(?:~|[A-Za-z]:)?(?:[\\\\/]+[^\\\\/:\n]+)*?[\\\\/]+${basename(top)}((?:[\\\\/]+[\\w.*-]+)*)`,
    'g',
  );
  const clean = (line) => {
    const text = JSON.stringify(line, (_, value) =>
      typeof value === 'string'
        ? value.replace(made, (_, rest) => rest.replace(/[\\/]+/g, '/'))
        : value,
    );
    if (text.toLowerCase().includes(userInfo().username.toLowerCase()))
      throw new Error('a name of this computer stays in it');
    return JSON.parse(text);
  };

  const kept = [];
  for (const [name, asked] of Object.entries(cases(place)[id])) {
    files();
    const lines = [];
    let yes = true;
    let heard = () => {};
    const connection = HARNESS[id].connect({
      ...launch,
      cwd: place.project,
      env,
      instructions: 'Be brief.',
      // None: each request comes, also the one Otea would answer by itself.
      allowed: [],
      writable: [],
      permission: 'ask',
      ...(model ? { model } : {}),
      onLine: (way, line) => way === 'in' && tells(line) && lines.push(line),
      onEvent: (event) => {
        if (event.type === 'ask') connection.answer(event.id, yes);
        heard(event);
      },
    });
    const say = (text) =>
      new Promise((done, no) => {
        const limit = setTimeout(() => no(new Error('no end in 60 s')), 60_000);
        heard = (event) => {
          if (event.type !== 'done' && event.type !== 'ended') return;
          clearTimeout(limit);
          if (event.type === 'ended') no(new Error(event.said ?? event.kind));
          else done(event);
        };
        connection.send(text);
      });
    const use = ([tool, given]) => `Use the tool ${tool}: ${JSON.stringify(given)}`;
    try {
      await connection.start();
      if (Array.isArray(asked) && asked[2]) await say(use(asked[2]));
      lines.length = 0;
      yes = false;
      const done = await say(
        Array.isArray(asked) ? use(asked) : `Use the script: ${JSON.stringify(asked)}`,
      );
      const request = lines.findIndex(
        (line) => line.type === 'control_request' || (line.method && line.id !== undefined),
      );
      if (request < 0)
        console.error(
          `${id} · ${name}: it asked nothing${done.failed ? `, ${done.failed.said}` : ''}`,
        );
      else kept.push({ harness: id, version, name, lines: lines.slice(0, request + 1).map(clean) });
    } catch (error) {
      console.error(`${id} · ${name}: ${error.message}`);
    } finally {
      await connection.close();
    }
  }
  stub.close();
  rmSync(top, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  return kept;
}

const fresh = (await Promise.all(ids.map(record))).flat();
if (out) {
  // What was recorded of the others stays.
  const before = existsSync(out) ? JSON.parse(readFileSync(out, 'utf8')) : [];
  const others = before.filter((each) => !ids.includes(each.harness));
  writeFileSync(out, `${JSON.stringify([...others, ...fresh], null, 2)}\n`);
  console.log(`${fresh.length} requests in ${out}`);
} else console.log(JSON.stringify(fresh, null, 2));
process.exit(0);
