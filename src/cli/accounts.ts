import { spawn } from 'node:child_process';
import { constants as osConstants } from 'node:os';
import { cloneOf, cloneStage, isGone, type Problem } from '../accounts/clone.ts';
import {
  type Account,
  accountStatus,
  addAccount,
  assertCanAdd,
  claimAccount,
  FIRST_NAME,
  type First,
  findAccount,
  firstFolder,
  letGo,
  listAccounts,
  overrideRefusal,
  overriding,
  pathsOf,
  programEnv,
  removeAccount,
  runningIn,
  type Status,
  sharedOverrides,
  syncAccount,
} from '../app/accounts.ts';
import {
  accountProblem,
  assertNoProjectChose,
  chooseAccount,
  heldAccount,
  wantedAccount,
} from '../app/assistant-account.ts';
import { withMachine } from '../app/machine.ts';
import { openProject } from '../app/project.ts';
import { againWords, waitWords } from '../core/account-words.ts';
import type { Waiting } from '../core/assistant-link.ts';
import { OteaError } from '../core/errors.ts';
import { type Launch, locate } from '../harness/found.ts';
import { type Command, CommandFailure, type Input, UsageError } from './command.ts';
import { personOnly } from './person-only.ts';

// otea accounts: several accounts of Claude Code on this computer (app/accounts.ts), and `otea
// assistant account`, the one a project's assistant runs in (app/assistant-account.ts). The
// person's, never an agent's (person-only.ts); there is no MCP tool for any of it, and the desk has
// a route for the assistant's alone.

const env = () => process.env;
const first = () => firstFolder(env());

const person = (input: Input, what: string, act: string) =>
  personOnly(input, what, act, undefined, false);

const program = (input: Input): Launch | undefined =>
  input.claude ?? locate('claude', { env: env(), platform: process.platform, arch: process.arch });

function needProgram(input: Input): Launch {
  const found = program(input);
  if (!found)
    throw new OteaError('not_found', 'Claude Code is not found on this computer (claude on PATH)');
  return found;
}

const said = (problems: readonly Problem[]) =>
  problems.map(({ item, message }) => `  ${item}: ${message}`).join('\n');

const notCopied =
  'Not copied to it: what an organisation imposes on its account, and claude.ai connectors.';
const keychain =
  'macOS keeps the sign-in in the keychain, and it is not proved yet that a second folder gets an entry of its own: signing in here may replace the sign-in of your first account.';
const onMac = () => (process.platform === 'darwin' ? [keychain] : []);

// What an added account is run without (programEnv), said by name.
function sayWithheld(input: Input): void {
  const names = overriding(env());
  if (names.length > 0)
    input.warn(
      `Not given to Claude Code, so that an added account uses its own sign-in: ${names.join(', ')}`,
    );
}

// The lines that say what the shared settings hold in place of a sign-in.
function sharedLines(own: First): string[] {
  const names = sharedOverrides(own);
  return names.length > 0
    ? [
        `Your settings set ${names.join(', ')}, which Claude Code uses in place of your own account's sign-in, and no added account is started while they do (take it out of settings.json or settings.local.json in ${own.folder}).`,
      ]
    : [];
}

const unforeseen =
  "Otea cannot foresee an Anthropic profile file or managed settings on this computer: either can make Claude Code use something else than the account's sign-in.";

// What an added account says of being signed in by other than its own claude.ai sign-in.
const methodLines = (name: string, status: Status | undefined): string[] =>
  status?.signedIn && status.method && status.method !== 'claude.ai'
    ? [
        `"${name}" is not on a claude.ai sign-in: Claude Code says it signs in by ${status.method}. Unless you signed it in with a Console account, something else takes the place of its sign-in (an Anthropic profile file, managed settings or your settings).`,
      ]
    : [];

// The exit of the program as a shell says it: a signal is 128 and its number.
export const exitOf = (code: number | null, signal: NodeJS.Signals | null): number =>
  code ?? (signal ? 128 + osConstants.signals[signal] : 1);

