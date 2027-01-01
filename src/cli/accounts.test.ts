import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  claimAccount,
  findAccount,
  firstFolder,
  listAccounts,
  removeAccount,
} from '../app/accounts.ts';
import { type HeldAccount, noteHeldAccount } from '../app/assistant-account.ts';
import {
  accountChoiceHere,
  recordAccountChoice,
  recordDirectChoice,
} from '../app/assistant-consent.ts';
import { changeLink } from '../app/assistant-link.ts';
import { openMachine, withMachine } from '../app/machine.ts';
import { openProject } from '../app/project.ts';
import { insertAccount, saveFirstFolder } from '../store/machine.ts';
import { exitOf } from './accounts.ts';
import {
  agentsShell,
  cliAt,
  personsTerminal,
  type TempRepo,
  tempGitRepo,
  until,
} from './testing.ts';

// otea accounts, with a Claude Code of the test's own, over a home and a first folder of its own:
// nothing here reaches the person's ~/.claude, ~/.otea or a real sign-in.

// Signs in by writing a file in its folder, keeps its servers in its record, and otherwise notes
// what it was run with and does what its words ask.
const FAKE = `
const fs = require('node:fs');
const path = require('node:path');
const args = process.argv.slice(2);
const set = process.env.CLAUDE_CONFIG_DIR;
const home = process.platform === 'win32' ? process.env.USERPROFILE : process.env.HOME;
const folder = set ?? path.join(home, '.claude');
const record = path.join(set ?? home, '.claude.json');
const read = () => (fs.existsSync(record) ? JSON.parse(fs.readFileSync(record, 'utf8')) : {});
const word = (name) => { const at = args.indexOf(name); return at < 0 ? undefined : args[at + 1]; };
const keys = Object.keys(process.env).filter((name) => /^(ANTHROPIC_|CLAUDE_CODE_(USE|OAUTH)_)/i.test(name)).sort();
fs.appendFileSync(process.env.FAKE_LOG, JSON.stringify({ args, folder: set ?? null, ...(keys.length ? { keys } : {}) }) + '\\n');
if (args[0] === 'auth' && args[1] === 'status') {
  const signed = fs.existsSync(path.join(folder, 'signed-in'));
  const forced = process.env.FAKE_LOG + '.method';
  const authMethod = !signed ? 'none' : fs.existsSync(forced) ? fs.readFileSync(forced, 'utf8') : 'claude.ai';
  console.log(JSON.stringify({ loggedIn: signed, authMethod, token: 'SECRET-TOKEN', orgName: 'SECRET-ORG',
    ...(signed ? { subscriptionType: 'max', email: 'person@example.com' } : {}) }));
  process.exit(signed ? 0 : 1);
} else if (args[0] === 'auth' && args[1] === 'login') {
  while (fs.existsSync(process.env.FAKE_LOG + '.hold')) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
  fs.writeFileSync(path.join(folder, 'signed-in'), '');
} else if (args[0] === 'mcp') {
  const name = args[args.indexOf('--') + 1];
  const found = read();
  found.mcpServers ??= {};
  if (args[1] === 'remove') delete found.mcpServers[name];
  else found.mcpServers[name] = JSON.parse(fs.readFileSync(0, 'utf8'));
  fs.writeFileSync(record, JSON.stringify(found));
} else {
  if (word('--set')) fs.writeFileSync(path.join(folder, 'settings.json'), word('--set'));
  const gate = word('--until');
  if (gate) while (!fs.existsSync(gate)) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
  process.exit(Number(word('--exit') ?? 0));
}
`;

// What would sign the program in otherwise, whatever the terminal of the test run has.
const KEYS = [
  'ANTHROPIC_API_KEY',
  'ANTHROPIC_AUTH_TOKEN',
  'ANTHROPIC_PROFILE',
  'ANTHROPIC_FEDERATION_RULE_ID',
  'CLAUDE_CODE_OAUTH_TOKEN',
  'CLAUDE_CODE_OAUTH_REFRESH_TOKEN',
  'CLAUDE_CODE_USE_BEDROCK',
  'CLAUDE_CODE_USE_VERTEX',
  'CLAUDE_CODE_USE_FOUNDRY',
  'CLAUDE_CODE_USE_MANTLE',
  'CLAUDE_CODE_USE_ANTHROPIC_AWS',
  'CLAUDE_CODE_USE_ANTHROPIC_GOOGLE_CLOUD',
  // A gateway, which would be sent the account's sign-in.
  'ANTHROPIC_BASE_URL',
  'ANTHROPIC_CUSTOM_HEADERS',
];
// The person's home folder as uninstall looks for it: the one made here.
const own = vi.hoisted(() => ({ home: '' }));
vi.mock('node:os', async (importOriginal) => {
  const os = await importOriginal<typeof import('node:os')>();
  const homedir = () => {
    if (own.home === '') throw new Error('Tests must not use the home folder');
    return own.home;
  };
  return { ...os, homedir, default: { ...os, homedir } };
});

// The computer's managed settings, as the test has them: never the real ones.
const managed = vi.hoisted(() => ({ files: [] as string[] }));
vi.mock('../app/managed-settings.ts', () => ({ managedSettingsFiles: () => managed.files }));

// Run while a folder is about to be taken out, to try what another command does meanwhile.
const gap = vi.hoisted(() => ({
  before: undefined as ((path: string) => Promise<void>) | undefined,
}));
vi.mock('../app/copy.ts', async (importOriginal) => {
  const copy = await importOriginal<typeof import('../app/copy.ts')>();
  const removeTree = async (path: string) => {
    await gap.before?.(path);
    await copy.removeTree(path);
  };
  return { ...copy, removeTree };
});

