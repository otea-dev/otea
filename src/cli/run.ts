import { resolve } from 'node:path';
import { type ParseArgsOptionsConfig, parseArgs } from 'node:util';
import { oteaHome } from '../app/home.ts';
import {
  findOnPath,
  installRoot,
  newerDatabaseHint,
  pathInstall,
  runningRoot,
} from '../app/launcher.ts';
import { msysDrive } from '../app/msys-path.ts';
import type { Probe } from '../app/phone.ts';
import { CLI_HARNESS } from '../app/presence.ts';
import { NO_TAILSCALE, type TailscaleCli } from '../app/tailscale.ts';
import type { TurnsSystem } from '../app/turns.ts';
import { type Actor, agentActor, PERSON_READER, readerActor } from '../core/item.ts';
import type { Launch } from '../harness/found.ts';
import { NewerDatabaseError } from '../store/migrations.ts';
import {
  type Command,
  errorData,
  failureCode,
  type Input,
  UsageError,
  usageOf,
} from './command.ts';
import { COMMANDS, findCommand, OTEA_MAIN } from './commands.ts';
import { EXIT_CODES } from './exit-codes.ts';
import { type ForgeCli, NO_FORGE } from './forge.ts';
import { commandHelp, generalHelp, groupHelp, HELP_ALL, HELP_HINT, shortHelp } from './help.ts';
import type { Opener } from './opener.ts';
import type { ProcessLister } from './owner.ts';
import { startUpdateCheck, updateLine } from './update-notice.ts';
import { OTEA_VERSION } from './version.ts';

type Writer = {
  write(chunk: string, done?: (error?: Error | null) => void): unknown;
  isTTY?: boolean;
};

export type Io = {
  cwd: string;
  env: Readonly<Record<string, string | undefined>>;
  stdout: Writer;
  stderr: Writer;
  signal: AbortSignal;
  openUrl: Opener;
  // The process table of the person-only check, only in tests (command.ts Input.listing).
  listing?: ProcessLister;
  // The real tailscale CLI and network probe only where otea runs for a person (main.ts); none
  // elsewhere, so no test ever reaches this computer's network.
  tailscale?: TailscaleCli;
  probe?: Probe;
  // The gh CLI otea merged asks for a PR's state, only where otea runs for a person (main.ts).
  gh?: string;
  // The forge otea hook install --forge sets rules on: gh where otea runs for a person, a fake in
  // tests; none elsewhere, so no test ever reaches GitHub.
  forge?: ForgeCli;
  // The fetch the once-a-day check for a newer @otea/cli asks the npm registry with, only where
  // otea runs for a person (main.ts); none elsewhere, so no test reaches the network.
  fetch?: typeof fetch;
  // Whether stdin is a terminal (a person types here, nothing is piped in).
  stdinIsTTY?: boolean;
  // Present only when a person can answer at the terminal.
  ask?: (question: string) => Promise<string>;
  // Present only when something is piped in.
  stdin?: () => Promise<string>;
  // The computer as otea run reads it, only in tests (command.ts Input.turns).
  turns?: TurnsSystem;
  // A Claude Code of a test's own (command.ts Input.claude).
  claude?: Launch;
  // A system of a test's own (command.ts Input.platform).
  platform?: NodeJS.Platform;
};

type Values = Record<string, string | boolean | (string | boolean)[] | undefined>;

const GLOBAL_OPTIONS: ParseArgsOptionsConfig = {
  json: { type: 'boolean' },
  as: { type: 'string' },
  help: { type: 'boolean', short: 'h' },
  version: { type: 'boolean', short: 'v' },
};

// An option is parsed once for every command, by its name: one that any command takes more than once
// (--file of say) is read as a list, and a command that takes it once reads the last (option).
const PARSE_OPTIONS: ParseArgsOptionsConfig = Object.assign(
  {},
  GLOBAL_OPTIONS,
  ...COMMANDS.flatMap((command) =>
    Object.entries(command.options).map(([name, spec]) => ({
      [name]: spec.flag
        ? { type: 'boolean' }
        : {
            type: 'string',
            multiple: COMMANDS.some((other) => other.options[name]?.multiple === true),
          },
    })),
  ),
);

