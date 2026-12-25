// The contract check of the harness programs (src/harness/contract.ts), one line per step.
//   npm run check:harness -- [claude|codex|agy|opencode ...] [--quick] [--real]
//       [--root <folder where npm installed them>] [--out <file>] [--note] [--twice]
// --twice: what is broken is tried once more, and the second time is the one that counts.
// Without --real each program answers from a model of ours (model-stub.mjs), in a home of its own:
// no account, no cost, and the person's own settings and sessions are neither read nor written.
// Antigravity has no way to be given another model: it is checked only with --real.
// Exit 1 when something that should work does not.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CONTRACT_STEPS } from '../../src/core/assistant-link.ts';
import { HARNESS } from '../../src/harness/connect.ts';
import { checkHarness, ownFolder } from '../../src/harness/contract.ts';
import { harnessEnv } from '../../src/harness/env.ts';
import { withoutSecrets } from '../../src/harness/failures.ts';
import { launchOf, locate, versionOf } from '../../src/harness/found.ts';
import { modelStub } from './model-stub.mjs';

const args = process.argv.slice(2);
const option = (name) => {
  const at = args.indexOf(name);
  return at < 0 ? undefined : args.splice(at, 2)[1];
};
const flag = (name) => {
  const at = args.indexOf(name);
  if (at >= 0) args.splice(at, 1);
  return at >= 0;
};
const root = option('--root');
const out = option('--out');
const real = flag('--real');
const quick = flag('--quick');
const note = flag('--note');
const twice = flag('--twice');
const ids = ['claude', 'codex', 'agy', 'opencode'];
const unknown = args.filter((each) => !ids.includes(each));
if (unknown.length) {
  console.error(`unknown: ${unknown.join(' ')} (known: ${ids.join(' ')})`);
  process.exit(2);
}

const PACKAGES = {
  claude: ['@anthropic-ai/claude-code'],
  codex: ['@openai/codex'],
  opencode: ['opencode-ai', '@opencode/cli'],
  agy: [],
};

// The program npm put under --root, run as the one found on the PATH would be.
function underRoot(id) {
  for (const name of PACKAGES[id]) {
    const folder = resolve(root, 'node_modules', name);
    if (!existsSync(join(folder, 'package.json'))) continue;
    const { bin } = JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8'));
    const file = typeof bin === 'string' ? bin : (bin[id] ?? Object.values(bin)[0]);
    // A folder named on the command line, wherever it is.
    return launchOf(join(folder, file), undefined, true);
  }
  return undefined;
}

// A home of its own for each program, answered by our model. Returns what to start it with.
function isolated(id, folder, url) {
  const home = join(folder, '.home');
  mkdirSync(home, { recursive: true });
  const env = harnessEnv();
  const own = (name) => {
    const path = join(home, name);
    mkdirSync(path, { recursive: true });
    return path;
  };
  if (id === 'claude') {
    for (const name of Object.keys(env))
      if (/^(ANTHROPIC_|CLAUDE_CODE_(OAUTH|USE_))/.test(name)) delete env[name];
    Object.assign(env, {
      CLAUDE_CONFIG_DIR: own('claude'),
      ANTHROPIC_BASE_URL: url,
      ANTHROPIC_API_KEY: 'sk-ant-made-up-for-the-check',
      DISABLE_AUTOUPDATER: '1',
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    });
    return { env, model: 'haiku', otherModel: 'sonnet' };
  }
  if (id === 'codex') {
    delete env.OPENAI_API_KEY;
    delete env.CODEX_API_KEY;
    env.CODEX_HOME = own('codex');
    writeFileSync(
      join(env.CODEX_HOME, 'config.toml'),
      [
        'model = "stub"',
        'model_provider = "stub"',
        'check_for_update_on_startup = false',
        '[model_providers.stub]',
        'name = "stub"',
        `base_url = "${url}/v1"`,
        'wire_api = "responses"',
      ].join('\n'),
    );
    return { env, model: 'stub' };
  }
  Object.assign(env, {
    XDG_DATA_HOME: own('data'),
    XDG_CONFIG_HOME: own('config'),
    XDG_STATE_HOME: own('state'),
    XDG_CACHE_HOME: own('cache'),
    OPENCODE_TEST_HOME: home,
    OPENCODE_DISABLE_AUTOUPDATE: '1',
  });
  const model = {
    name: 'stub',
    tool_call: true,
    attachment: true,
    modalities: { input: ['text', 'image'], output: ['text'] },
    limit: { context: 100_000, output: 8_000 },
  };
  writeFileSync(
    join(folder, 'opencode.json'),
    JSON.stringify({
      autoupdate: false,
      permission: { bash: 'ask', edit: 'ask' },
      model: 'stub/one',
      small_model: 'stub/one',
      provider: {
        stub: {
          npm: '@ai-sdk/openai-compatible',
          name: 'stub',
          options: { baseURL: `${url}/v1`, apiKey: 'none' },
          models: { one: model, two: model },
        },
      },
    }),
  );
  return { env, model: 'stub/one', otherModel: 'stub/two' };
}