// Runs the program in an added account: noted first, so a removal is held back; synced whole before
// it starts, else nothing does, and again after it ends.
async function inAccount(
  input: Input,
  launch: Launch,
  folder: string,
  account: Account,
  args: readonly string[],
): Promise<number> {
  const own = first();
  sayWithheld(input);
  const claim = await claimAccount(pathsOf(env(), own, account.id).account);
  try {
    // Judged on what the sync brought together, before it runs anything of the program; with the
    // settings of the folder it is opened in.
    const before = await syncAccount(env(), own, launch, account, () =>
      overrideRefusal(env(), own, folder, input.cwd),
    );
    if (before.refused)
      throw new CommandFailure(
        'validation_failed',
        `Claude Code was not started: ${before.refused}`,
      );
    if (!before.ok)
      throw new CommandFailure(
        'validation_failed',
        `Claude Code was not started: "${account.name}" could not be synced whole:\n${said(before.problems)}`,
      );
    for (const { item, message } of before.problems) input.warn(`${item}: ${message}`);
    const code = await atTerminal(input, launch, folder, args, claim.child);
    const after = await syncAccount(env(), own, launch, account);
    for (const { item, message } of after.problems) input.warn(`${item}: ${message}`);
    return code;
  } finally {
    letGo(claim, account.name);
  }
}

// The program with this terminal's own input and output, as the person runs it. A Ctrl+C is the
// program's: it reaches it from the terminal, and Otea waits for it to end.
function atTerminal(
  input: Input,
  launch: Launch,
  folder: string,
  args: readonly string[],
  started: (pid: number) => Promise<void> = async () => {},
): Promise<number> {
  const child = spawn(launch.command, [...launch.prefix, ...args], {
    cwd: input.cwd,
    env: programEnv(withoutOteaRuntime(env()), first(), folder),
    stdio: 'inherit',
    // At the person's terminal it shares their console; with none, no window of its own flashes.
    windowsHide: !input.terminal,
  });
  const pass = (signal: NodeJS.Signals) => {
    if (signal !== 'SIGINT' && process.platform !== 'win32') child.kill(signal);
  };
  const signals: NodeJS.Signals[] = ['SIGINT', 'SIGTERM', 'SIGHUP'];
  for (const signal of signals) process.on(signal, pass);
  const noted = child.pid === undefined ? Promise.resolve() : started(child.pid);
  return new Promise<number>((done, failed) => {
    child.once('error', failed);
    child.once('exit', (code, signal) => done(exitOf(code, signal)));
  }).finally(async () => {
    for (const signal of signals) process.removeListener(signal, pass);
    await noted;
  });
}

// What the desktop app's own `otea` runs with is not for the person's program.
const withoutOteaRuntime = (from: NodeJS.ProcessEnv): NodeJS.ProcessEnv => {
  const { ELECTRON_RUN_AS_NODE: _, CLAUDECODE: __, ...rest } = from;
  return rest;
};

// The folder of an account that can be used: the person's own, or a clone that is whole.
function ready(name: string): { folder: string; account?: Account } {
  if (name.toLowerCase() === FIRST_NAME) return { folder: first().folder };
  const account = findAccount(env(), name);
  const paths = pathsOf(env(), first(), account.id);
  const stage = cloneStage(paths);
  if (stage !== 'ready')
    throw new CommandFailure(
      'validation_failed',
      stage === 'removing'
        ? `"${account.name}" is being removed: run otea accounts remove ${account.name} to finish`
        : `"${account.name}" was not finished: run otea accounts add ${account.name} again, or remove it`,
    );
  return { folder: cloneOf(paths), account };
}

const signedWords = (status: Status | undefined): string => {
  if (!status) return 'sign-in not known';
  if (!status.signedIn) return 'not signed in';
  return status.plan ? `signed in (${status.plan})` : 'signed in';
};

