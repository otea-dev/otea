import type { Carried } from '../../src/app/carried.ts';
import type { NoChecks } from '../../src/app/checks-notes.ts';
import type { ChecksView } from '../../src/app/checks-run.ts';
import type { LandingView } from '../../src/app/landing.ts';
import type { ResponsiveView } from '../../src/app/responsive.ts';
import type { AgentStatus } from '../../src/core/agent-status.ts';
import type { FromBandeja } from '../../src/core/bandeja.ts';
import type { Advice } from '../../src/core/board/advice.ts';
import type { BounceCause } from '../../src/core/board/bounce-cause.ts';
import type { MergeRound } from '../../src/core/board/merge-round.ts';
import type { RequestChanged } from '../../src/core/board/request-changed.ts';
import type { FromMessage } from '../../src/core/conversation.ts';
import type { FirewallView } from '../../src/core/firewall.ts';
import type { PictureMarks } from '../../src/core/marks.ts';
import type { Layout } from '../../src/core/modules.ts';
import type { NotifyPrefs } from '../../src/core/notify/planner.ts';
import type { PendingEntry } from '../../src/core/pending.ts';
import type { FieldRequirement, Labels } from '../../src/core/preset.ts';
import type { ProgressNote } from '../../src/core/progress.ts';
import type { ChildrenSummary, RelationRef, RelationView } from '../../src/core/relations.ts';
import type { Unread } from '../../src/server/hub.ts';
import type { AskedEntry, ProjectStarting } from '../../src/server/projects.ts';
import type { FeedEvent } from './activity.ts';
import type { AgentProfile } from './presence.ts';

// Relation kinds and how they read from either item, from the core. Type-only.
export type {
  ChildrenSummary,
  RelationKind,
  RelationRef,
  RelationView,
} from '../../src/core/relations.ts';

export type Turn = 'human' | 'agent' | 'none';

export type Actor = { kind: 'human' | 'agent' | 'otea'; name: string };

export type Lease = { holder: string; expiresAt: string };

// How a closed state closes an item: its work was done, or thrown away.
export type Closing = 'done' | 'discarded';

