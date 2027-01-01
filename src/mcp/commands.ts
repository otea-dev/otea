// Which commands MCP serves as tools, and the tools' names: no dependencies, so the CLI's help
// reads them without loading the MCP server.
// The commands an agent runs, each served as the tool of the same name. The rest belong to the
// human or to setup and stay in the CLI.
export const AGENT_COMMANDS = [
  'board',
  'board draft',
  'list',
  'show',
  'create',
  'update',
  'attach',
  'detach',
  // How to pick a diagram's form, an example of each, and a look at a file before attaching it.
  'diagram',
  'link',
  'unlink',
  'next',
  'reply',
  'merged',
  'land sync',
  'reopen',
  'tick',
  // What was said or decided before, in the items and the conversation: looked up before asking.
  'search',
  // The assistant's side of the conversation with the person: reading marks what it reads, so it
  // is no read-only tool. The person's side is the desk's alone.
  'conversation',
  'say',
  // Answers the batch of older conversation (before topics) the assistant's wait returns.
  'sort-older',
  // The person's rules: every agent reads them; the assistant adds, proposes and ends comments.
  'rules',
  'rules add',
  'rules propose',
  'rules settle',
  'rules review',
  // What waits for the person, counted by Otea (the assistant reads it), and what an agent tells
  // the assistant to relay (a worker or a refiner).
  'pending',
  'escalate',
  // The assistant or the delivering agent says on an item in review what it recommends (advice).
  'advise',
  // The refiner's side of Notes: read the person's captures, take one, file it as an item
  // (create --from-note) or ask what it lacks (ask B-n). The person's side is the desk's alone.
  'notes',
  'notes take',
  'notes close',
  'ask',
  // The person's answer to a question, given in the chat (P4-R2-2).
  'answer',
  'handoff',
  'drop',
  'approve',
  'send-back',
  'move',
  'claim',
  'profile',
  'whoami',
  'heartbeat',
  'release',
  'relay',
  'events',
  'wait',
] as const;

export const CLI_ONLY_COMMANDS = [
  // It runs a program in the agent's own terminal, for as long as that takes.
  'run',
  'init',
  // The person's first minutes in one command: it starts the desk, which an agent never does.
  'start',
  'brief',
  // How each model performs is the person's reading, not an agent's.
  'stats',
  // So is what the assistant's turns cost; an agent has no use for it.
  'assistant turns',
  'projects list',
  'projects current',
  // The language of what Otea makes for the project is the person's to set.
  'projects lang',
  'projects add',
  'projects relink',
  'projects forget',
  // Freeing disk space is the person's.
  'space',
  'space free-after',
  'space restore',
  // Deleting a project, and bringing it back, are the person's.
  'projects delete',
  'projects restore',
  // A repo's name decides which items a gate checks, so agents never set it.
  'repos list',
  'repos add',
  'repos remove',
  'migrate',
  'connect',
  'board add',
  // What the person pastes into an agent's chat: the person copies it, the agent never needs it.
  'prompt',
  // A cut-out image is a file on the agent's own disk, which only the command line can hand it.
  'crop',
  'collection icon',
  'validate',
  'check',
  // Landing by Otea, run from a shell: the server lands after an approval, and a terminal retries.
  'land',
  // What Otea runs at a handoff is the person's to accept: an agent proposes it from its shell.
  'checks list',
  'checks propose',
  'checks accept',
  'checks decline',
  'checks set',
  'hook install',
  'hook remove',
  // Which install of Otea this is: the person's question about their PATH, not an agent's.
  'version',
  'uninstall',
  'serve',
  'serve start',
  'serve stop',
  'serve status',
  'open',
  'devices list',
  'devices browsers',
  'devices revoke',
  // The person's accounts of the agent programs, and their sign-ins.
  'accounts list',
  'accounts add',
  'accounts sign-in',
  'accounts remove',
  'accounts run',
  'assistant account',
  'phone status',
  'phone lan',
  'phone tailscale',
  'phone relay',
  'mcp',
];

// next is not among them: it keeps what it offers each agent, and claims it with claim.
export const READ_ONLY = new Set([
  'board',
  'diagram',
  'list',
  'show',
  'search',
  'events',
  'wait',
  'pending',
  'rules',
  'whoami',
]);

// The options of a command its tool does not take. A tool call answers once, so it cannot follow
// the event log; --field-file reads a file or stdin for a long value, which a tool call carries as
// it is.
export const OMITTED_OPTIONS: Readonly<Record<string, readonly string[]>> = {
  events: ['follow'],
  // An MCP client names its own harness.
  next: ['harness'],
  create: ['field-file'],
  update: ['field-file'],
  // The default, which every agent would pay to read.
  rules: ['all'],
};

// Options whose mention in a text is not turned into a parameter: the tool has none to name
// (a long value goes in field as it is), so a text that says --field-file stays as the CLI says
// it. The other omitted options only appear in the tool descriptions, which read as parameters.
export const NO_PARAMETER: ReadonlySet<string> = new Set(['field-file']);

// A tool's parameter is named after its option, with underscores (reply-to is reply_to),
// but for the few the tool names as what it takes: ask's repeated --option is `options`, and
// --recommend is `recommended`.
const PARAMETER_NAMES: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  ask: { option: 'options', recommend: 'recommended' },
};

export function parameterName(command: string, option: string): string {
  return PARAMETER_NAMES[command]?.[option] ?? option.replaceAll('-', '_');
}

// A tool is named after its command, with words joined by underscores (send-back is send_back).
export function toolName(command: string): string {
  return command.replace(/[ -]/g, '_');
}
