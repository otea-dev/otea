// How the project's assistant is connected, the contract between the server that holds it, the desk
// and the phone (docs/specs/2026-12-23-assistant-connection.md).
//
//   direct  Otea starts the agent the person has installed, hands it each message and shows its words
//   manual  the person opens the agent in a terminal and pastes the assistant's text; it waits with
//           `otea wait --assistant` and answers with `otea say`

export const LINK_MODES = ['direct', 'manual'] as const;
export type LinkMode = (typeof LINK_MODES)[number];

export const isLinkMode = (value: unknown): value is LinkMode =>
  (LINK_MODES as readonly unknown[]).includes(value);

// The agents Otea knows how to start. `custom` is any other that speaks the Agent Client Protocol,
// with the command the person gives.
export const HARNESSES = ['claude', 'codex', 'agy', 'opencode', 'custom'] as const;
export type HarnessId = (typeof HARNESSES)[number];

export const isHarnessId = (value: unknown): value is HarnessId =>
  (HARNESSES as readonly unknown[]).includes(value);

// What it may do without asking, in the person's words; each connector says it in its own.
//   ask    asks before every command and edit
//   edits  edits files in the project without asking; asks before commands
//   auto   its own automatic mode: asks only for what it judges to be a risk
//   full   asks nothing. Set only on the computer's signed-in desk
export const PERMISSIONS = ['ask', 'edits', 'auto', 'full'] as const;
export type Permission = (typeof PERMISSIONS)[number];

export const isPermission = (value: unknown): value is Permission =>
  (PERMISSIONS as readonly unknown[]).includes(value);

export type LinkModel = {
  id: string;
  // The exact model the id stands for, where the harness offers it under another name.
  exact?: string;
  name: string;
  about?: string;
  // The efforts this model takes, from less to more; none when it has none to choose.
  efforts: string[];
};

// What one turn of the assistant cost, as its harness said it: numbers only, and none where it did
// not say (never 0 for that).
export type TurnUsage = {
  // Tokens in the context of the turn's first request to the model: in the first turn of a new
  // session, what the session begins with.
  first?: number;
  // Tokens in the context of the turn's last request to the model, never the sum of the turn.
  context?: number;
  // Tokens it wrote over the turn.
  output?: number;
  // Requests to the model.
  calls?: number;
  // Whether it summarised the conversation since the turn before; absent from one that cannot say.
  compacted?: boolean;
};

// One window of the person's plan, as the harness says it. Absent for a harness that says none.
export type PlanWindow = {
  // Its length, so the page words it («5 h», «Semana») and works out an even pace.
  minutes: number;
  percent: number;
  resetsAt: string | null;
};

// Something the agent may not do without a yes. It waits until somebody answers or stops the turn.
export type LinkAsk = {
  id: string;
  // The command, or what it wants to do in few words, as the harness says it: data, shown as such.
  what: string;
  // Why, when the harness gives it.
  why?: string;
  since: string;
};

//   resting   no program runs: it starts by itself with the next message
//   starting  it was started and has not said it is ready
//   ready     it waits for a message
//   working   it is on a turn
//   failed    it could not be started or spoken to; `failure` says why. What waits is kept
export type LinkState = 'resting' | 'starting' | 'ready' | 'working' | 'failed';

//   not-found   the program is not on this computer (any more)
//   signed-out  it runs, and says nobody is signed in to it
//   protocol    it answers in a way Otea does not know: another version, most likely
//   silent      it took a message and gave no sign
//   ended       it closed by itself, twice in a short while
//   refused     the service said no (a limit, a plan): its own words are in `said`
//   permission  it has none as strict as the one it is to run with, and would not ask
// `account`: the account the assistant is to run in cannot be used; `said` says why.
export type LinkFailureKind =
  | 'not-found'
  | 'signed-out'
  | 'protocol'
  | 'silent'
  | 'ended'
  | 'refused'
  | 'permission'
  | 'account';
