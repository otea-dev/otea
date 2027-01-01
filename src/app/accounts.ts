import { execFile, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import {
  cloneOf,
  cloneStage,
  createClone,
  type Deps,
  type Paths,
  removeClone,
  type Synced,
  syncClone,
  wrongPlaces,
} from '../accounts/clone.ts';
import { claudeServers } from '../accounts/mcp.ts';
import { objectIn, readWhole } from '../accounts/whole.ts';
import { OteaError } from '../core/errors.ts';
import { harnessEnv } from '../harness/env.ts';
import type { Launch } from '../harness/found.ts';
import { transaction } from '../store/database.ts';
import {
  type AccountRow,
  deleteAccount,
  type FirstRow,
  insertAccount,
  saveFirstFolder,
  selectAccounts,
  selectFirstFolder,
} from '../store/machine.ts';
import { removeTree, samePlace } from './copy.ts';
import { oteaHome } from './home.ts';
import { withMachine } from './machine.ts';
import { managedSettingsFiles } from './managed-settings.ts';
import { processAlive } from './presence.ts';
import { identityOf, processStartAsync } from './process-start.ts';
import type { Env } from './project.ts';
import { ownFolder } from './trash.ts';

// The accounts of Claude Code on this computer (docs/specs/2026-12-31-harness-accounts.md, M2). The
// first one is the person's own configuration folder; every other one is a clone of it
// (accounts/clone.ts) in `<Otea home>/accounts/<id>`. The program signs in, itself, in its own
// folder: nothing here reads, copies or says a credential.

export const FIRST_NAME = 'default';
const HARNESS_ID = 'claude';

export type Account = AccountRow;

// The person's own folder, as their terminal has it.
export type First = {
  folder: string;
  // The program's record of this folder, where its servers are.
  record: string;
  // What `CLAUDE_CONFIG_DIR` is for it: none when the program is run without one.
  configDir: string | undefined;
};

const accountsRoot = (env: Env) => join(oteaHome(env), 'accounts');

// Windows reads USERPROFILE, the others HOME, as the program does.
const userHome = (env: Env): string =>
  (process.platform === 'win32' ? env.USERPROFILE : env.HOME) || homedir();

// With no variable the program keeps its record beside `~/.claude`; with one, inside the folder.
const firstOf = ({ folder, configDir }: FirstRow): First => ({
  folder,
  record: join(configDir === null ? dirname(folder) : folder, '.claude.json'),
  configDir: configDir ?? undefined,
});

const usual = (env: Env): FirstRow => ({
  folder: join(userHome(env), '.claude'),
  configDir: null,
});

// `~/.claude`, as this terminal has it: with the variable naming it, the program keeps its record
// inside the folder, and when there is one there that is the one.
function usualHere(env: Env, cwd: string): FirstRow {
  const own = usual(env);
  const set = saidByTerminal(env, cwd);
  return set && samePlace(set, own.folder) && existsSync(join(set, '.claude.json'))
    ? { folder: own.folder, configDir: set }
    : own;
}

// What a configuration folder has at least one of.
const CONFIGURATION = ['settings.json', 'projects', '.claude.json'];

// The folder `--from` names.
function fromFolder(env: Env, cwd: string, from: string): FirstRow {
  const folder = resolve(cwd, from);
  if (!from.trim() || !CONFIGURATION.some((name) => existsSync(join(folder, name))))
    throw new OteaError(
      'not_found',
      `--from "${from}" is no configuration folder of Claude Code: it holds none of ${CONFIGURATION.join(', ')}`,
    );
  return samePlace(folder, usual(env).folder) ? usualHere(env, cwd) : { folder, configDir: folder };
}

// The person's own folder: the one recorded with the first account, whatever this terminal says.
export const firstIn = (machine: DatabaseSync, env: Env): First =>
  firstOf(selectFirstFolder(machine) ?? usual(env));

// The folder a program started with `env` as it is would use: what stands where no account is added.
export const firstHere = (env: Env): First => {
  const set = env.CLAUDE_CONFIG_DIR;
  return firstOf(set ? { folder: set, configDir: set } : usual(env));
};

export const firstFolder = (env: Env): First =>
  withMachine(env, (machine) => firstIn(machine, env));

// The folder this terminal names, unless it is an account's (a program running in one says so).
function saidByTerminal(env: Env, cwd: string): string | undefined {
  const said = env.CLAUDE_CONFIG_DIR;
  if (!said) return undefined;
  const folder = resolve(cwd, said);
  const within = (path: string) => `${resolve(path)}/`.replaceAll('\\', '/').toLowerCase();
  return within(folder).startsWith(within(accountsRoot(env))) ? undefined : folder;
}

// The first folder an addition clones: `--from`, else the recorded one, else `~/.claude`. The first
// addition, with no account left either, guesses nothing: a terminal may name a folder of some other
// program's.
function chooseFirst(
  env: Env,
  cwd: string,
  name: string,
  from: string | undefined,
  saved: FirstRow | undefined,
  accounts: number,
): FirstRow {
  const asked = from === undefined ? undefined : fromFolder(env, cwd, from);
  const recorded = accounts > 0 ? saved : undefined;
  if (asked && recorded && !samePlace(asked.folder, recorded.folder))
    throw new OteaError(
      'forbidden',
      `The accounts of this computer are clones of ${recorded.folder}: it cannot be changed to ${asked.folder} while there are accounts; remove them first`,
    );
  if (asked ?? recorded) return (asked ?? recorded) as FirstRow;
  const set = saidByTerminal(env, cwd);
  const own = usual(env);
  if (set && !samePlace(set, own.folder))
    throw new OteaError(
      'forbidden',
      [
        `This terminal names another configuration folder (CLAUDE_CONFIG_DIR) than the usual one, and accounts are clones of one folder, chosen once. Which is yours?`,
        `  ${own.folder}: otea accounts add ${name} --from "${own.folder}"`,
        `  ${set}: otea accounts add ${name} --from "${set}"`,
      ].join('\n'),
    );
  return usualHere(env, cwd);
}

export const accountFolder = (env: Env, id: string): string => ownFolder(env, 'accounts', id);

export const pathsOf = (env: Env, first: First, id: string): Paths => ({
  first: first.folder,
  account: accountFolder(env, id),
});

// What makes the program use a key, a token or another provider and not the sign-in of its folder
// (code.claude.com/docs/en/authentication, «Authentication precedence»; env-vars for the other
// providers). The refresh token is here too: with it `auth login` signs in without asking.
const OVERRIDING = new Set([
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
  // A gateway is sent the sign-in itself.
  'ANTHROPIC_BASE_URL',
  'ANTHROPIC_CUSTOM_HEADERS',
]);

// Windows reads names without case.
const overrides = (name: string) => OVERRIDING.has(name.toUpperCase());

// The names of those this environment holds. Only names: a value is never said.
export const overriding = (env: Env): string[] =>
  Object.keys(env)
    .filter((name) => overrides(name) && env[name])
    .sort();

const settingsFiles = (folder: string): string[] =>
  ['settings.json', 'settings.local.json'].map((each) => join(folder, each));

// What one settings file gives the program in place of a sign-in. Undefined when it is there and
// cannot be read or parsed: what it sets is not known.
function overridesIn(file: string): string[] | undefined {
  const read = readWhole(file);
  if (read.kind === 'none') return [];
  if (read.kind === 'bad') return undefined;
  if (read.bytes.toString('utf8').trim() === '') return [];
  const settings = objectIn(read.bytes);
  if (!settings) return undefined;
  const set = settings.env;
  const names = set && typeof set === 'object' ? Object.keys(set).filter(overrides) : [];
  return settings.apiKeyHelper ? [...names, 'apiKeyHelper'] : names;
}

// Those the settings every account shares give the program, whichever account it is.
export const sharedOverrides = (first: First): string[] =>
  [...new Set(settingsFiles(first.folder).flatMap((file) => overridesIn(file) ?? []))].sort();

// Why the program may not be started in the added account at `folder`: a settings file it reads
// would have it use another credential than the account's sign-in, or send that sign-in elsewhere,
// and a warning would come after. The shared settings, the account's, the computer's managed ones
// and, with `root`, those of the project it is started in. Names and files, never a value.
export function overrideRefusal(
  env: Env,
  first: First,
  folder: string,
  root?: string,
): string | undefined {
  if (samePlace(folder, first.folder)) return undefined;
  const files = [
    ...settingsFiles(first.folder),
    ...settingsFiles(folder),
    ...(root === undefined ? [] : settingsFiles(join(root, '.claude'))),
    ...managedSettingsFiles(env),
  ];
  const found = [...new Set(files)].flatMap((file) => {
    const names = overridesIn(file);
    if (names === undefined)
      return [`${file} cannot be read or parsed, so what it sets is not known`];
    return names.map((name) => `${name} is set in ${file}`);
  });
  if (found.length === 0) return undefined;
  return `${found.join('; ')}: Claude Code would use that in place of the account's sign-in, or send the sign-in there. Take it out of that file`;
}

// The environment the program is given to use one folder: the clone's, or the person's own. An added
// account is left with nothing that would take the place of its sign-in.
export function programEnv(env: Env, first: First, folder: string): NodeJS.ProcessEnv {
  const own: NodeJS.ProcessEnv = { ...env };
  const isFirst = samePlace(folder, first.folder);
  const configDir = isFirst ? first.configDir : folder;
  for (const name of Object.keys(own))
    if (name.toUpperCase() === 'CLAUDE_CONFIG_DIR' || (!isFirst && overrides(name)))
      delete own[name];
  if (configDir !== undefined) own.CLAUDE_CONFIG_DIR = configDir;
  return own;
}

// ---- The program --------------------------------------------------------------------------------

const PROGRAM_MS = 60_000;
const STATUS_MS = 30_000;

// How the program says it is signed in (code.claude.com/docs/en/cli-reference, `authMethod`). Only
// these words are taken: no other text of its answer is said.
const METHODS = new Set(['claude.ai', 'oauth_token', 'api_key', 'api_key_helper', 'third_party']);

export type Status = {
  signedIn: boolean;
  method?: string;
  plan?: string;
  // The person's: shown only in their own terminal, never kept or logged.
  email?: string;
};

// What the program says of the folder. Only these four fields are read of its answer; undefined when
// it says nothing that can be read, or may not be started there (overrideRefusal).
export function accountStatus(
  launch: Launch,
  env: Env,
  first: First,
  folder: string,
): Promise<Status | undefined> {
  if (overrideRefusal(env, first, folder)) return Promise.resolve(undefined);
  return new Promise((done) => {
    execFile(
      launch.command,
      [...launch.prefix, 'auth', 'status', '--json'],
      {
        env: harnessEnv(programEnv(env, first, folder)),
        windowsHide: true,
        timeout: STATUS_MS,
        // Never this process's folder: a project's own settings would be read.
        cwd: folder,
      },
      // It exits with 1 when nobody is signed in, and says so all the same.
      (_error, out) => {
        const said = objectIn(Buffer.from(String(out)));
        if (typeof said?.loggedIn !== 'boolean') return done(undefined);
        const { subscriptionType: plan, email, authMethod: method } = said;
        done({
          signedIn: said.loggedIn,
          ...(typeof method === 'string' && METHODS.has(method) ? { method } : {}),
          ...(typeof plan === 'string' && plan ? { plan } : {}),
          ...(typeof email === 'string' && email ? { email } : {}),
        });
      },
    ).stdin?.end();
  });
}

// The program's servers: read from its record, written with its own commands.
function depsOf(launch: Launch | undefined, env: Env, first: First): Deps {
  return {
    mcp: {
      list: async (folder) =>
        claudeServers(
          samePlace(folder, first.folder) ? first.record : join(folder, '.claude.json'),
        ),
      run: (folder, args, input) =>
        new Promise((done, failed) => {
          if (!launch) return failed(new Error('the program is not found'));
          const child = spawn(launch.command, [...launch.prefix, ...args], {
            cwd: oteaHome(env),
            env: harnessEnv(programEnv(env, first, folder)),
            windowsHide: true,
            timeout: PROGRAM_MS,
            // Its words may quote a definition, which may hold a token: none are read.
            stdio: ['pipe', 'ignore', 'ignore'],
          });
          child.once('error', failed);
          child.once('exit', (code) =>
            code === 0 ? done() : failed(new Error('the program refused')),
          );
          child.stdin?.on('error', () => {});
          child.stdin?.end(input);
        }),
    },
  };
}

// ---- Programs that run in an account ------------------------------------------------------------

type Running = { pid: number; start: number | null };

const runningDir = (account: string) => join(account, 'running');

async function noted(pid: number): Promise<Running> {
  return { pid, start: (await processStartAsync(pid)) ?? null };
}

// Whether the process noted still runs; not knowing says it does.
async function alive({ pid, start }: Running): Promise<boolean> {
  if (!processAlive(pid)) return false;
  return start === null || identityOf(await processStartAsync(pid), start) !== 'another';
}

export type Claim = {
  // The program was started as this process.
  child(pid: number): Promise<void>;
  release(): void;
};

// Written before anything of a run starts, and before the slow look at when a process began, so a
// removal sees it.
export async function claimAccount(account: string): Promise<Claim> {
  const dir = runningDir(account);
  try {
    // Never the account's own folder: one that was just removed is not made again.
    mkdirSync(dir, { mode: 0o700 });
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    if (code === 'ENOENT') throw new OteaError('not_found', 'The account was removed');
    if (code !== 'EEXIST') throw error;
  }
  const file = join(dir, `${process.pid}-${randomBytes(4).toString('hex')}.json`);
  const write = (all: Running[]) => {
    writeFileSync(`${file}.tmp`, JSON.stringify(all), { mode: 0o600 });
    renameSync(`${file}.tmp`, file);
  };
  // With no start time a process that runs is taken as this one.
  write([{ pid: process.pid, start: null }]);
  const own = await noted(process.pid);
  write([own]);
  return {
    // Were this process killed, the program still holds the account.
    child: async (pid) => {
      write([own, { pid, start: null }]);
      write([own, await noted(pid)]);
    },
    release: () => rmSync(file, { force: true }),
  };
}

// Lets an account go, and never fails: Windows refuses to delete the note while another program has
// it, and until it is gone the account reads as in use. Tried again, less often each time, by a timer
// that keeps no process alive.
export function letGo(claim: Claim, name: string, wait = 250): void {
  try {
    claim.release();
  } catch (error) {
    console.error(`otea: the account "${name}" is still held, trying again:`, error);
    setTimeout(() => letGo(claim, name, Math.min(wait * 2, 60_000)), wait).unref();
  }
}

// The process id of what runs in the account, the program's before the `otea` that started it.
export async function runningIn(account: string): Promise<number | undefined> {
  const dir = runningDir(account);
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
  // A note is in place once renamed: nothing has started on one still being written.
  for (const name of names.filter((each) => each.endsWith('.json'))) {
    const file = join(dir, name);
    let all: Running[];
    try {
      all = JSON.parse(readFileSync(file, 'utf8'));
    } catch {
      // Half written: what wrote it was killed, or is writing it now.
      if (processAlive(Number.parseInt(name, 10))) return Number.parseInt(name, 10);
      rmSync(file, { force: true });
      continue;
    }
    for (const each of all.toReversed()) if (await alive(each)) return each.pid;
    rmSync(file, { force: true });
  }
  return undefined;
}

// ---- Add, list, sync, remove --------------------------------------------------------------------

export const listAccounts = (env: Env): Account[] => withMachine(env, selectAccounts);

export function findAccount(env: Env, name: string): Account {
  const found = listAccounts(env).find((each) => each.name.toLowerCase() === name.toLowerCase());
  if (!found)
    throw new OteaError('not_found', `No account "${name}"; otea accounts list shows them`);
  return found;
}

// macOS keeps the sign-in in the keychain, and whether a second folder gets an entry of its own was
// not tried: no account is added there, from the desk or the terminal.
export function assertCanAdd(platform: NodeJS.Platform = process.platform): void {
  if (platform === 'darwin')
    throw new OteaError(
      'forbidden',
      'Otea does not add accounts on macOS: a second sign-in was not tested on macOS yet',
    );
}

const NAME = /^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/;
// Names Windows keeps for its devices.
const DEVICE = /^(con|prn|aux|nul|com\d|lpt\d)$/i;

export function assertName(name: string): void {
  if (!NAME.test(name) || DEVICE.test(name))
    throw new OteaError(
      'invalid_name',
      `"${name}" cannot name an account: use up to 32 letters, digits, - and _, starting with a letter or a digit`,
    );
  if (name.toLowerCase() === FIRST_NAME)
    throw new OteaError(
      'already_exists',
      `"${FIRST_NAME}" is your own configuration folder, the first account`,
    );
}

function assertFirst(first: First): void {
  let folder = false;
  try {
    folder = statSync(first.folder).isDirectory();
  } catch {
    // Said below.
  }
  if (!folder)
    throw new OteaError(
      'not_found',
      `${first.folder} is not a folder: sign in to Claude Code once, then add accounts`,
    );
}

// Makes the account, or ends one whose addition was cut short.
export async function addAccount(
  env: Env,
  cwd: string,
  from: string | undefined,
  launch: Launch,
  name: string,
): Promise<{ account: Account; synced: Synced; folder: string; first: First }> {
  assertName(name);
  const { account, first } = withMachine(env, (machine) =>
    transaction(machine, () => {
      const accounts = selectAccounts(machine);
      const chosen = chooseFirst(env, cwd, name, from, selectFirstFolder(machine), accounts.length);
      const first = firstOf(chosen);
      assertFirst(first);
      const row: Account = {
        id: `a${randomBytes(6).toString('hex')}`,
        harness: HARNESS_ID,
        name,
        added_at: new Date().toISOString(),
      };
      // Asked before anything is saved: a record that no clone can be made from would hold the
      // computer to it.
      const wrong = wrongPlaces(pathsOf(env, first, row.id));
      if (wrong)
        throw new OteaError('forbidden', `${first.folder} cannot be your first folder: ${wrong}`);
      saveFirstFolder(machine, chosen);
      if (insertAccount(machine, row)) return { account: row, first };
      const taken = accounts.find(
        (each) => each.name.toLowerCase() === name.toLowerCase(),
      ) as Account;
      const stage = cloneStage(pathsOf(env, first, taken.id));
      if (stage === 'unfinished') return { account: taken, first };
      throw new OteaError(
        'already_exists',
        stage === 'removing'
          ? `"${taken.name}" is being removed: run otea accounts remove ${taken.name} to finish`
          : `There is already an account "${taken.name}"`,
      );
    }),
  );
  const paths = pathsOf(env, first, account.id);
  const synced = await createClone(paths, {
    ...depsOf(launch, env, first),
    // Its row is gone when a removal held the lock while this waited for it.
    wanted: () => listAccounts(env).some((each) => each.id === account.id),
  });
  return { account, synced, folder: cloneOf(paths), first };
}

export const syncAccount = (
  env: Env,
  first: First,
  launch: Launch | undefined,
  account: Account,
  // Why nothing of the program may run in the account, asked once the files are brought together.
  check?: () => string | undefined,
): Promise<Synced> =>
  syncClone(pathsOf(env, first, account.id), {
    ...depsOf(launch, env, first),
    ...(check ? { check } : {}),
  });

// Removes the clone, then the account's folder, then its row, all under the one lock, so an addition
// of the same name waits for the whole act: a kill between any two is ended by removing it again.
export async function removeAccount(
  env: Env,
  first: First,
  launch: Launch | undefined,
  account: Account,
) {
  const paths = pathsOf(env, first, account.id);
  return removeClone(paths, {
    ...depsOf(launch, env, first),
    inUse: () => runningIn(paths.account),
    gone: async () => {
      await removeTree(paths.account);
      withMachine(env, (machine) => deleteAccount(machine, account.id));
    },
  });
}
