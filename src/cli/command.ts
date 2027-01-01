import type { Launcher } from '../app/launcher.ts';
import type { Probe } from '../app/phone.ts';
import type { Harness } from '../app/presence.ts';
import type { TailscaleCli } from '../app/tailscale.ts';
import type { TurnsSystem } from '../app/turns.ts';
import type { AgentChannel } from '../core/authority.ts';
import { OteaError } from '../core/errors.ts';
import type { Actor } from '../core/item.ts';
import type { Launch } from '../harness/found.ts';
import type { FailureCode } from './exit-codes.ts';
import type { ForgeCli } from './forge.ts';
import type { Opener } from './opener.ts';
import type { ProcessLister } from './owner.ts';

export type OptionSpec = {
  required?: boolean;
  choices?: readonly string[];
  multiple?: boolean;
  flag?: boolean;
  // Takes a value, or none when the next word is an option or there is none (`--branch` alone):
  // the command then reads an empty string and picks its default.
  optionalValue?: boolean;
  placeholder?: string;
  // What the value is, in a sentence: an MCP tool describes the option with it (else with its
  // placeholder).
  about?: string;
};

export type Input = {
  cwd: string;
  // The agent acting. Reading it refuses an agent that gave no name, or an invalid one: every
  // command that acts as an agent reads it, so none runs unnamed.
  readonly actor: Actor;
  // Who reads, for a command that only reads (list, show, events, board): the named agent, or the
  // person at the terminal when no name was given. A name given is checked as for actor.
  readonly reader: Actor;
  // The name the agent gave, unchecked, or none: for a command that may run unnamed (otea mcp).
  agent: string | undefined;
  // The command acts as the person because it ran at a terminal with no name given: what it writes
  // is marked as from a terminal, since a terminal does not prove a person typed.
  unnamedTerminal?: boolean;
  // How the agent reached the command, recorded on its writes: the CLI itself or the MCP server.
  channel: AgentChannel;
  // The command being run, by name (`wait`, `profile`...).
  command?: string;
  // What the agent came through, recorded with its presence: the MCP client, or the CLI itself.
  harness?: Harness | undefined;
  // The agent's first call in a new session (an MCP server it has not called before): its profile
  // stands unconfirmed until it declares it again.
  newSession?: boolean;
  // The text goes to a model that parses an item's fields (an MCP tool's text): show and next give
  // them as one JSON object line, not `name: value` lines. Not under otea mcp --json, whose data
  // is the CLI's.
  fieldsAsJson?: boolean;
  signal: AbortSignal;
  openUrl: Opener;
  // How the person-only check (person-only.ts) lists the processes: the system's, unless a test
  // gives it a table of its own. Nothing a caller of otea says reaches it.
  listing?: ProcessLister;
  // The tailscale CLI otea phone tailscale runs, and how otea phone status tries a phone URL.
  tailscale: TailscaleCli;
  probe: Probe;
  // The gh CLI, where otea runs for a person; none in tests and over MCP.
  gh?: string;
  // The forge (GitHub through gh) otea hook install --forge sets rules on.
  forge: ForgeCli;
  // The Otea home the person set apart ($OTEA_HOME), as an absolute path; none for the default.
  home?: string;
  // The otea command on $PATH: how a harness starts it, the file it is, and the install that file
  // belongs to (undefined when that cannot be told); none over MCP, or when otea is not there.
  oteaOnPath?: () => { launcher: Launcher; file: string; root: string | undefined } | undefined;
  // The project the agent is pinned to ($OTEA_PROJECT_ID, written by otea connect): its writes to
  // any other project are refused.
  pin?: string | undefined;
  // Whether what the command prints goes to a terminal a person reads, not to a pipe or a log.
  // serve --no-open prints the sign-in link on both, for the person; an agent never gets one
  // (person-only.ts). Never under --json.
  terminal: boolean;
  warn(message: string): void;
  // Asks the person at the terminal and resolves with their answer, or with nothing when there is
  // nobody to ask (no terminal, or the MCP server).
  ask(question: string): Promise<string | undefined>;
  // Everything piped to the command, or an empty string when nothing is.
  stdin(): Promise<string>;
  // Prints one record right away: a single JSON line under --json, the text otherwise.
  print(data: unknown, text: string): void;
  args: string[];
  flag(name: string): boolean;
  option(name: string): string | undefined;
  options(name: string): string[];
  required(name: string): string;
  // For a command that passes words on (otea run): those after `--`, as given, and the environment
  // to run them in.
  passthrough?: { argv: readonly string[]; env: Readonly<Record<string, string | undefined>> };
  // What the turns ask of the computer: the system's, unless a test gives its own.
  turns?: TurnsSystem;
  // The Claude Code that otea accounts runs: the one installed, unless a test gives its own.
  claude?: Launch;
  // The system, where a test says another than the one it runs on.
  platform?: NodeJS.Platform;
};