export const accountsList: Command = {
  name: 'accounts list',
  summary:
    "List the accounts of Claude Code on this computer: your own folder (default) and the ones added, each with whether it is signed in, as the program says it. The person's, never an agent's",
  args: [],
  options: {},
  execute: async (input) => {
    await person(input, 'otea accounts list', 'lists your accounts');
    const own = first();
    const launch = program(input);
    const status = (folder: string) =>
      launch ? accountStatus(launch, env(), own, folder) : Promise.resolve(undefined);
    const rows = await Promise.all([
      (async () => ({
        name: FIRST_NAME,
        folder: own.folder,
        stage: 'ready' as const,
        addedAt: undefined,
        status: await status(own.folder),
      }))(),
      ...listAccounts(env()).map(async (account) => {
        const paths = pathsOf(env(), own, account.id);
        const stage = cloneStage(paths);
        return {
          name: account.name,
          folder: cloneOf(paths),
          stage,
          addedAt: account.added_at,
          status: stage === 'ready' ? await status(cloneOf(paths)) : undefined,
        };
      }),
    ]);
    const width = Math.max(...rows.map(({ name }) => name.length));
    const lines = rows.map(({ name, folder, stage, status: found }) => {
      const state =
        stage === 'ready'
          ? signedWords(found)
          : stage === 'removing'
            ? 'removal not finished'
            : 'not finished';
      // An address is the person's: only in their own terminal, never in what --json or a pipe gets.
      const email = input.terminal && found?.email ? `  ${found.email}` : '';
      const mine = name === FIRST_NAME ? '  (your own folder)' : '';
      return `${name.padEnd(width)}  ${state}${email}  ${folder}${mine}`;
    });
    if (!launch) lines.push('Claude Code is not found on this computer (claude on PATH).');
    if (rows.length > 1) sayWithheld(input);
    const keys = overriding(env());
    if (keys.length > 0)
      lines.push(
        `This terminal sets ${keys.join(', ')}: Claude Code started here as ${FIRST_NAME} uses that in place of its sign-in.`,
      );
    lines.push(...sharedLines(own));
    for (const { name, folder, stage, status: found } of rows) {
      if (name === FIRST_NAME) continue;
      const why = stage === 'ready' ? overrideRefusal(env(), own, folder) : undefined;
      if (why) lines.push(`"${name}" was not asked and will not start: ${why}.`);
      lines.push(...methodLines(name, found));
    }
    return {
      data: rows.map(({ name, folder, stage, addedAt, status: found }) => ({
        name,
        harness: 'claude',
        folder,
        stage,
        ...(addedAt ? { addedAt } : {}),
        ...(found ? { signedIn: found.signedIn } : {}),
        ...(found?.plan ? { plan: found.plan } : {}),
      })),
      text: lines.join('\n'),
    };
  },
};

export const accountsAdd: Command = {
  name: 'accounts add',
  summary:
    "Add an account of Claude Code: a folder of its own that shares your skills, agents, projects, settings and MCP servers, with its own sign-in (otea accounts sign-in <name>). What an organisation imposes on its account and claude.ai connectors are not copied. The person's, never an agent's",
  args: ['name'],
  options: {
    harness: { placeholder: 'claude' },
    from: {
      placeholder: 'folder',
      about:
        'your own configuration folder, chosen with the first account of this computer (~/.claude unless said)',
    },
  },
  execute: async (input) => {
    await person(input, 'otea accounts add', 'adds an account');
    const harness = input.option('harness') ?? 'claude';
    if (harness !== 'claude')
      throw new UsageError(
        'Otea keeps accounts of Claude Code only for now: accounts of Codex and other programs are not supported yet',
      );
    assertCanAdd(input.platform);
    const [name = ''] = input.args;
    const {
      account,
      synced,
      folder,
      first: own,
    } = await addAccount(env(), input.cwd, input.option('from'), needProgram(input), name);
    if (!synced.ok)
      throw new CommandFailure(
        'validation_failed',
        `"${account.name}" is added, a clone of ${own.folder}, but not ready:\n${said(synced.problems)}\nFix that, then run otea accounts add ${account.name} again if it is not finished, or otea accounts run ${account.name}, which syncs it first`,
      );
    const lines = [
      `Added the account "${account.name}", a clone of ${own.folder}. It shares your skills, agents, projects, settings and MCP servers.`,
      ...(synced.problems.length > 0 ? [said(synced.problems)] : []),
      `Sign it in: otea accounts sign-in ${account.name}`,
      notCopied,
      unforeseen,
      ...sharedLines(own),
      ...[overrideRefusal(env(), own, folder) ?? []]
        .flat()
        .map((why) => `It will not start: ${why}.`),
    ];
    return {
      data: { name: account.name, folder, cloneOf: own.folder, notes: synced.problems },
      text: lines.join('\n'),
    };
  },
};