export type Item = {
  id: string;
  // On a published board: the round of the step it is on, as the engine counts it.
  round?: number;
  // While it waits for the person: which hand-in this is, for their moves to carry.
  handIn?: string;
  // On a list, when the round it is on has notes from the person: how many, how many wait for an
  // answer, and the agent's latest answer (the turn stays where it was).
  notes?: { count: number; unanswered: number; replied?: { note: number; by: string; at: string } };
  // On a board, while an agent's question waits for your answer (otea ask): the question; the turn
  // is yours until you answer it.
  asks?: {
    question: number;
    by: string;
    // The agent that holds the item, when the project's assistant asked for it (`by` is the
    // assistant): the item stays that agent's, and it reads your answer.
    for?: string;
    text: string;
    at: string;
    // What the agent offers to pick with one tap (2 to 4), and the number (from 1) it recommends.
    options?: string[];
    recommended?: number;
    // The options that need your own words (the agent marked them): tapping one opens the box.
    optionText?: number[];
    // The options whose tap drops the item: the tap is your discard, done at once.
    drops?: number[];
    // The options whose tap sets the item aside for later: your words, done at once.
    later?: number[];
  };
  collection: string;
  // The item type: "item" in a collection whose preset declares no types.
  type: string;
  title: string;
  fields: Record<string, string>;
  presetVersion: number;
  state: string;
  turn: Turn;
  // Set once the item is in a closed state (turn none), from that state's `closes`.
  closes?: Closing;
  createdAt: string;
  updatedAt: string;
  // When it entered the state it stands in (its turn began then); absent from an older server.
  enteredAt?: string;
  createdBy: Actor;
  lease: Lease | null;
  // A lease that ran out with nobody releasing it; lease is null then. `connected`: its holder is
  // still connected, so the item is not stuck: it only went back to the queue. `gone`: its holder's
  // session ended while the lease still ran, so nobody is on the item (`expiresAt` is when the
  // holder was last there); stuck like a lapse unless another agent waits to take it (`connected`).
  // `session`: what the server knows of the holder's session, no more: closed (ended), open (a
  // process it was heard through runs; several agents may share one, so it is no proof that this
  // one works) or unknown.
  expiredLease?: Lease & {
    connected?: true;
    gone?: true;
    session?: 'open' | 'closed' | 'unknown';
  };
  // While the holder's lease is live: what it said it is doing at a long step (otea heartbeat
  // --doing), since when, and until when it said it would go on. Gone with its session, its lease or
  // the time it gave (src/app/items.ts).
  notice?: { doing: string; at: string; until: string };
  // While the holder's lease is live: since when it has had the item.
  heldSince?: string;
  // While its holder reads as working on what is known of its session alone and gave no sign for a
  // few minutes: since when, and what is known of the session. How long, never that it stopped
  // (src/app/items.ts `quiet`); no stuck item and no count.
  quiet?: { since: string; session: 'open' | 'unknown' };
  // Who lands what was approved of it and how far it is, where Otea does the paperwork and the item
  // waits at a land step (src/app/landing.ts `landingOf`): one reading, which what waits for the
  // person (src/core/waiting.ts) and every row read.
  landingBy?: LandingView;
  // Main holds a change of this item although you sent it back while Otea pushed it: the commit and
  // the base (src/app/landing.ts `heldInMainsOf`). One reading, which what waits for the person reads.
  heldInMain?: { commit: string; base: string; at: string };
  // While an agent has it set aside for later (otea release --later, app/set-aside.ts): that agent
  // and when. Its next and wait leave the item out until it lifts (Retomar, or what the person does).
  setAside?: { by: string; at: string };
  // While it waits for you: this round only brings main into what you approved (see MergeRound).
  mergeRound?: MergeRound;
  // While it is yours, the person you marked it as waiting on instead («Waiting on Mara») and since
  // when: it is then no wait of yours (src/core/waiting.ts) until you take it back (D-2e8543).
  waitingOn?: { who: string; at: string };
  // Approved by you and waiting for an agent to land it in its base (src/app/step-facts.ts): it is
  // not done until it lands, so its card says «aprobado · falta integrar».
  landing?: true;
  // ...with its request rewritten after you approved it: your approval is of the earlier request
  // (src/app/step-facts.ts), so its card never reads as approving the new one.
  changedAfterApproval?: { by: string; at: string };
  // Taken back to its doing step by an agent after it was approved (a conflict once another change
  // landed first, or your own change of mind): who, when, the reason it gave, and what really
  // caused it.
  bounced?: { by: string; at: string; reason: string | null; cause?: BounceCause };
  // Held by an agent whose own question waits for your answer on another item (P7-R3-9): that
  // agent and the item; the desk says it waits there, not that it is on this one.
  holderAsks?: { by: string; item: string };
  // Who has your answer to a question on it, waiting or given (src/app/answer-unread.ts
  // `answersFor`): `answerFor`, the one agent known to, and what the desk says of who will see it
  // names that one only; `answerOpen`, none is known, so the desk names no agent for it (`asked`:
  // the one that asked and is not promised it). `answerHeld`: the one in `answerFor` holds the item
  // and Otea will not take it from it for this answer.
  answerFor?: string;
  answerHeld?: true;
  answerOpen?: { asked?: string };
  // Approved and waiting for another item to land in its base first (src/app/land-order.ts): that
  // item, and the line that says why (the same files, what the other waits for, the way out).
  landsAfter?: { first: string; text: string; overlap?: true };
  // Approved together with overlapping items, which landed first: its agent merges main into it
  // and you review that merge once (src/app/approval-wait.ts); never a bounce.
  merging?: { after: string[] };
  // The item's relations, read from it, and a parent's children summary; absent when it has none.
  relations?: RelationRef[];
  children?: ChildrenSummary;
  // The person's order (app/priority.ts): put on top (`pin`, in the order pinned) and the order
  // fixed from the matrix (`rank`); absent when it has neither.
  priority?: { pin?: number; rank?: number };
  // The analysis role fields an agent set and the person has not touched since: part id → agent.
  estimates?: Record<string, string>;
  // A closed board item (app/next.ts rowFactsOf): the agent that did its work, never the one that
  // only landed it, and whether its protected branch waits to be merged or was merged.
  doer?: string;
  // The profile the doer handed its work off under (P3C-R2-5).
  doerProfile?: AgentProfile;
  merge?: 'waiting' | 'merged';
};