const OPTIONAL_VALUES = new Set(
  COMMANDS.flatMap((command) =>
    Object.entries(command.options).flatMap(([name, spec]) =>
      spec.optionalValue ? [`--${name}`] : [],
    ),
  ),
);

// An option whose value is optional, given without one, reads as an empty value.
function withOptionalValues(argv: string[]): string[] {
  return argv.map((token, index) => {
    const next = argv[index + 1];
    const bare = next === undefined || next.startsWith('-');
    return OPTIONAL_VALUES.has(token) && bare ? `${token}=` : token;
  });
}

// A word of the person's or an agent's own that starts with a dash and says more than one thing
// (`--since 5 --as root`, `-- --json`) is text, never an option: the parser would refuse it as an
// unknown option, or as a value «ambiguous» after --title. It is hidden behind a placeholder while
// the line is parsed, then given back whole. An option is `--name`, `--name=value` or `-n` alone
// (truth audit pilot 2026-11-30).
const OPTION_FORM = /^--?[A-Za-z][\w-]*(=[\s\S]*)?$/u;
const SHIELD = 'otea-text-';

function shielded(argv: string[]): { args: string[]; give: (value: string) => string } {
  const hidden: string[] = [];
  const args = argv.map((token, at) => {
    const text =
      at > 0 &&
      token.startsWith('-') &&
      token !== '--' &&
      /\s/u.test(token) &&
      !OPTION_FORM.test(token);
    if (!text) return token;
    hidden.push(token);
    return `${SHIELD}${hidden.length - 1}`;
  });
  const give = (value: string) =>
    value.includes(SHIELD)
      ? value.replace(/otea-text-(\d+)/gu, (_, n) => hidden[Number(n)] ?? '')
      : value;
  return { args, give };
}