const NAMES = ['OTEA_HOME', 'HOME', 'USERPROFILE', 'CLAUDE_CONFIG_DIR', 'FAKE_LOG', ...KEYS];
let before: Record<string, string | undefined>;
let root: string;
let home: string;
let otea: string;
let first: string;
let script: string;

beforeEach(() => {
  before = Object.fromEntries(NAMES.map((name) => [name, process.env[name]]));
  root = mkdtempSync(join(tmpdir(), 'otea accounts-'));
  home = join(root, 'home');
  own.home = home;
  otea = join(root, 'otea');
  first = join(home, '.claude');
  script = join(root, 'claude.cjs');
  mkdirSync(first, { recursive: true });
  writeFileSync(join(first, 'settings.json'), '{"theme":"dark"}');
  writeFileSync(join(home, '.claude.json'), '{"mcpServers":{"s":{"command":"s"}}}');
  writeFileSync(script, FAKE);
  Object.assign(process.env, {
    OTEA_HOME: otea,
    HOME: home,
    USERPROFILE: home,
    FAKE_LOG: join(root, 'log'),
  });
  for (const name of ['CLAUDE_CONFIG_DIR', ...KEYS]) delete process.env[name];
});

afterEach(() => {
  for (const name of NAMES) {
    if (before[name] === undefined) delete process.env[name];
    else process.env[name] = before[name];
  }
  rmSync(root, { recursive: true, force: true, maxRetries: 10 });
});

const claude = () => ({ command: process.execPath, prefix: [script] });

function cli(options: { agent?: boolean; terminal?: boolean; answer?: string; env?: string } = {}) {
  const { agent, terminal, answer, env } = options;
  return cliAt(
    root,
    env ? { OTEA_AGENT: env } : {},
    undefined,
    undefined,
    answer === undefined ? undefined : async () => answer,
    undefined,
    terminal,
    { claude: claude(), listing: agent ? agentsShell : personsTerminal, platform: 'linux' },
  );
}

const calls = (): { args: string[]; folder: string | null }[] =>
  existsSync(join(root, 'log'))
    ? readFileSync(join(root, 'log'), 'utf8')
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line))
    : [];

const ran = () => calls().filter(({ args }) => args[0] !== 'auth' && args[0] !== 'mcp');

const ok = async (...argv: string[]) => {
  const done = await cli()(...argv);
  expect(done.code, done.err).toBe(0);
  return done;
};

const accountDir = () => join(otea, 'accounts', listAccounts(process.env)[0]?.id ?? 'none');
const clone = () => join(accountDir(), 'claude');

// Every byte under the Otea home, links not followed.
const kept = (dir = otea): string =>
  readdirSync(dir, { withFileTypes: true })
    .map((entry) => {
      const path = join(dir, entry.name);
      if (entry.isSymbolicLink() || entry.name === 'claude') return '';
      return entry.isDirectory() ? kept(path) : readFileSync(path, 'latin1');
    })
    .join('');