export type LinkFailure = { kind: LinkFailureKind; at: string; said?: string };

// GET /api/assistant carries it as `link`. In `manual`, only `mode` (and `harness`, the one chosen
// before, if any).
export type AssistantLink = {
  mode: LinkMode;
  // Whether the person ever chose. While they did not, the page offers the direct way first.
  chosen: boolean;
  harness?: HarnessId;
  // Its name as people know it: «Claude Code».
  harnessName?: string;
  version?: string;
  state?: LinkState;
  failure?: LinkFailure;
  models?: LinkModel[];
  model?: string;
  effort?: string;
  permission?: Permission;
  // The permission chosen holds from the next message: this harness cannot change the turn that runs.
  // Gone when the turn ends.
  later?: true;
  // The ones this harness has.
  permissions?: Permission[];
  plan?: { name?: string; windows: PlanWindow[] };
  asks?: LinkAsk[];
  // The agents running inside the held program: they close with it, so the page asks before a switch.
  workers?: number;
  // With accounts of Claude Code on this computer: the one the assistant runs in (or is to start
  // in); `next` while a change waits for the `agents` at work inside its program, `atLeast` when
  // they cannot be counted, `upTo` when there may be fewer.
  // `running`: a program of it runs in `name` now; without it the account is only the one chosen.
  account?: { name: string; next?: string; running?: true } & Partial<Waiting>;
  // Another Otea on this computer holds the assistant: this one changes nothing of the connection.
  elsewhere?: true;
  // Whether Otea begins a new session after an idle hour (`direct` only; the person's switch).
  renew?: boolean;
  // Otea has begun a new session by itself in this project at least once.
  renewed?: true;
};

// The agents at work inside the program, which a change of account waits for: `atLeast` when they
// cannot all be counted, `upTo` when there may be fewer. With neither, the number is exact.
export type AtWork = { agents: number; atLeast?: true; upTo?: true };

// What a change of account waits for: the turn it is on, a request that waits for the person, what
// is in progress inside the program, or a sign-in to the chosen account. `accepted`: the person said
// they accept to end what is in progress, and that covers it.
export type Waiting = AtWork & {
  for: 'turn' | 'request' | 'tasks' | 'sign-in';
  accepted?: true;
  // Only your own folder differs: it starts again in the folder the accounts share.
  again?: true;
};

// One account of Claude Code as the signed-in desk shows it. `default` is the person's own folder.
export type AccountInfo = {
  name: string;
  stage: 'ready' | 'unfinished' | 'removing';
  // What the program itself says; absent when it said nothing that can be read.
  signedIn?: boolean;
  plan?: string;
  // The person's own: shown on the signed-in desk, never stored or logged.
  email?: string;
  // Why it will not be started: a file and a name, never a value.
  refused?: string;
  // The plan's windows as last read while the program ran in it, and when.
  usage?: { at: string; windows: PlanWindow[] };
};

// GET /api/assistant/account, the signed-in desk alone.
export type AssistantAccounts = {
  // The account chosen for this project, and why it cannot be used when it cannot.
  chosen: string;
  problem?: string;
  accounts: AccountInfo[];
  // The one the held program runs in.
  running?: string;
  // While a program is held: what ending it would lose.
  atWork?: AtWork;
  // While a change of account waits: for what.
  waiting?: Waiting;
  // Claude Code is found on this computer.
  available: boolean;
  // macOS, where no account is added: it was not tested that a second folder keeps its own sign-in.
  macos?: true;
};

// GET /api/assistant carries it as `agents`: whether the assistant may start agents (`ask`: it asks the
// person first) and the most at work at once (1 to 9; null: as many as it judges). `full`: that many
// are at work now, by the judgement that holds the assistant's wake (app/wake-hearing.ts).
export type AgentsLimit = { mode: 'yes' | 'ask' | 'no'; max: number | null; full?: true };