// `profile`: what the agent behind the event (the one acting, or relaying your word) had declared
// it runs as when the event was written; absent for yours and for an agent with none.
export type ItemEvent = {
  id: number;
  type: string;
  actor: Actor;
  at: string;
  data: Record<string, unknown>;
  profile?: AgentProfile;
};

export type ItemWithEvents = Item & { events: ItemEvent[] };

export type Authority = 'agent' | 'human' | 'human-ui';

// turn: whose turn the item is on once the move lands; closes: how a move into a closed state closes it;
// requires: what entering the state waits for, whatever its turn (`children_closed`: every child of
// the item closed; `blockers_closed`: everything that blocks it closed).
export type Move = {
  to: string;
  by: Authority;
  reasonRequired: boolean;
  turn: Turn;
  closes?: Closing;
  requires?: ('children_closed' | 'blockers_closed')[];
};

// requires: what entering the state waits for, as the preset declares it.
export type State = {
  name: string;
  turn: Turn;
  closes?: Closing;
  requires?: Array<'blockers_closed' | 'children_closed'>;
};

export type EvidenceRole = 'before' | 'after' | 'single';

export type EvidenceKind = 'image' | 'video' | 'audio' | 'diff' | 'log' | 'diagram' | 'file';

// A file an agent attached as proof. Before/after carry no pair id: the latest of each pair up.
export type Evidence = {
  id: number;
  itemId: string;
  role: EvidenceRole;
  // The id of the layout module that draws it; null when none does.
  module: string | null;
  kind: EvidenceKind;
  filename: string;
  contentType: string;
  size: number;
  sha256: string;
  caption: string | null;
  createdAt: string;
  actor: Actor;
  channel: string;
  // When the file was freed to save disk space: the entry stands, the file is away.
  freedAt?: string;
  // Otea computed these same bytes as the branch's diff and kept no second file.
  computed?: { range: string; branch: string };
  // While the freed file waits in the trash: the days of use it has left there.
  trashDaysLeft?: number;
  // What the person marked on the picture, their notes as typed.
  marks?: PictureMarks;
  // On the item's page: the person may mark this picture now (they attached it, and it was stored
  // with no marks drawn on it).
  markable?: true;
  // On the item's page: the person may take it off (theirs, in no part, with nothing resting on it).
  removable?: true;
  // Which of the marks they put on it after it was stored are these; 0: none yet.
  marksVersion?: number;
  // Who has the marks they put on it after it was stored.
  marksSeen?: { state: 'given' | 'next' | 'done'; agent: string } | { state: 'waits' | 'unread' };
  // A diagram's boxes, as the pairing of rounds reads them (src/core/pairing.ts).
  boxes?: string[];
  links?: string[];
  // What is stored is no longer the file handed in: said in its place, never drawn.
  changed?: true;
};

// A relation as the detail lists it: how it reads from the item, and where the other item stands.
export type RelatedItem = {
  kind: RelationView;
  id: string;
  collection: string;
  type: string;
  title: string;
  state: string;
  turn: Turn;
  closes?: Closing;
  lease: Lease | null;
};