// With --real the lines are the person's: their account and any key stay out of what is kept.
const plain = (text) =>
  withoutSecrets(text).replace(/[\w.+-]+@[\w-]+(\.[\w-]+)*\.[a-z]{2,}\b/gi, '[an address]');

const stub = real ? undefined : await modelStub();
const checks = {};
let failed = false;

// One whole try, in a folder of its own: what an earlier one made there would pass for made now.
async function look(id, launch) {
  const folder = ownFolder();
  try {
    const how = real
      ? {
          env: harnessEnv(),
          ...(id === 'claude' ? { model: 'haiku', otherModel: 'sonnet' } : {}),
        }
      : isolated(id, folder, stub.url);
    const version = await versionOf(launch, how.env);
    // The last lines each step said and heard, kept with what is broken.
    const lines = new Map();
    let now = [];
    const check = await checkHarness({
      connect: HARNESS[id].connect,
      kind: quick ? 'quick' : 'full',
      ...launch,
      ...how,
      folder,
      ...(version ? { version } : {}),
      onStep: (step) => {
        now = [];
        lines.set(step, now);
      },
      onLine: (way, line) => {
        // The person's settings are never kept: Codex answers `config/read` with them, and Claude
        // Code `get_settings` (of which only what it applied stays).
        const answer = line?.response?.response;
        const said = line?.result?.config
          ? { ...line, result: '(their settings)' }
          : answer?.effective || answer?.sources
            ? { ...line, response: { ...line.response, response: { applied: answer.applied } } }
            : line;
        const text = plain(`${way} ${JSON.stringify(said)}`);
        if (process.env.CHECK_TRACE) console.error(text.slice(0, 900));
        now.push(text.slice(0, 400));
        if (now.length > 14) now.shift();
      },
    });
    return {
      ...check,
      version: version ?? check.version,
      steps: check.steps.map((each) =>
        each.result === 'broken' ? { ...each, lines: lines.get(each.step) ?? [] } : each,
      ),
    };
  } finally {
    // A program may hold its files a moment longer on Windows.
    try {
      rmSync(folder, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
    } catch {
      console.error(`${id}: ${folder} could not be removed`);
    }
  }
}

for (const id of args.length ? args : ids) {
  const launch = root ? underRoot(id) : locate(id);
  if (!launch) {
    console.log(`${id}: not installed${root ? ' under --root' : ''}`);
    // Asked for by name and not there is a failure; one of all of them is not.
    if (args.length) failed = true;
    continue;
  }
  if (id === 'agy' && !real) {
    console.log('agy: not checked (it takes no false model; --real uses your own sign-in)');
    continue;
  }
  for (const last of twice ? [false, true] : [true]) {
    const check = await look(id, launch);
    checks[id] = check;
    // At once: what was seen is not lost with a program that hangs or a run that is cut.
    if (out)
      writeFileSync(out, `${JSON.stringify({ at: new Date().toISOString(), checks }, null, 2)}\n`);
    const name = `${id} ${check.version}`;
    for (const { step, result, said } of check.steps)
      console.log(`${name}  ${step.padEnd(10)} ${result}${said ? `  (${said})` : ''}`);
    const of = (result) => check.steps.filter((each) => each.result === result);
    const bad = of('broken');
    const absent = of('missing').map((each) => each.step);
    console.log(
      `${name}: ${of('ok').length} ok, ${absent.length} missing${absent.length ? ` (${absent.join(', ')})` : ''}, ${bad.length} broken${bad.length ? ` (${bad.map((each) => each.step).join(', ')})` : ''}`,
    );
    if (bad.length && !last) {
      console.log(`${name}: trying once more`);
      continue;
    }
    if (bad.length) failed = true;
    else if (note && !quick) {
      const path = fileURLToPath(new URL('../../src/harness/known.json', import.meta.url));
      const known = JSON.parse(readFileSync(path, 'utf8'));
      // Every step it has had, so that none can stop working and be taken for one it never had.
      const steps = new Set([...(known[id]?.steps ?? []), ...of('ok').map((each) => each.step)]);
      steps.delete('plan');
      known[id] = {
        version: check.version,
        steps: CONTRACT_STEPS.filter((each) => steps.has(each)),
        at: check.at.slice(0, 10),
        by: real ? 'account' : 'false-model',
        system: process.platform,
      };
      writeFileSync(path, `${JSON.stringify(known, null, 2)}\n`);
    }
    break;
  }
}

stub?.close();
process.exitCode = failed ? 1 : 0;