// GET /api/assistant/harnesses (the signed-in desk): what is on this computer.
export type HarnessFound = {
  id: HarnessId;
  name: string;
  installed: boolean;
  version?: string;
  // The last contract check of this very version here; absent when it was never run.
  check?: HarnessCheck;
  // Where to get it, for one that is not installed.
  site?: string;
  // Not tried by Otea with a real account yet: the page says so.
  untried?: boolean;
  // The version Otea's whole contract was last checked with, as it shipped (src/harness/known.ts).
  checkedWith?: string;
  // Files of this project that it reads and that can make it run programs as it opens.
  brings?: string[];
  // It has no permission modes to choose: what it asks before doing is what its own settings say.
  ownPermissions?: boolean;
  // Its sandbox lets it write in the whole Otea home, short of full access too.
  writesHome?: boolean;
};

// What Otea uses of a harness, each tried on its own (src/harness/contract.ts). `missing`: this
// harness does not have it and Otea goes on without it; `broken`: it should and did not work.
export const CONTRACT_STEPS = [
  'start',
  'models',
  'talk',
  'memory',
  'pieces',
  'tool',
  'ask-yes',
  'ask-no',
  'stop',
  'after-stop',
  'resume',
  'model',
  'effort',
  'auto',
  'picture',
  'plan',
] as const;
export type ContractStep = (typeof CONTRACT_STEPS)[number];
export type StepResult = { step: ContractStep; result: 'ok' | 'missing' | 'broken'; said?: string };
export type HarnessCheck = {
  version: string;
  at: string;
  // `quick`: only what costs nothing (start, models, plan, what can be set).
  kind: 'quick' | 'full';
  steps: StepResult[];
};

// GET /api/assistant/live, server-sent events named `live`: what is never stored. The first one is
// always `now`, so a page that arrives in the middle of a turn shows what was written so far.
export type LiveTurn = {
  id: string;
  // The person's messages it answers; none when the assistant speaks on its own.
  answers: number[];
  since: string;
  // What it wrote so far, without the lines that are for Otea.
  text: string;
  // What it said it was about to do, just before a command: no part of `text`, shown where the
  // command would be until words come.
  line?: string;
  // What it is doing now with a tool, in the harness's words; absent when it is writing or thinking.
  doing?: string;
};
export type LiveEvent =
  | { type: 'now'; turn: LiveTurn | null }
  | { type: 'begun'; turn: LiveTurn }
  | { type: 'text'; turn: string; text: string }
  // The words as they are now: a `line` said before a command left them, or came back to them.
  | { type: 'aside'; turn: string; text: string; line?: string }
  | { type: 'doing'; turn: string; doing: string | null }
  // `message`: the one recorded with its words; null when it said nothing.
  | { type: 'done'; turn: string; message: number | null; stopped?: boolean };

// Routes (all under the project's /api):
//   GET  /assistant/harnesses    -> { harnesses: HarnessFound[] }        the signed-in desk
//   POST /assistant/link         { mode, harness?, command? } -> { link }  the signed-in desk
//   POST /assistant/link/set     { model?, effort?, permission?, renew? } -> { link }  `full`: the signed-in desk
//   POST /assistant/link/check   { harness, kind, command? } -> { check }  the signed-in desk. It starts
//                                the agent apart and changes nothing of the one connected
//   GET  /assistant/account      -> AssistantAccounts                     the signed-in desk
//   POST /assistant/account      { account, endAgents? }                  the signed-in desk
//   POST /assistant/accounts     { name } -> AssistantAccounts            the signed-in desk. Adds one
//   POST /assistant/accounts/remove { name } -> AssistantAccounts         the signed-in desk
//   POST /assistant/link/retry   {} -> { link }                          whoever may write
//   POST /assistant/stop         {} -> { stopped: boolean }              whoever may write
//   POST /assistant/asks/:id     { yes: boolean } -> { link }            whoever may write
//   POST /project/assistant-agents { mode?, max? } -> { assistantAgents, max }  the signed-in desk