// relayable: the human decisions an agent may relay from the current state.
export type ItemView = Omit<ItemWithEvents, 'relations'> & {
  transitions: Move[];
  relayable: Move[];
  missing: string[];
  evidence: Evidence[];
  relations: RelatedItem[];
  // Which gated actions (otea check) its state allows, when its workflow gates any.
  gates?: Record<string, boolean>;
  // On an archived board (Studio's Archivados): read-only. The board by its name and hidden id, and
  // its collection, which no list holds, to read the item's words.
  archived?: { board: string; id: string; collection?: CollectionView };
  // The turns of the conversation with the assistant it came out of (Hablar), when it came out of one.
  fromMessages?: FromMessage[];
  // The Bandeja entry it was refined from, when it was.
  fromBandeja?: FromBandeja;
  // While it waits for the person: its request was rewritten after the delivery was handed in.
  requestChanged?: RequestChanged;
  // While it waits for the person: what each agent said of this delivery, the assistant's first.
  advice?: Advice[];
  // While it waits for the person: commits of other branches its branch carries into main.
  carried?: Carried[];
  // While it waits for the person: files of the round under review that are no longer the ones
  // handed in.
  altered?: { id: number; filename: string }[];
  // While it waits for the person: the delivery changes no code, and why, as its handoff said.
  noChange?: { why: string; by: string };
  // What its holder said it tried and what is left, until the item changes step: the agent's words.
  progress?: ProgressNote;
  // Otea's own run of the project's checks on the commit handed in (src/app/checks-run.ts).
  checks?: ChecksView;
  // The same, when Otea ran none on it: that it ran none, and why (src/app/checks-notes.ts).
  noChecks?: NoChecks;
  // What a Width Lens run found, from the report the agent handed in (src/app/responsive.ts).
  responsive?: ResponsiveView;
  // Otea lands what is approved of it, and how far it is (src/app/landing.ts `landingOf`).
  landsBy?: 'otea';
  landingBy?: LandingView;
};

// canManageDevices: this computer's signed-in browser, the only one that pairs and revokes devices.
// canConfigure: the same browser; it alone changes the project's paths, presets and boards.
export type Session = { canWrite: boolean; canManageDevices?: boolean; canConfigure?: boolean };

// The Otea a server runs (its package's version) and the system it runs on (Node's process.platform).
export type ServerVersion = { version: string; platform: string };

// A browser signed in on this computer (src/app/browser-sessions.ts); `current` is this one.
export type BrowserSession = {
  id: string;
  browser: 'app' | 'command' | 'chrome' | 'edge' | 'firefox' | 'safari' | 'other';
  os: 'windows' | 'mac' | 'linux' | 'other';
  createdAt: string;
  lastSeenAt: string;
  current: boolean;
};

// What closing the other browsers did; `earlier` when it also ended the sign-in from before
// sessions, which is in no list.
export type ClosedOthers = { closed: number; earlier: boolean };

// A phone or tablet paired over the LAN; hint is the end of its token's hash.
export type Device = {
  id: string;
  name: string;
  pairedAt: string;
  lastSeenAt: string | null;
  hint: string;
  // What it chose to be told (Preferencias › Avisos), in the desk's device list; null while it has
  // notifications off.
  notify?: NotifyPrefs | null;
};

// How a phone reaches the desk (src/app/phone.ts): the local network (the default), Tailscale, or
// the Otea relay, which is not available yet.
export type TransportKind = 'lan' | 'tailscale' | 'relay';

// Pairing as the desk sees it, on the chosen transport: off until its door is open (Abrir a la red local,
// or Tailscale set up); the code while one is good.
export type LanView = {
  transport: TransportKind;
  enabled: boolean;
  urls: string[];
  code: {
    code: string;
    expiresAt: string;
    url: string;
    qr: { size: number; cells: boolean[][] };
  } | null;
  devices: Device[];
  // Linux, over the local network: the port and what Otea is certain of about the firewall (core/firewall.ts).
  firewall?: FirewallView | null;
};

// Where Tailscale stands for Otea (src/app/tailscale.ts), from the first thing missing to ready.
export type TailscaleCheck =
  | { state: 'missing'; install: { commands: string[]; link: string } }
  | { state: 'logged_out'; authUrl: string | null; stopped?: true }
  | { state: 'no_magic_dns'; settings: string }
  | { state: 'no_https'; settings: string }
  | { state: 'taken'; host: string; target: string }
  | { state: 'ready'; host: string; url: string; serving: boolean }
  | { state: 'failed'; message: string };