export const accountsSignIn: Command = {
  name: 'accounts sign-in',
  summary:
    "Sign an account in: Claude Code's own sign-in, in this terminal, in that account's folder. Otea never reads what it stores. The person's, never an agent's",
  args: ['name'],
  options: {},
  execute: async (input) => {
    await person(input, 'otea accounts sign-in', 'signs an account in');
    const [name = ''] = input.args;
    const { folder, account } = ready(name);
    const launch = needProgram(input);
    for (const line of onMac()) input.warn(line);
    const login = ['auth', 'login'];
    const code = account
      ? await inAccount(input, launch, folder, account, login)
      : await atTerminal(input, launch, folder, login);
    if (code !== 0) return { data: {}, text: '', exit: code };
    const status = await accountStatus(launch, env(), first(), folder);
    const shown = account?.name ?? FIRST_NAME;
    if (account) for (const line of methodLines(shown, status)) input.warn(line);
    return {
      data: {
        name: shown,
        ...(status ? { signedIn: status.signedIn } : {}),
        ...(status?.plan ? { plan: status.plan } : {}),
      },
      text: `${shown}: ${signedWords(status)}`,
    };
  },
};

export const accountsRemove: Command = {
  name: 'accounts remove',
  summary:
    "Remove an account added here: its folder, with its sign-in. Says what is lost and asks first (--yes in a script). Held back while a program runs in it, or while it holds what your own folder lacks. Your own folder is never removed. The person's, never an agent's",
  args: ['name'],
  options: { yes: { flag: true } },
  execute: async (input) => {
    await person(input, 'otea accounts remove', 'removes an account');
    const [name = ''] = input.args;
    if (name.toLowerCase() === FIRST_NAME)
      throw new OteaError(
        'forbidden',
        `"${FIRST_NAME}" is your own configuration folder: Otea never removes it`,
      );
    const account = findAccount(env(), name);
    const unseen = withMachine(env(), (machine) =>
      assertNoProjectChose(env(), machine, account, { terminal: true }),
    );
    const chose =
      unseen.length > 0
        ? `${unseen.join(', ')} chose it for the assistant, and Otea cannot see the data folder (deleted, or on a drive that is not connected): if it comes back, choose another account there.`
        : undefined;
    const paths = pathsOf(env(), first(), account.id);
    const running = await runningIn(paths.account);
    if (running !== undefined)
      throw new CommandFailure(
        'in_use',
        `A program is running in "${account.name}" (process ${running}): end it, then remove the account. Nothing was removed`,
      );
    if (!input.flag('yes')) {
      const own = first().folder;
      const losing = [
        `Removing "${account.name}" deletes its sign-in (to use that account again, add it and sign in),`,
        'what Claude Code keeps for that account alone (its own record, session files and caches)',
        "and Otea's backups of what its syncs overwrote. Your own folder, and what both share, stay.",
        `Close any Claude Code you opened by hand with ${cloneOf(paths)} first: Otea cannot see it.`,
        ...(chose ? [chose] : []),
        ...(isGone(own)
          ? [
              `Your first folder ${own} is not there: nothing made in this account can be brought over to it.`,
            ]
          : []),
      ].join('\n');
      const answer = await input.ask(`${losing}\nType yes to confirm: `);
      if (answer?.trim().toLowerCase() !== 'yes')
        throw new CommandFailure(
          'forbidden',
          `${losing}\nNothing was removed: run it again with --yes to confirm`,
        );
    }
    const removed = await removeAccount(env(), first(), program(input), account);
    if (!removed.removed)
      throw new CommandFailure(
        'in_use',
        `"${account.name}" was not removed:\n${said(removed.problems)}`,
      );
    return {
      data: { name: account.name, removed: true, notes: removed.problems },
      text: [
        `Removed the account "${account.name}". Your own folder stays as it is.`,
        ...(chose ? [chose] : []),
        ...(removed.problems.length > 0 ? [said(removed.problems)] : []),
      ].join('\n'),
    };
  },
};