export type Output = {
  data: unknown;
  text: string;
  failure?: FailureCode;
  // The exit code of the program the command ran, given back as the command's own, with nothing
  // printed: it printed its output itself.
  exit?: number;
  // The person's words in a sentence Otea added to the answer (their marks, told at the next
  // command): the MCP server leaves them as typed, as it does those the data holds.
  theirs?: readonly string[];
  // What marks the output as taken (a message the assistant read, an item it read the state of): run
  // once the words are written out (the command line: flushed to stdout; MCP: the result handed back),
  // never before, and never when they were not. A failure of it only means the next look gives the
  // same words again.
  after?: () => void | Promise<void>;
};

export type Command = {
  name: string;
  summary: string;
  // What its help prints after the summary, such as a list to pick a value from.
  details?: string;
  // Its line of usage, where the one made from its arguments and options would not say it.
  usage?: string;
  // Every word after `--` is another program's and is not read by Otea (Input.passthrough).
  passthrough?: boolean;
  // A last name ending in `...` (`ids...`) takes that argument and every one after it, at least one;
  // one ending in `?` (`name?`) may be left out.
  args: readonly string[];
  options: Readonly<Record<string, OptionSpec>>;
  // Resolves with nothing when the command printed its output itself, record by record.
  execute(input: Input): Output | undefined | Promise<Output | undefined>;
};

export class UsageError extends Error {
  override readonly name = 'UsageError';
}

export class CommandFailure extends Error {
  readonly failure: FailureCode;

  constructor(failure: FailureCode, message: string) {
    super(message);
    this.name = 'CommandFailure';
    this.failure = failure;
  }
}

// The code a failed command reports: the exit code it maps to, and the one --json prints.
export function failureCode(error: unknown): FailureCode {
  if (error instanceof UsageError) return 'usage';
  if (error instanceof CommandFailure) return error.failure;
  if (error instanceof OteaError) return error.code;
  return 'unexpected';
}

// A refusal as --json and MCP give it: its code, its message (in names) and, when it has them, its
// details, which keep the ids a program sends back.
export function errorData(error: unknown): { error: Record<string, unknown> } {
  const code = failureCode(error);
  const message = error instanceof Error ? error.message : String(error);
  const details = error instanceof OteaError ? error.details : undefined;
  return { error: { code, message, ...(details === undefined ? {} : { details }) } };
}

function optionUsage(name: string, spec: OptionSpec): string {
  if (spec.flag) return `[--${name}]`;
  const value = spec.placeholder ?? spec.choices?.join('|') ?? name;
  if (spec.optionalValue) return `[--${name} [<${value}>]]`;
  const flag = `--${name} <${value}>${spec.multiple ? '...' : ''}`;
  return spec.required ? flag : `[${flag}]`;
}

export function usageOf(command: Command): string {
  if (command.usage !== undefined) return command.usage;
  const args = command.args.map((arg) =>
    arg.endsWith('?') ? `[<${arg.slice(0, -1)}>]` : `<${arg}>`,
  );
  const options = Object.entries(command.options).map(([name, spec]) => optionUsage(name, spec));
  return ['otea', command.name, ...args, ...options].join(' ');
}