// The guided path to Tailscale (src/app/tailscale.ts readGuide), each step read on this computer.
export type GuideStep = 'phone' | 'pc' | 'signIn' | 'https' | 'serve' | 'pair';

export type StoreLink = { url: string; qr: { size: number; cells: boolean[][] } };

export type TailscaleGuide = {
  done: Record<GuideStep, boolean>;
  // The last step, from the paired devices: none through Tailscale yet, paired without
  // notifications, or a device with notifications on.
  pairing: 'none' | 'paired' | 'push';
  // Whether the phone is connected to Tailscale right now (its peer's Online); null: cannot tell.
  phoneOnline: boolean | null;
  signedIn: boolean;
  check: TailscaleCheck;
  host: string | null;
  // The one command Otea runs for Tailscale, once the person confirms it, and how to undo it.
  command: string;
  undo: string;
  install: { commands: string[]; link: string };
  stores: { android: StoreLink; ios: StoreLink };
  settings: string;
};

// The phone transport in use, the URL a phone opens on it and whether Otea answered there.
export type PhoneStatus = {
  transport: TransportKind;
  url: string | null;
  reachable: boolean | null;
  tailscale: TailscaleCheck | null;
  // Whether the local network is open to phones now (Abrir a la red local), and whether opening it
  // may make Windows ask for a firewall permission.
  lanOpen: boolean;
  firewallPrompt: boolean;
};

// The computer's name: one pairing opens every project its server serves.
// `paired`: this phone is paired already, and pairing again gives it a new key.
export type PairingPeek = { computer: string; expiresAt: string; paired?: boolean };

export type Paired = { computer: string; device: Device };

// Module names have one source, the core preset format. Type-only: nothing from src/ is bundled.
export type { FieldModule, FieldRequirement } from '../../src/core/preset.ts';

// A field as the server sends it. `module` stays a string: a newer server or a local module can
// name a module this UI build does not know, and the registry falls back to plain text for it.
export type FieldView = {
  name: string;
  module: string;
  required?: FieldRequirement;
  values?: string[];
  default?: string;
  label?: string;
};

// Where a type's layout places modules, from the core preset format. Type-only.
export type { Layout, LayoutEntry, LayoutSlot } from '../../src/core/modules.ts';

// A type of a collection's preset: its fields, where its items start and its layout.
export type TypeView = {
  name: string;
  label: string;
  // The name of its icon in the UI catalog (ui/src/icons/); none when the preset gives it none.
  icon?: string;
  initial: string;
  incomplete?: string;
  states: State[];
  // Every move of its workflow, in declared order (the main path reads it); absent from an older server.
  transitions?: { from: string; to: string; by: Authority; reasonRequired: boolean }[];
  fields: FieldView[];
  layout: Layout;
  // Set only in a preset that declares a hierarchy: the types it takes as children, and whether it
  // may live with no parent.
  children?: string[];
  root?: boolean;
  // The actions its workflow gates (push, merge) and the states that allow each, when it has any.
  gates?: Record<string, string[]>;
  // Its words in the other languages its preset speaks, by language (see preset-words.ts).
  labels?: Labels;
};

// How a collection lists its items: the list or the grid (a board is drawn as the list), its
// grouping, and the grid's columns, in order.
export type ViewSpec = { kind: 'list' | 'board' | 'grid'; groupBy: string; columns: string[] };

export type CollectionView = {
  name: string;
  prefix: string;
  preset: string;
  types: TypeView[];
  view: ViewSpec;
  // The icon it shows (a name in the UI catalog), resolved by the server; null for none.
  icon: string | null;
};

// The project this server serves. icon: the name of its icon, null for its monogram.
export type ProjectView = { id: string; name: string; icon: string | null };

export type PresetOrigin = 'official' | 'project';