export const assistantAccount: Command = {
  name: 'assistant account',
  summary:
    "Say which account of Claude Code this project's assistant runs in when Otea runs it (direct connection), or choose it: an added account's name, or default for your own. It starts a new session in that account once nothing is in progress inside its program (an agent, a helper or a command); --end-agents <n> accepts ending up to that many tasks instead of waiting, and --end-agents all however many there are. The person's, never an agent's",
  args: ['name?'],
  options: { 'end-agents': { placeholder: 'n' } },
  execute: async (input) => {
    await person(input, 'otea assistant account', 'chooses the account of your assistant');
    const [name] = input.args;
    const given = input.option('end-agents');
    const endAgents = given === undefined || given === 'all' ? given : Number(given);
    if (typeof endAgents === 'number' && (!Number.isSafeInteger(endAgents) || endAgents < 1))
      throw new UsageError('--end-agents must be a positive whole number, or all');
    const project = openProject(input.cwd);
    try {
      return withMachine(env(), (machine) => {
        if (name !== undefined) {
          const chosen = chooseAccount(env(), machine, project, name, endAgents);
          return {
            data: { chosen: chosen.name },
            text: `The assistant of this project will run in the account "${chosen.name}". A running Otea changes it, in a new session, once nothing is in progress inside its program.`,
          };
        }
        const wanted = wantedAccount(machine, project);
        const problem = accountProblem(env(), machine, wanted);
        const held = heldAccount(machine, project);
        const waiting: Waiting | undefined =
          held?.agents === undefined
            ? undefined
            : {
                agents: held.agents,
                ...(held.atLeast ? { atLeast: true as const } : {}),
                ...(held.upTo ? { upTo: true as const } : {}),
                for: held.for ?? 'tasks',
                ...(held.accepted ? { accepted: true as const } : {}),
                ...(held.again ? { again: true as const } : {}),
              };
        // With no account added nothing is noted, and there is nothing to say of it.
        const runs = held
          ? `Running now: ${held.name}.`
          : wanted.inPlay
            ? 'No program of it runs now: the next one starts in the chosen account.'
            : undefined;
        const next = waiting
          ? `${waiting.again ? againWords('en') : `It changes to ${wanted.name}, in a new session.`} ${waitWords(waiting, 'en', wanted.name)}`
          : undefined;
        return {
          data: {
            chosen: wanted.name,
            ...(held ? { running: held.name } : {}),
            ...(waiting ? { waiting } : {}),
            ...(problem ? { problem } : {}),
          },
          text: [wanted.name, runs, next, problem].filter(Boolean).join('\n'),
        };
      });
    } finally {
      project.db.close();
    }
  },
};

export const accountsRun: Command = {
  name: 'accounts run',
  summary:
    "Open Claude Code in this terminal with an account; every word after the name goes to it as typed (less one leading --), and its exit code is the command's. The account is synced with your own folder before it starts and after it ends. The person's, never an agent's",
  usage: 'otea accounts run <name> [<args for claude>...]',
  passthrough: true,
  args: ['name'],
  options: {},
  execute: async (input) => {
    await person(input, 'otea accounts run', 'opens Claude Code with one of your accounts');
    const [name = ''] = input.args;
    const args = input.passthrough?.argv ?? [];
    const launch = needProgram(input);
    const { folder, account } = ready(name);
    if (account)
      return { data: {}, text: '', exit: await inAccount(input, launch, folder, account, args) };
    for (const line of sharedLines(first())) input.warn(line);
    return { data: {}, text: '', exit: await atTerminal(input, launch, folder, args) };
  },
};