function parse(argv: string[]): { values: Values; positionals: string[] } {
  try {
    const { args: kept, give } = shielded(argv);
    const args = withOptionalValues(kept);
    const parsed = parseArgs({
      args,
      options: PARSE_OPTIONS,
      allowPositionals: true,
      strict: true,
    });
    const back = (value: unknown): unknown =>
      typeof value === 'string' ? give(value) : Array.isArray(value) ? value.map(back) : value;
    return {
      values: Object.fromEntries(
        Object.entries(parsed.values).map(([name, value]) => [name, back(value)]),
      ) as Values,
      positionals: parsed.positionals.map(give),
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    // Agents reach for --field <name> --value <value>: say how a field is given instead.
    if (/^Unknown option '--value'/.test(message)) {
      throw new UsageError(
        'There is no --value: give a field as --field "<name>=<value>", or a long one from a file with --field-file "<name>=<file>"',
      );
    }
    throw new UsageError(message);
  }
}

// The name the agent gave: --as, or OTEA_AGENT. There is no default: an unnamed agent is refused.
function agentName(values: Values, env: Io['env']): string | undefined {
  const given = typeof values.as === 'string' ? values.as : '';
  return given || env.OTEA_AGENT || undefined;
}

// The commands that run with no agent name at a terminal, as the person: making an item only. A
// terminal does not prove a person types (an agent can have a pty), so nothing that decides for
// the person (answering, approving) is here, and the create is marked as from a terminal.
const PERSON_COMMANDS: ReadonlySet<string> = new Set(['create']);

const NAME_YOURSELF = 'pass --as <name> or set OTEA_AGENT=<name>';

function validate(command: Command, values: Values, args: string[]): void {
  for (const name of Object.keys(values)) {
    if (!(name in GLOBAL_OPTIONS) && !(name in command.options)) {
      throw new UsageError(`Unknown option --${name} for "otea ${command.name}"`);
    }
  }
  for (const [name, spec] of Object.entries(command.options)) {
    const value = values[name];
    if (typeof value === 'string' && spec.choices && !spec.choices.includes(value)) {
      throw new UsageError(`--${name} must be one of ${spec.choices.join(', ')}`);
    }
  }
  const rest = command.args.at(-1)?.endsWith('...') ?? false;
  // A name ending in `?` (`name?`), only the last ones, is an argument that may be left out.
  const fewest = command.args.length - command.args.filter((arg) => arg.endsWith('?')).length;
  const fits = rest
    ? args.length >= command.args.length
    : args.length >= fewest && args.length <= command.args.length;
  if (!fits) {
    throw new UsageError(`"otea ${command.name}" expects ${command.args.length} argument(s)`);
  }
}

// What a command reads as a path, which Git Bash's conversion leaves a real path of.
const PATH_OPTIONS = new Set(['file', 'log', 'join', 'field-file']);
const PATH_ARGS = new Set(['path', 'path?', 'file', 'file?', 'old', 'new']);

// Git Bash (MSYSTEM set) hands a Windows program an argument that starts with / as a path under
// its own folder: "/deploy fails" arrives as "C:/Program Files/Git/deploy fails", and so does the
// value of "key=/value". Text given to Otea (a title, a field, a note) gets its slash back.
export function undoGitBashPath(env: Io['env']): (value: string) => string {
  if (!env.MSYSTEM || !env.EXEPATH) return (value) => value;
  const root = env.EXEPATH.replaceAll('\\', '/').replace(/\/((mingw(32|64)|usr)\/)?bin\/?$/i, '');
  const prefix = `${root}/`;
  return (value) => {
    if (value.startsWith(prefix)) return `/${value.slice(prefix.length)}`;
    const equals = value.indexOf('=');
    if (equals > 0 && value.startsWith(prefix, equals + 1)) {
      return `${value.slice(0, equals + 1)}/${value.slice(equals + 1 + prefix.length)}`;
    }
    return value;
  };
}

function inputFor(command: Command, values: Values, args: string[], io: Io, json: boolean): Input {
  const text = undoGitBashPath(io.env);
  const option = (name: string) => {
    const given = values[name];
    const value = Array.isArray(given) ? given.at(-1) : given;
    if (typeof value !== 'string') return undefined;
    return PATH_OPTIONS.has(name) ? value : text(value);
  };
  const options = (name: string) => {
    const value = values[name];
    if (!Array.isArray(value)) return [];
    return value.map((each) => (PATH_OPTIONS.has(name) ? String(each) : text(String(each))));
  };
  const given = args.map((arg, index) => {
    const name = command.args[Math.min(index, command.args.length - 1)] ?? '';
    return PATH_ARGS.has(name) ? arg : text(arg);
  });
  const agent = agentName(values, io.env);
  // The person at a terminal (stdin and stdout both a terminal, no name given) acts as themselves
  // in the commands that are theirs to run; an agent never has a terminal, so it must name itself.
  const asPerson =
    agent === undefined &&
    PERSON_COMMANDS.has(command.name) &&
    io.stdinIsTTY === true &&
    io.stdout.isTTY === true;
  return {
    cwd: io.cwd,
    get actor(): Actor {
      return asPerson ? PERSON_READER : agentActor(agent, NAME_YOURSELF);
    },
    get reader(): Actor {
      return readerActor(agent);
    },
    agent,
    unnamedTerminal: asPerson,
    channel: 'cli',
    command: command.name,
    harness: CLI_HARNESS,
    signal: io.signal,
    openUrl: io.openUrl,
    ...(io.listing ? { listing: io.listing } : {}),
    ...(io.turns ? { turns: io.turns } : {}),
    ...(io.claude ? { claude: io.claude } : {}),
    ...(io.platform ? { platform: io.platform } : {}),
    tailscale: io.tailscale ?? NO_TAILSCALE,
    probe: io.probe ?? (async () => false),
    ...(io.gh === undefined ? {} : { gh: io.gh }),
    forge: io.forge ?? NO_FORGE,
    ...(io.env.OTEA_HOME
      ? { home: resolve(io.cwd, msysDrive(io.env.OTEA_HOME) ?? io.env.OTEA_HOME) }
      : {}),
    oteaOnPath: () => {
      const found = findOnPath(io.env);
      return found && { ...found, root: installRoot(found.file) };
    },
    ...(io.env.OTEA_PROJECT_ID ? { pin: io.env.OTEA_PROJECT_ID } : {}),
    terminal: io.stdout.isTTY === true,
    warn: (message) =>
      io.stderr.write(`otea: ${message}
`),
    ask: async (question) => io.ask?.(question),
    stdin: async () => (io.stdin ? io.stdin() : ''),
    print: (data, text) => io.stdout.write(`${json ? JSON.stringify(data) : text}\n`),
    args: given,
    flag: (name) => values[name] === true,
    option,
    options,
    required: (name) => {
      const value = option(name);
      if (value === undefined) throw new UsageError(`Missing --${name} for "otea ${command.name}"`);
      return value;
    },
  };
}

// What some commands people look for are, in the commands there are.
const INSTEAD: Readonly<Record<string, string>> = {
  'repos rename': 'to rename a repo, otea repos add <path> --name <name>',
};

// A group's name alone (otea projects) or with a word it does not take names the group's
// commands, so the group reads as there; anything else is plainly unknown.
function unknownCommand(positionals: readonly string[]): string {
  const [group = '', word] = positionals;
  const subcommands = COMMANDS.flatMap(({ name }) => {
    const [first, ...rest] = name.split(' ');
    return first === group && rest.length > 0 ? [rest.join(' ')] : [];
  });
  if (subcommands.length === 0) return `Unknown command "${group}"`;
  const list = subcommands.join(', ');
  if (word === undefined)
    return `"${group}" needs a command: ${list} (otea ${group} <command> --help)`;
  const instead = INSTEAD[`${group} ${word}`];
  return `Unknown command "${group} ${word}": otea ${group} takes ${list}${instead ? `; ${instead}` : ''}`;
}

// The words Otea reads and those it passes on: for a command that runs another program, everything
// after `--` is that program's, `--json`, `--help` and all. With no `--` before it (PowerShell takes
// the first one out of what it gives a .ps1, which is how npm installs otea there) the program is
// the first word after the command that is no option of Otea's, nor its value: nothing from there
// on is read. A command with arguments of its own (`otea accounts run <name>`) names the program
// itself: everything after the last of them goes to it as typed, less one leading `--`.
function split(argv: string[]): { own: string[]; rest?: string[] } {
  let command: Command | undefined;
  const words: string[] = [];
  // The command's own arguments still to come (`otea accounts run <name>`), before the program's.
  let owed = 0;
  for (let at = 0; at < argv.length; at++) {
    const token = argv[at] as string;
    if (token === '--') {
      return command ? { own: argv.slice(0, at), rest: argv.slice(at + 1) } : { own: argv };
    }
    if (token.startsWith('-')) {
      // Its value is the next word.
      if (PARSE_OPTIONS[token.slice(2)]?.type === 'string') at++;
      continue;
    }
    if (command) {
      if (owed > 0) {
        if (--owed > 0) continue;
        const rest = argv.slice(at + 1);
        return { own: argv.slice(0, at + 1), rest: rest[0] === '--' ? rest.slice(1) : rest };
      }
      return { own: argv.slice(0, at), rest: argv.slice(at) };
    }
    words.push(token);
    command = findCommand(words);
    if (command) {
      if (!command.passthrough) break;
      owed = command.args.length;
    } else if (!COMMANDS.some(({ name }) => name.startsWith(`${words.join(' ')} `))) break;
  }
  return { own: argv };
}

async function dispatch(
  { own, rest }: { own: string[]; rest?: string[] },
  io: Io,
  json: boolean,
): Promise<number> {
  const { values, positionals } = parse(own);
  if (positionals[0] === 'help' || (values.help && positionals.length === 0)) {
    const [, ...words] = positionals;
    if (words.length === 0) io.stdout.write(`${shortHelp()}\n`);
    else if (words.length === 1 && words[0] === HELP_ALL) io.stdout.write(`${generalHelp()}\n`);
    else {
      const command = findCommand(words);
      const group = !command && words.length === 1 ? groupHelp(words[0] ?? '') : undefined;
      if (!command && !group) throw new UsageError(unknownCommand(words));
      io.stdout.write(`${command ? commandHelp(command) : group}\n`);
    }
    return EXIT_CODES.ok;
  }
  if (values.version && positionals.length === 0) {
    io.stdout.write(`${OTEA_VERSION}\n`);
    return EXIT_CODES.ok;
  }
  if (positionals.length === 0) throw new UsageError('Missing command');
  const command = findCommand(positionals);
  const group =
    values.help && !command && positionals.length === 1
      ? groupHelp(positionals[0] ?? '')
      : undefined;
  if (group) {
    io.stdout.write(`${group}\n`);
    return EXIT_CODES.ok;
  }
  if (!command) throw new UsageError(unknownCommand(positionals));
  if (values.help) {
    io.stdout.write(`${commandHelp(command)}\n`);
    return EXIT_CODES.ok;
  }
  const args = positionals.slice(command.name.split(' ').length);
  validate(command, values, args);
  const input = inputFor(command, values, args, io, json);
  if (command.passthrough) input.passthrough = { argv: rest ?? [], env: io.env };
  const output = await command.execute(input);
  if (output === undefined) return EXIT_CODES.ok;
  if (output.exit !== undefined) return output.exit;
  const words = json
    ? `${JSON.stringify(output.data)}\n`
    : output.text !== ''
      ? `${output.text}\n`
      : '';
  if (output.after === undefined) {
    if (words !== '') io.stdout.write(words);
    return EXIT_CODES[output.failure ?? 'ok'];
  }
  // What marks the words as taken is done only once they are out; a reader that went away leaves
  // it undone, and the next look gives the same words again.
  if (words === '' || (await written(io.stdout, words))) {
    try {
      await output.after();
    } catch {
      // Not marked: the words come again, never lost.
    }
  }
  return EXIT_CODES[output.failure ?? 'ok'];
}

// Writes `text` and resolves true once the stream has taken it (flushed to the system), false when it
// could not be written (a reader that closed). A writer that gives no word back (a test's) is taken
// as written at once.
function written(out: Writer, text: string): Promise<boolean> {
  return new Promise((resolve) => {
    const result = out.write(text, (error?: Error | null) => resolve(!error));
    if (typeof result !== 'boolean') resolve(true);
  });
}

function usageHint(argv: string[]): string {
  const command = findCommand(argv.filter((token) => !token.startsWith('-')));
  return command ? `Usage: ${usageOf(command)}` : HELP_HINT;
}

function report(error: unknown, argv: string[], io: Io, json: boolean): number {
  const code = failureCode(error);
  let message = error instanceof Error ? error.message : String(error);
  // A database a newer Otea made: this install says which it is and where the PATH leads, since the
  // newer one is often another install (the desktop app, npm in another folder) the PATH skips.
  if (error instanceof NewerDatabaseError) {
    const running = runningRoot(OTEA_MAIN);
    message = `${message}\n${newerDatabaseHint(OTEA_VERSION, running, pathInstall(io.env, running))}`;
  }
  if (json) {
    const data = errorData(error);
    io.stderr.write(`${JSON.stringify({ error: { ...data.error, message } })}\n`);
  } else {
    const hint = EXIT_CODES[code] === EXIT_CODES.usage ? `\n${usageHint(argv)}` : '';
    io.stderr.write(`otea: ${message}${hint}\n`);
  }
  return EXIT_CODES[code];
}

export async function run(argv: string[], io: Io): Promise<number> {
  const given = split(argv);
  const { own } = given;
  const json = own.includes('--json');
  // Asked while the command runs; the notice is told after its own output, on stderr. Never around
  // another program's output (otea run).
  const notice =
    io.fetch && given.rest === undefined
      ? startUpdateCheck({
          home: oteaHome(io.env),
          env: io.env,
          version: OTEA_VERSION,
          fetch: io.fetch,
          command: findCommand(own.filter((token) => !token.startsWith('-')))?.name,
          json,
          terminal: io.stdout.isTTY === true,
          agent: own.some((token) => token === '--as' || token.startsWith('--as=')),
        })
      : undefined;
  let code: number;
  try {
    code = await dispatch(given, io, json);
  } catch (error) {
    code = report(error, own, io, json);
  }
  const line = notice && (await updateLine(notice));
  if (line) io.stderr.write(`otea: ${line}\n`);
  return code;
}