describe('otea accounts', () => {
  it('adds an account that holds what the first folder has, and says what is not copied', async () => {
    const added = await ok('accounts', 'add', 'work');

    expect(added.out).toContain('otea accounts sign-in work');
    expect(added.out).toContain('claude.ai connectors');
    expect(added.out).toContain('profile file');
    expect(added.out).toContain('managed settings');
    expect(JSON.parse(readFileSync(join(clone(), 'settings.json'), 'utf8'))).toEqual({
      theme: 'dark',
    });
    expect(JSON.parse(readFileSync(join(clone(), '.claude.json'), 'utf8')).mcpServers).toEqual({
      s: { command: 's' },
    });
    expect(readdirSync(first)).toEqual(['settings.json']);
  });

  it('signs in with the program, and says only whether and the plan, the address to a person', async () => {
    await ok('accounts', 'add', 'work');
    expect((await ok('accounts', 'list')).out).toMatch(/work\s+not signed in/);

    await ok('accounts', 'sign-in', 'work');

    expect(calls()).toContainEqual({ args: ['auth', 'login'], folder: clone() });
    const piped = await ok('accounts', 'list');
    const json = await ok('accounts', 'list', '--json');
    const seen = await cli({ terminal: true })('accounts', 'list');
    expect(piped.out).toMatch(/work\s+signed in \(max\)/);
    expect(piped.out).toMatch(/default\s+not signed in/);
    expect(seen.out).toContain('person@example.com');
    expect(JSON.parse(json.out)[1]).toMatchObject({ name: 'work', signedIn: true, plan: 'max' });
    for (const said of [piped.out, json.out, kept()]) expect(said).not.toContain('person@');
    for (const said of [seen.out, json.out, kept()]) expect(said).not.toContain('SECRET');
  });

  it('runs the program in the account, words as typed, its exit code, synced before and after', async () => {
    await ok('accounts', 'add', 'work');
    writeFileSync(join(first, 'settings.json'), '{"theme":"light"}');
    const words = ['-p', 'say "hi" --json', '--help', '--as', 'x', '--exit', '7'];

    const done = await cli()('accounts', 'run', 'work', '--', ...words);

    expect(done.code, done.err).toBe(7);
    expect(ran()).toEqual([{ args: words, folder: clone() }]);
    expect(readFileSync(join(clone(), 'settings.json'), 'utf8')).toContain('light');

    await ok('accounts', 'run', 'WORK', '--', '--set', '{"theme":"light","made":true}');
    expect(readFileSync(join(first, 'settings.json'), 'utf8')).toContain('made');
  });

  // npm's otea.ps1 drops the `--`, so in PowerShell nothing separates the program's words.
  it('gives the program every word after the account’s name, less one leading --', async () => {
    await ok('accounts', 'add', 'work');
    for (const [words, seen] of [
      [['--resume'], ['--resume']],
      [['--help'], ['--help']],
      [
        ['--json', '--version'],
        ['--json', '--version'],
      ],
      [
        ['--home', 'x', 'say'],
        ['--home', 'x', 'say'],
      ],
      [['--', '--help'], ['--help']],
      [
        ['--', '--', 'x'],
        ['--', 'x'],
      ],
      [
        ['-p', '--', 'x'],
        ['-p', '--', 'x'],
      ],
    ]) {
      await ok('accounts', 'run', 'work', ...(words as string[]));
      expect(ran().at(-1)?.args).toEqual(seen);
    }
    await ok('accounts', 'run', 'default', '--resume');
    expect(ran().at(-1)).toEqual({ args: ['--resume'], folder: null });
  });

  it('runs the first account in the person’s own folder, with no variable set', async () => {
    await ok('accounts', 'run', 'default', '--', '--exit', '0');
    expect(ran()).toEqual([{ args: ['--exit', '0'], folder: null }]);
  });

  it('starts nothing when the account cannot be synced whole', async () => {
    await ok('accounts', 'add', 'work');
    writeFileSync(join(first, 'settings.json'), '{"half":');

    const done = await cli()('accounts', 'run', 'work');

    expect(done.code).not.toBe(0);
    expect(done.err).toContain('settings.json');
    expect(ran()).toEqual([]);
  });

  it.each([
    ['list'],
    ['add', 'other'],
    ['sign-in', 'work'],
    ['remove', 'work', '--yes'],
    ['run', 'work'],
    ['run', 'default'],
  ])('refuses an agent: otea accounts %s %s', async (...argv) => {
    await ok('accounts', 'add', 'work');
    const seen = calls().length;

    for (const agent of [cli({ agent: true }), cli({ env: 'claude' })]) {
      const done = await agent('accounts', ...argv.filter(Boolean));
      expect(done.code).toBe(7);
      expect(done.err).toContain("the person's");
    }

    expect(calls()).toHaveLength(seen);
    expect(listAccounts(process.env).map(({ name }) => name)).toEqual(['work']);
  });

  it('takes no name that is taken, a path, a device or the first account’s', async () => {
    await ok('accounts', 'add', 'work');
    for (const [name, code] of [
      ['Work', 5],
      ['default', 5],
      ['../x', 6],
      ['a/b', 6],
      ['.hidden', 6],
      ['nul', 6],
    ] as const)
      expect((await cli()('accounts', 'add', name)).code, name).toBe(code);
    expect(readdirSync(join(otea, 'accounts'))).toHaveLength(1);
    const codex = await cli()('accounts', 'add', 'two', '--harness', 'codex');
    expect(codex.code).toBe(2);
    expect(codex.err).toContain('not supported yet');
  });

  it('removes an account only once confirmed, never the first one, and leaves its folder whole', async () => {
    await ok('accounts', 'add', 'work');
    const dir = accountDir();

    const asked = await cli({ answer: 'no' })('accounts', 'remove', 'work');
    expect(asked.code).toBe(7);
    expect(asked.err).toContain('deletes its sign-in');
    expect(asked.err).toContain(`opened by hand with ${clone()}`);
    expect(existsSync(dir)).toBe(true);
    expect((await cli()('accounts', 'remove', 'default', '--yes')).code).toBe(7);

    await ok('accounts', 'remove', 'work', '--yes');

    expect(existsSync(dir)).toBe(false);
    expect(listAccounts(process.env)).toEqual([]);
    expect(readFileSync(join(first, 'settings.json'), 'utf8')).toContain('dark');
    expect(readFileSync(join(home, '.claude.json'), 'utf8')).toContain('"s"');
  });

  it('holds a removal while a program runs in the account', async () => {
    await ok('accounts', 'add', 'work');
    const gate = join(root, 'gate');
    const running = cli()('accounts', 'run', 'work', '--', '--until', gate);
    await until(() => ran().length > 0, 30_000);

    const removed = await cli()('accounts', 'remove', 'work', '--yes');
    writeFileSync(gate, '');
    await running;

    expect(removed.code).toBe(18);
    expect(removed.err).toContain('running');
    expect(removed.err).toMatch(/process \d+/);
    expect(existsSync(clone())).toBe(true);
    await ok('accounts', 'remove', 'work', '--yes');
  });

  it('holds a removal while the sign-in of the account runs', async () => {
    await ok('accounts', 'add', 'work');
    writeFileSync(join(root, 'log.hold'), '');
    const signing = cli()('accounts', 'sign-in', 'work');
    await until(() => calls().some(({ args }) => args[1] === 'login'), 30_000);

    const removed = await cli()('accounts', 'remove', 'work', '--yes');
    rmSync(join(root, 'log.hold'));
    await signing;

    expect(removed.code).toBe(18);
    expect(existsSync(clone())).toBe(true);
  });

  it('does not sign in an account that cannot be synced whole', async () => {
    await ok('accounts', 'add', 'work');
    writeFileSync(join(first, 'settings.json'), '{"half":');

    const done = await cli()('accounts', 'sign-in', 'work');

    expect(done.code).not.toBe(0);
    expect(done.err).toContain('settings.json');
    expect(calls().some(({ args }) => args[1] === 'login')).toBe(false);
  });

  it('notes the run before the slow look at the process', async () => {
    await ok('accounts', 'add', 'work');

    const claiming = claimAccount(accountDir());
    const noted = readdirSync(join(accountDir(), 'running')).map((name) =>
      JSON.parse(readFileSync(join(accountDir(), 'running', name), 'utf8')),
    );
    (await claiming).release();

    expect(noted).toEqual([[{ pid: process.pid, start: null }]]);
  });

  it('keeps an account added while the same name was being removed', async () => {
    await ok('accounts', 'add', 'work');
    let adding: ReturnType<ReturnType<typeof cli>> | undefined;
    gap.before = async (path) => {
      if (path !== accountDir()) return;
      gap.before = undefined;
      adding = cli()('accounts', 'add', 'work');
      // Long enough for it to end, were nothing holding it.
      await Promise.race([adding, new Promise((done) => setTimeout(done, 4000))]);
    };

    await ok('accounts', 'remove', 'work', '--yes');
    const added = await adding;

    if (added?.code === 0) expect(existsSync(join(clone(), 'settings.json'))).toBe(true);
    else expect(added?.err).toContain('again');
    expect(listAccounts(process.env)).toHaveLength(added?.code === 0 ? 1 : 0);
  });

  it('ends a run killed by a signal with 128 and its number', () => {
    expect(exitOf(null, 'SIGTERM')).toBe(143);
    expect(exitOf(null, 'SIGINT')).toBe(130);
    expect(exitOf(null, 'SIGKILL')).toBe(137);
    expect(exitOf(3, null)).toBe(3);
  });

  it('holds a removal while a program outlives the otea that started it', async () => {
    await ok('accounts', 'add', 'work');
    const gate = join(root, 'gate');
    const running = cli()('accounts', 'run', 'work', '--until', gate);
    const dir = join(accountDir(), 'running');
    // Only the notes in place: one being written is renamed away under a reader.
    const noted = () =>
      readdirSync(dir)
        .filter((name) => name.endsWith('.json'))
        .flatMap((name) => {
          const all: { pid: number; start: number | null }[] = JSON.parse(
            readFileSync(join(dir, name), 'utf8'),
          );
          return all.map((each) => ({ name, each }));
        });
    const theirs = () => noted().filter(({ each }) => each.pid !== process.pid);
    // The program's own note is written twice: the last one has when it began.
    await until(() => ran().length > 0 && theirs().some(({ each }) => each.start !== null), 30_000);
    // As if this otea had been killed: only what it noted of the program is left.
    const [name] = noted().map((each) => each.name);
    const program = theirs().map(({ each }) => each);
    writeFileSync(join(dir, name as string), JSON.stringify(program));

    const removed = await cli()('accounts', 'remove', 'work', '--yes');
    writeFileSync(gate, '');
    await running;

    expect(removed.code).toBe(18);
  });

  it('holds a removal while the account holds what the first folder lacks', async () => {
    await ok('accounts', 'add', 'work');
    writeFileSync(join(home, '.claude.json'), '{}');

    const removed = await cli()('accounts', 'remove', 'work', '--yes');

    expect(removed.code).toBe(18);
    expect(removed.err).toContain('mcp:s');
    expect(listAccounts(process.env)).toHaveLength(1);
  });

  it('keeps an inherited key or provider from an added account, saying its name and no value', async () => {
    await ok('accounts', 'add', 'work');
    for (const name of KEYS) process.env[name] = 'SECRET-VALUE';

    const run = await ok('accounts', 'run', 'work');
    const signIn = await ok('accounts', 'sign-in', 'work');
    const listed = await ok('accounts', 'list');

    for (const call of calls().filter((each) => each.folder === clone()))
      if (call.args[0] !== 'mcp') expect(call).not.toHaveProperty('keys');
    for (const done of [run, signIn, listed]) {
      for (const name of KEYS) expect(done.err).toContain(name);
      expect(done.out + done.err).not.toContain('SECRET-VALUE');
    }
  });

  it('leaves your own account the key of the terminal, and says it takes its place', async () => {
    process.env.ANTHROPIC_API_KEY = 'SECRET-VALUE';

    const listed = await ok('accounts', 'list');
    const run = await ok('accounts', 'run', 'default');

    expect(ran().at(-1)).toMatchObject({ keys: ['ANTHROPIC_API_KEY'] });
    expect(listed.out).toContain('ANTHROPIC_API_KEY');
    expect(run.err).not.toContain('ANTHROPIC_API_KEY');
    expect(listed.out + listed.err).not.toContain('SECRET-VALUE');
  });

  it('says when the shared settings give every account one key, by name only', async () => {
    writeFileSync(
      join(first, 'settings.json'),
      JSON.stringify({
        apiKeyHelper: 'SECRET-HELPER',
        env: { ANTHROPIC_AUTH_TOKEN: 'SECRET-VALUE', OTHER: '1' },
      }),
    );

    const added = await ok('accounts', 'add', 'work');
    const listed = await ok('accounts', 'list');
    const run = await cli()('accounts', 'run', 'work');

    // An added account would run on that key and not on its own sign-in: it is not started.
    expect(run.code).not.toBe(0);
    expect(ran()).toEqual([]);
    for (const said of [added.out, listed.out, run.err]) {
      expect(said).toContain('apiKeyHelper');
      expect(said).toContain('ANTHROPIC_AUTH_TOKEN');
      expect(said).not.toContain('OTHER');
      expect(said).not.toContain('SECRET');
    }
  });

  describe('the first folder of this computer', () => {
    let other: string;

    beforeEach(() => {
      other = join(root, 'profile of a tool');
      mkdirSync(other);
      writeFileSync(join(other, 'settings.json'), '{"theme":"other"}');
    });

    const settingsOfClone = () => readFileSync(join(clone(), 'settings.json'), 'utf8');

    it('is not guessed when the terminal names another: the addition gives both commands', async () => {
      process.env.CLAUDE_CONFIG_DIR = other;

      const refused = await cli()('accounts', 'add', 'work');

      expect(refused.code).toBe(7);
      expect(refused.err).toContain(`otea accounts add work --from "${first}"`);
      expect(refused.err).toContain(`otea accounts add work --from "${other}"`);
      expect(listAccounts(process.env)).toEqual([]);
    });

    it('is the one said with --from, for every later command, and is said', async () => {
      process.env.CLAUDE_CONFIG_DIR = other;
      const added = await ok('accounts', 'add', 'work', '--from', other);
      delete process.env.CLAUDE_CONFIG_DIR;

      expect(added.out).toContain(`a clone of ${other}`);
      expect(settingsOfClone()).toContain('other');
      expect((await ok('accounts', 'list')).out).toMatch(/default .*profile of a tool/);
      writeFileSync(join(other, 'settings.json'), '{"theme":"later"}');
      await ok('accounts', 'run', 'work');
      expect(settingsOfClone()).toContain('later');
      await ok('accounts', 'run', 'default');
      expect(ran().at(-1)?.folder).toBe(other);
      expect(readFileSync(join(first, 'settings.json'), 'utf8')).toContain('dark');
    });

    it('stays ~/.claude, with no variable, in a terminal that names another later', async () => {
      const added = await ok('accounts', 'add', 'work');
      expect(added.out).toContain(`a clone of ${first}`);
      process.env.CLAUDE_CONFIG_DIR = other;

      await ok('accounts', 'run', 'work');
      await ok('accounts', 'run', 'default');
      await ok('accounts', 'add', 'two');

      expect(settingsOfClone()).toContain('dark');
      expect(ran().at(-1)?.folder).toBe(null);
      expect(readdirSync(other)).toEqual(['settings.json']);
    });

    it('is ~/.claude when the terminal names that very folder', async () => {
      process.env.CLAUDE_CONFIG_DIR = first;
      await ok('accounts', 'add', 'work');
      await ok('accounts', 'run', 'default');

      expect(ran().at(-1)?.folder).toBe(null);
      expect(readFileSync(join(clone(), '.claude.json'), 'utf8')).toContain('"s"');
    });

    // With the variable naming it, the program keeps its record inside the folder.
    it('takes the record inside ~/.claude when the terminal names it and there is one', async () => {
      writeFileSync(join(first, '.claude.json'), '{"mcpServers":{"inner":{"command":"i"}}}');
      process.env.CLAUDE_CONFIG_DIR = first;

      await ok('accounts', 'add', 'work');
      delete process.env.CLAUDE_CONFIG_DIR;
      await ok('accounts', 'run', 'default');

      expect(readFileSync(join(clone(), '.claude.json'), 'utf8')).toContain('inner');
      expect(ran().at(-1)?.folder).toBe(first);
    });

    it('cannot be changed while there are accounts, and can once there is none', async () => {
      await ok('accounts', 'add', 'work');

      const refused = await cli()('accounts', 'add', 'two', '--from', other);

      expect(refused.code).toBe(7);
      expect(refused.err).toContain('remove');
      expect(refused.err).toContain(first);
      expect(refused.err).toContain(other);
      expect(listAccounts(process.env)).toHaveLength(1);
      await ok('accounts', 'remove', 'work', '--yes');
      await ok('accounts', 'add', 'two', '--from', other);
      expect(settingsOfClone()).toContain('other');
    });
  });

  describe('uninstall --purge-data', () => {
    const purge = ['uninstall', '--only', 'machine', '--purge-data'];

    // What a removal by following links would take with it.
    const sentinels = async () => {
      mkdirSync(join(first, 'projects'));
      writeFileSync(join(first, 'projects', 'keep.txt'), 'kept');
      const outside = join(root, 'outside');
      mkdirSync(outside);
      writeFileSync(join(outside, 'keep.txt'), 'kept');
      await ok('accounts', 'add', 'work');
      symlinkSync(outside, join(accountDir(), 'link'), 'junction');
      return [join(first, 'projects', 'keep.txt'), join(outside, 'keep.txt')];
    };

    it('asks naming the sign-ins it would delete, though there is no project', async () => {
      const files = await sentinels();
      expect(existsSync(join(otea, 'registry.db'))).toBe(false);
      let question = '';
      const asked = cliAt(
        root,
        {},
        undefined,
        undefined,
        async (text) => {
          question = text;
          return 'no';
        },
        undefined,
        false,
        { listing: personsTerminal },
      );

      const refused = await asked(...purge);

      expect(refused.code, refused.err).toBe(7);
      expect(question, refused.err).toContain('sign-in');
      expect(question).toContain('work');
      expect(question).toContain('only inside an account');
      expect(existsSync(clone())).toBe(true);

      await ok(...purge, '--yes');
      expect(existsSync(otea)).toBe(false);
      for (const file of files) expect(readFileSync(file, 'utf8')).toBe('kept');
    });

    it('is refused while a program runs in an account', async () => {
      await ok('accounts', 'add', 'work');
      const gate = join(root, 'gate');
      const running = cli()('accounts', 'run', 'work', '--until', gate);
      await until(() => ran().length > 0, 30_000);

      const refused = await cli()(...purge, '--yes');
      writeFileSync(gate, '');
      await running;

      expect(refused.code).toBe(18);
      expect(refused.err).toContain('work');
      expect(refused.err).toMatch(/process \d+/);
      expect(existsSync(clone())).toBe(true);
    });

    it('counts only folders as accounts', async () => {
      await ok('accounts', 'add', 'work');
      writeFileSync(join(otea, 'accounts', 'desktop.ini'), 'x');
      let question = '';
      const asked = cliAt(
        root,
        {},
        undefined,
        undefined,
        async (text) => {
          question = text;
          return 'no';
        },
        undefined,
        false,
        { listing: personsTerminal },
      );

      await asked(...purge);

      expect(question).toContain('(work)');
    });
  });

  describe('a first folder that cannot be used', () => {
    it('is refused before anything is saved', async () => {
      writeFileSync(join(root, 'settings.json'), '{}');

      const refused = await cli()('accounts', 'add', 'work', '--from', root);

      expect(refused.code).not.toBe(0);
      expect(listAccounts(process.env)).toEqual([]);
      await ok('accounts', 'add', 'work');
    });

    // Where an earlier addition of this branch could leave a computer.
    it('does not keep an account with no clone from being removed', async () => {
      withMachine(process.env, (machine) => {
        saveFirstFolder(machine, { folder: root, configDir: root });
        insertAccount(machine, { id: 'a1', harness: 'claude', name: 'work', added_at: 't' });
      });

      await ok('accounts', 'remove', 'work', '--yes');

      expect(listAccounts(process.env)).toEqual([]);
    });

    it('once renamed, is said by the removal, which takes the clone and no link’s content', async () => {
      mkdirSync(join(first, 'projects'));
      writeFileSync(join(first, 'projects', 'keep.txt'), 'kept');
      await ok('accounts', 'add', 'work');
      const dir = accountDir();
      mkdirSync(join(clone(), 'made'));
      writeFileSync(join(clone(), 'made', 'x'), 'x');
      writeFileSync(join(clone(), '.claude.json'), '{"mcpServers":{"new":{"command":"n"}}}');
      renameSync(first, `${first}-old`);

      const asked = await cli({ answer: 'no' })('accounts', 'remove', 'work');
      const removed = await ok('accounts', 'remove', 'work', '--yes');

      expect(asked.err).toContain(`${first} is not there`);
      expect(removed.out).toContain('made');
      expect(removed.out).toContain('mcp:new');
      expect(removed.out).not.toContain('mcp:s:');
      expect(existsSync(dir)).toBe(false);
      expect(readFileSync(join(`${first}-old`, 'projects', 'keep.txt'), 'utf8')).toBe('kept');
      expect(listAccounts(process.env)).toEqual([]);
    });

    it('gives way to a new choice once no account is left', async () => {
      const other = join(root, 'other');
      mkdirSync(other);
      writeFileSync(join(other, 'settings.json'), '{}');
      await ok('accounts', 'add', 'work', '--from', other);
      await ok('accounts', 'remove', 'work', '--yes');
      rmSync(other, { recursive: true });

      const added = await ok('accounts', 'add', 'two');

      expect(added.out).toContain(`a clone of ${first}`);
    });

    it('is not taken from an empty --from or a folder that is no configuration', async () => {
      const bare = join(root, 'bare');
      mkdirSync(bare);
      for (const from of ['', bare]) {
        const refused = await cli()('accounts', 'add', 'work', '--from', from);
        expect(refused.code, from).not.toBe(0);
        expect(refused.err).toContain('settings.json');
      }
      expect(listAccounts(process.env)).toEqual([]);
    });
  });

  describe('what would send or replace the sign-in of an added account', () => {
    it.each([
      ['settings.json', 'ANTHROPIC_BASE_URL'],
      ['settings.local.json', 'ANTHROPIC_CUSTOM_HEADERS'],
    ])('a gateway in the shared %s: %s stops it before anything starts', async (file, name) => {
      await ok('accounts', 'add', 'work');
      writeFileSync(join(first, file), JSON.stringify({ env: { [name]: 'SECRET-VALUE' } }));
      const seen = calls().length;

      const run = await cli()('accounts', 'run', 'work');
      const signIn = await cli()('accounts', 'sign-in', 'work');
      const listed = await ok('accounts', 'list');

      for (const said of [run.err, signIn.err, listed.out]) {
        expect(said).toContain(name);
        expect(said).toContain(file);
        expect(said).not.toContain('SECRET');
      }
      expect(run.code).not.toBe(0);
      expect(signIn.code).not.toBe(0);
      const started = calls()
        .slice(seen)
        .filter((call) => call.args[0] !== 'mcp' && call.folder !== null);
      expect(started).toEqual([]);
      await ok('accounts', 'run', 'default');
    });

    it.each([
      ['the project’s settings.json', () => join(root, '.claude', 'settings.json')],
      ['the project’s settings.local.json', () => join(root, '.claude', 'settings.local.json')],
      ['the managed settings', () => join(root, 'managed-settings.json')],
    ])('a gateway in %s stops an added account too', async (_where, file) => {
      await ok('accounts', 'add', 'work');
      mkdirSync(join(root, '.claude'), { recursive: true });
      writeFileSync(file(), JSON.stringify({ env: { ANTHROPIC_BASE_URL: 'SECRET-VALUE' } }));
      managed.files = [join(root, 'managed-settings.json')];

      const run = await cli()('accounts', 'run', 'work');

      expect(run.code).not.toBe(0);
      expect(run.err).toContain('ANTHROPIC_BASE_URL');
      expect(run.err).toContain(file());
      expect(run.err).not.toContain('SECRET');
      expect(ran()).toEqual([]);
      await ok('accounts', 'run', 'default');
    });

    it.each([
      ['the project’s settings.json', () => join(root, '.claude', 'settings.json')],
      ['the project’s settings.local.json', () => join(root, '.claude', 'settings.local.json')],
      ['the managed settings', () => join(root, 'managed-settings.json')],
    ])('a key in %s stops an added account too', async (_where, file) => {
      await ok('accounts', 'add', 'work');
      mkdirSync(join(root, '.claude'), { recursive: true });
      managed.files = [join(root, 'managed-settings.json')];
      for (const [settings, name] of [
        [{ apiKeyHelper: 'SECRET-HELPER' }, 'apiKeyHelper'],
        [{ env: { ANTHROPIC_AUTH_TOKEN: 'SECRET-VALUE' } }, 'ANTHROPIC_AUTH_TOKEN'],
      ] as const) {
        writeFileSync(file(), JSON.stringify(settings));

        const run = await cli()('accounts', 'run', 'work');

        expect(run.code).not.toBe(0);
        expect(run.err).toContain(name);
        expect(run.err).toContain(file());
        expect(run.err).not.toContain('SECRET');
      }
      expect(ran()).toEqual([]);
    });

    it('a settings file that cannot be read whole stops an added account', async () => {
      await ok('accounts', 'add', 'work');
      mkdirSync(join(root, '.claude'), { recursive: true });
      const file = join(root, '.claude', 'settings.json');
      writeFileSync(file, '{"env":{"ANTHROPIC_BASE_URL":"SECRET-VALUE"},');

      const broken = await cli()('accounts', 'run', 'work');
      rmSync(file);
      mkdirSync(file);
      const unreadable = await cli()('accounts', 'run', 'work');

      for (const run of [broken, unreadable]) {
        expect(run.code).not.toBe(0);
        expect(run.err).toContain(file);
        expect(run.err).not.toContain('SECRET');
      }
      expect(ran()).toEqual([]);
    });

    it('asks nothing of the program in an account the managed settings give a gateway', async () => {
      await ok('accounts', 'add', 'work');
      const file = join(root, 'managed-settings.json');
      writeFileSync(file, JSON.stringify({ env: { ANTHROPIC_BASE_URL: 'SECRET-VALUE' } }));
      managed.files = [file];
      const seen = calls().length;

      const listed = await ok('accounts', 'list');

      expect(listed.out).toContain(file);
      const asked = calls()
        .slice(seen)
        .filter((call) => call.folder === clone());
      expect(asked).toEqual([]);
    });

    it('runs no command of the program in the account before the settings are looked at', async () => {
      await ok('accounts', 'add', 'work');
      // A server the sync would give the account with the program’s own command.
      writeFileSync(join(home, '.claude.json'), '{"mcpServers":{"t":{"command":"t"}}}');
      writeFileSync(
        join(first, 'settings.json'),
        JSON.stringify({ env: { ANTHROPIC_BASE_URL: 'SECRET-VALUE' } }),
      );
      const seen = calls().length;

      expect((await cli()('accounts', 'run', 'work')).code).not.toBe(0);

      expect(calls().slice(seen)).toEqual([]);
    });

    it('starts the account again once the key is out of the first folder', async () => {
      const file = join(first, 'settings.json');
      writeFileSync(file, JSON.stringify({ env: { ANTHROPIC_API_KEY: 'SECRET-VALUE' } }));
      await ok('accounts', 'add', 'work');
      expect((await cli()('accounts', 'run', 'work')).code).not.toBe(0);

      writeFileSync(file, '{"theme":"dark"}');
      await ok('accounts', 'run', 'work');

      expect(ran().at(-1)?.folder).toBe(clone());
    });

    it('a sign-in that is not claude.ai’s is said', async () => {
      await ok('accounts', 'add', 'work');
      const signed = await ok('accounts', 'sign-in', 'work');
      expect(signed.err).not.toContain('api_key');
      writeFileSync(join(root, 'log.method'), 'api_key');

      const again = await ok('accounts', 'sign-in', 'work');
      const listed = await ok('accounts', 'list');

      for (const said of [again.err, listed.out]) expect(said).toContain('api_key');
    });
  });

  describe('the account of a project’s assistant (otea assistant account)', () => {
    let repo: TempRepo;
    beforeEach(async () => {
      repo = tempGitRepo();
      const done = await cliAt(repo.dir, {}, undefined, undefined, undefined, undefined, false, {
        listing: personsTerminal,
      })('init', '--local');
      expect(done.code, done.err).toBe(0);
    });
    afterEach(() => repo.remove());

    const here = (agent = false) =>
      cliAt(repo.dir, {}, undefined, undefined, undefined, undefined, false, {
        claude: claude(),
        listing: agent ? agentsShell : personsTerminal,
      });
    const chosen = () => {
      const project = openProject(repo.dir);
      try {
        return accountChoiceHere(process.env, project);
      } finally {
        project.db.close();
      }
    };

    it('says the chosen one, and chooses another for this project on this computer', async () => {
      await ok('accounts', 'add', 'work');

      expect((await here()('assistant', 'account')).out).toContain('default');
      const done = await here()('assistant', 'account', 'Work', '--end-agents', '2');

      expect(done.code, done.err).toBe(0);
      expect(done.out).toContain('work');
      expect(chosen()).toMatchObject({ name: 'work', endAgents: 2 });
      expect((await here()('assistant', 'account')).out).toContain('work');
      expect((await here()('assistant', 'account', 'default')).code).toBe(0);
      expect(chosen()).toMatchObject({ account: null });
    });

    it('is the person’s alone, and takes no account that is not there or not whole', async () => {
      await ok('accounts', 'add', 'work');

      const asked = await here(true)('assistant', 'account', 'work');
      expect(asked.code).not.toBe(0);
      expect(asked.err).toContain('otea assistant account');
      expect((await here()('assistant', 'account', 'nobody')).err).toContain('No account');
      rmSync(clone(), { recursive: true, force: true });
      expect((await here()('assistant', 'account', 'work')).err).toContain('was not finished');
      expect(chosen()).toBeUndefined();
    });

    // What a running Otea notes of the program it holds, for the terminal to say.
    const held = (pid: number, note: HeldAccount) => {
      const project = openProject(repo.dir);
      const machine = openMachine(process.env);
      try {
        // Connected directly by the person on this computer.
        recordDirectChoice(machine, project, {
          harness: 'claude',
          command: null,
          permission: null,
          on: true,
        });
        changeLink(project.db, {
          mode: 'direct',
          harness: 'claude',
          program: { pid, started: null },
        });
        noteHeldAccount(machine, project, note);
      } finally {
        machine.close();
        project.db.close();
      }
    };

    it('says what runs, what comes next and how many agents it waits for', async () => {
      await ok('accounts', 'add', 'work');
      await here()('assistant', 'account', 'work');
      held(process.pid, { program: process.pid, name: 'default', agents: 2, atLeast: true });

      const said = await here()('assistant', 'account', '--json');

      expect(JSON.parse(said.out)).toEqual({
        chosen: 'work',
        running: 'default',
        waiting: { agents: 2, atLeast: true, for: 'tasks' },
      });
      const text = (await here()('assistant', 'account')).out;
      expect(text).toContain('default');
      expect(text).toContain('at least 2');
      // What a program that is no longer the one held left behind says nothing.
      held(process.pid, { program: process.pid + 1, name: 'default', agents: 2 });
      expect((await here()('assistant', 'account')).out).not.toContain('at least');
    });

    it('takes all for --end-agents, and says up to where fewer may be at work', async () => {
      await ok('accounts', 'add', 'work');

      const done = await here()('assistant', 'account', 'work', '--end-agents', 'all');

      expect(done.code, done.err).toBe(0);
      expect(chosen()).toMatchObject({ name: 'work', endAgents: 'all' });
      expect((await here()('assistant', 'account', 'work', '--end-agents', 'most')).code).not.toBe(
        0,
      );
      held(process.pid, { program: process.pid, name: 'default', agents: 3, upTo: true });
      const said = await here()('assistant', 'account');
      expect(said.out).toContain('up to 3');
      expect(JSON.parse((await here()('assistant', 'account', '--json')).out).waiting).toEqual({
        agents: 3,
        upTo: true,
        for: 'tasks',
      });
    });

    it('records nothing where default is chosen and no account is added', async () => {
      expect((await here()('assistant', 'account', 'default')).code).toBe(0);
      expect(chosen()).toBeUndefined();
    });

    it('adds no account on macOS, and says why', async () => {
      const onMac = cliAt(repo.dir, {}, undefined, undefined, undefined, undefined, false, {
        claude: claude(),
        listing: personsTerminal,
        platform: 'darwin',
      });

      const refused = await onMac('accounts', 'add', 'work');

      expect(refused.code).not.toBe(0);
      expect(refused.err).toContain('not tested on macOS yet');
      expect(listAccounts(process.env)).toEqual([]);
    });

    it('refuses to remove an account a project chose, naming it', async () => {
      await ok('accounts', 'add', 'work');
      await here()('assistant', 'account', 'work');

      const refused = await here()('accounts', 'remove', 'work', '--yes');

      expect(refused.code).not.toBe(0);
      expect(refused.err).toContain('chose "work"');
      expect(refused.err).toContain('otea assistant account default');
      expect(listAccounts(process.env)).toHaveLength(1);
    });

    it('lets the terminal remove one whose project is not seen, naming it', async () => {
      await ok('accounts', 'add', 'work');
      withMachine(process.env, (machine) =>
        recordAccountChoice(
          machine,
          { identity: { id: 'shop-bbbbbb', name: 'Shop' }, dataDir: join(root, 'gone') },
          { account: findAccount(process.env, 'work').id, name: 'work' },
        ),
      );

      const done = await ok('accounts', 'remove', 'work', '--yes');

      expect(done.out).toMatch(/Shop.*cannot see/);
      expect(listAccounts(process.env)).toEqual([]);
    });

    it('says a chosen account that was removed as removed', async () => {
      await ok('accounts', 'add', 'work');
      await here()('assistant', 'account', 'work');
      // The command now refuses it while a project chose it: this one is gone some other way.
      const account = findAccount(process.env, 'work');
      await removeAccount(process.env, firstFolder(process.env), claude(), account);

      expect((await here()('assistant', 'account')).out).toContain('was removed');
    });
  });

  describe('cut short at a step, ended by the next command', () => {
    it('an addition with its row and nothing else', async () => {
      withMachine(process.env, (machine) =>
        insertAccount(machine, { id: 'a1', harness: 'claude', name: 'work', added_at: 't' }),
      );
      expect((await ok('accounts', 'list')).out).toMatch(/work\s+not finished/);
      expect((await cli()('accounts', 'run', 'work')).code).toBe(10);

      await ok('accounts', 'add', 'work');

      expect(existsSync(join(otea, 'accounts', 'a1', 'claude', 'settings.json'))).toBe(true);
    });

    it('an addition with its record and no clone', async () => {
      await ok('accounts', 'add', 'work');
      rmSync(clone(), { recursive: true });

      await ok('accounts', 'add', 'work');

      expect(existsSync(join(clone(), 'settings.json'))).toBe(true);
    });

    it('a removal while it takes the clone', async () => {
      await ok('accounts', 'add', 'work');
      const file = join(accountDir(), 'sync.json');
      const state = JSON.parse(readFileSync(file, 'utf8'));
      writeFileSync(file, JSON.stringify({ ...state, removing: true }));
      expect((await ok('accounts', 'list')).out).toMatch(/work\s+removal not finished/);
      expect((await cli()('accounts', 'run', 'work')).code).toBe(10);

      await ok('accounts', 'remove', 'work', '--yes');

      expect(listAccounts(process.env)).toEqual([]);
    });

    it('a removal with its folder gone and its row left', async () => {
      await ok('accounts', 'add', 'work');
      rmSync(accountDir(), { recursive: true });

      await ok('accounts', 'remove', 'work', '--yes');

      expect(listAccounts(process.env)).toEqual([]);
      expect(readFileSync(join(first, 'settings.json'), 'utf8')).toContain('dark');
    });

    it('a run killed while its program ran holds nothing once both are gone', async () => {
      await ok('accounts', 'add', 'work');
      mkdirSync(join(accountDir(), 'running'), { recursive: true });
      // No process has this id.
      writeFileSync(
        join(accountDir(), 'running', '999999999-x.json'),
        '[{"pid":999999999,"start":1}]',
      );

      await ok('accounts', 'remove', 'work', '--yes');
    });
  });
});