export type PresetView = {
  name: string;
  version: number;
  origin: PresetOrigin;
  fields: FieldView[];
  types: TypeView[];
  view: ViewSpec;
  collections: string[];
  // Its own name in the languages it speaks, when it gives one.
  names?: Record<string, string>;
};

export type PathKind = 'folder' | 'repo';

export type ProjectPath = { path: string; kind: PathKind; missing: boolean };

// An item waiting for you in some project, with its type's icon there.
// `stateName`: the step it is on in words, as its project names it (Refinar (en revisión)).
// `waitsAs` and `since`: what it asks of you and since when, as that project's server read it
// (src/server/projects.ts). The rest is what a Te toca row of a project whose boards and history
// this page does not hold says it with: its type's words and moves, whether it is on a published
// board and where its step leads, the assistant's card on it and its own history.
export type WaitingItem = Item & {
  icon?: string;
  stateName?: string;
  waitsAs?: 'question' | 'review' | 'step' | 'stuck';
  since?: string | null;
  typeView?: TypeView;
  onBoard?: boolean;
  leadsTo?: string;
  card?: PendingEntry['card'];
  moves?: FeedEvent[];
};

// A project on this machine, as the projects inbox reads it (GET /api/projects).
export type ProjectOverview = {
  id: string;
  name: string;
  storage: 'common' | 'local';
  // The project this page is on; every one is served at /p/<id>/ on the same server.
  current: boolean;
  paths: ProjectPath[];
  waiting: WaitingItem[];
  // What waits for you there that is no item: a question on a Bandeja note, the assistant's own,
  // what agents escalated while it is away (absent from an older server). `aboutTitle`: the title
  // of the item a question is about.
  asking?: AskedEntry[];
  // With a board with no worker: what says who starts its workers there.
  starting?: ProjectStarting;
  // Notices of agents you did not start, apart in its Te toca: in no count.
  strangers?: number;
  withAgents: number;
  // The agents there that are not away, with the server's status for each (absent from an older
  // server).
  agents?: ProjectAgent[];
  open: number;
  unavailable?: Unread;
};

export type ProjectAgent = {
  name: string;
  status: AgentStatus;
  holding: number;
  noNews?: true;
};

export type GateKind = 'hard' | 'soft';

export type RepoSettings = {
  name: string;
  folder: string;
  gate: GateKind;
  items: number;
  remote: boolean;
  // An older Otea wrote its pre-push hook, which lets a push through when Otea cannot check it.
  hookOutdated?: true;
};

// What writing Otea's pre-push hook into the project's repos did (POST /api/project/git-hook): the
// repos it went into, and the ones that keep a pre-push hook of their own.
export type GitHookInstall = {
  installed: Array<{ repo: string; path: string }>;
  refused: Array<{ repo: string; message: string }>;
};

export type ProjectSettings = {
  id: string;
  name: string;
  storage: 'common' | 'local';
  root: string;
  dataDir: string;
  registered: boolean;
  database: { path: string; bytes: number };
  evidence: { path: string; bytes: number; files: number };
  items: number;
  collections: Array<{ name: string; preset: string }>;
  paths: Array<ProjectPath & { repos: RepoSettings[] }>;
  // «The assistant may start agents»: yes, ask or no.
  assistantAgents: 'yes' | 'ask' | 'no';
  // Who does the project's paperwork, and whether Otea's offer to is still open (app/paperwork.ts).
  paperwork: {
    mode: 'agent' | 'otea';
    setAt?: string;
    dismissed: boolean;
    proposal: boolean;
    firstNote: boolean;
    // A remote added after Otea first saw a repository, which Otea pushes nothing to until the person
    // says it is the same project (src/app/repos.ts `remotesAddedLater`).
    remoteAdded: { repo: string; checkout: string; remote: string }[];
  };
};

// A test push's answer (src/server/test-push.ts): what the push service said, or `off` when the
// device has no subscription.
export type TestPush = {
  result: 'sent' | 'gone' | 'failed' | 'off';
  status: number | null;
  detail: string;
};
