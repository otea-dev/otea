import { createHash, randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { cloneOf } from '../accounts/clone.ts';
import {
  addAccount,
  assertCanAdd,
  FIRST_NAME,
  type First,
  findAccount,
  firstHere,
  firstIn,
  pathsOf,
  removeAccount,
  runningIn,
  type Status,
} from '../app/accounts.ts';
import { PIN_ENV } from '../app/agents.ts';
import {
  type AskedStarts,
  type AssistantWait,
  type AssistantWake,
  askStart,
  assistantName,
  assistantWake,
  closeStart,
  heardAfter,
  holdPost,
  noteAssistantRead,
  releasePost,
  retakeAssistantWake,
  returnAssistantWake,
  startAssistantWait,
  startWake,
  wakeNews,
} from '../app/assistant.ts';
import {
  AccountBusy,
  accountEnv,
  accountNamed,
  accountProblem,
  assertNoProjectChose,
  chooseAccount,
  keepUsage,
  listAssistantAccounts,
  NO_ACCOUNT,
  noteHeldAccount,
  openAccount,
  signedOut,
  type Use,
  type Wanted,
  wantedAccount,
} from '../app/assistant-account.ts';
import { directChoice, forgetAccountChoice, recordDirectChoice } from '../app/assistant-consent.ts';
import {
  changeLink,
  type LinkRecord,
  linkRecord,
  linkView,
  rememberedHarness,
  rememberHarness,
  storeCheck,
  storedCheck,
  waitingAsks,
} from '../app/assistant-link.ts';
import {
  batchOut,
  commitRenewal,
  renewalWait,
  revertRenewal,
  settingUp,
} from '../app/assistant-renewal.ts';
import { agentsHolding, busyAgents, recentAgents } from '../app/board-workers.ts';
import { syncBoardPresets } from '../app/boards.ts';
import { commitRead } from '../app/conversation.ts';
import { samePlace } from '../app/copy.ts';
import { oteaHome } from '../app/home.ts';
import type { Clock } from '../app/items.ts';
import {
  beatProcess,
  endProcess,
  endWaiting,
  noteHeldProgram,
  processAlive,
  runningProcesses,
} from '../app/presence.ts';
import {
  identityOf,
  processStart,
  processStartNow,
  processStartSurely,
} from '../app/process-start.ts';
import { declareProfile } from '../app/profile.ts';
import type { Project } from '../app/project.ts';
import { projectLanguage } from '../app/project-language.ts';
import { assistantRules, noteRulesTold, rulesTold } from '../app/rules.ts';
import { endNoted } from '../app/run-tree.ts';
import { ancestorsOf, listProcesses, type ProcessLister } from '../cli/owner.ts';
import type { AssistantAccounts, Waiting } from '../core/assistant-link.ts';
import {
  type AssistantLink,
  type HarnessId,
  isHarnessId,
  type LinkAsk,
  type LinkFailureKind,
  type LinkMode,
  type LiveEvent,
  type LiveTurn,
  PERMISSIONS,
  type Permission,
  type PlanWindow,
  type TurnUsage,
} from '../core/assistant-link.ts';
import { OteaError } from '../core/errors.ts';
import { UNKNOWN } from '../core/profile.ts';
import { HARNESS } from '../harness/connect.ts';
import type { Launch } from '../harness/found.ts';
import {
  type Began,
  type HarnessConnection,
  HarnessError,
  type HarnessEvent,
} from '../harness/types.ts';
import { selectOpenSignals, selectRenewals, selectStretches } from '../store/assistant.ts';
import { recordTurn } from '../store/assistant-turns.ts';
import { resetOwed, selectLastMessageId, selectPending } from '../store/conversation.ts';
import { joinTransaction } from '../store/database.ts';
import { selectAccounts } from '../store/machine.ts';
import { GONE_START, lastEventId, type NotedHarness, saveStartedOne } from '../store/queries.ts';
import {
  composeTurn,
  OWN_AGAIN,
  type Recorded,
  recordAnswer,
  type Turn,
} from './assistant-turn.ts';
import { newSession, type SessionMemory } from './direct-words.ts';
import { type Harnesses, heldEnv } from './harnesses.ts';
import { type OteaRuntime, writeHeldOtea } from './held-bin.ts';
import { splitAnswer } from './otea-lines.ts';
import { TurnWords } from './turn-words.ts';

// The one program a project's assistant runs in while it is connected directly
// (docs/specs/2026-12-23-assistant-connection.md). It starts at need, rests when idle with no page
// open, is started again once when it dies, and is handed one turn at a time. What every surface
// says of the assistant comes from what this writes in the database (app/assistant.ts).

export const REST_AFTER_MS = 30 * 60_000;
// A second death within this of the restart is a failure.
export const RESTART_WINDOW_MS = 5 * 60_000;
// How long what the program said of a sign-in stands before it is asked again.
const SIGN_IN_KEPT_MS = 30_000;
const USAGE_EVERY_MS = 60_000;
const BEAT_EVERY_MS = 20_000;
const ACTIVE_EVERY_MS = 10_000;
const LISTING_MS = 5_000;

// How long after a turn the same wake, unchanged, may be handed again, and so how many times it is
// at all: a turn may leave it as it was, and it would otherwise come back for ever, on the person's
// plan. A message of the person's is never held back.
const AGAIN_AFTER_MS = [0, 60_000, 10 * 60_000];
const wakeKey = ({ kind, ref, items, text }: AssistantWake) =>
  JSON.stringify([kind, ref, items, text]);

// The commands the program runs without asking, by how they begin: Otea's own command line.
const ALLOWED = ['otea'];

export type HostDeps = {
  project: Project;
  env: NodeJS.ProcessEnv;
  machine: DatabaseSync;
  harnesses: Harnesses;
  // What runs this server's CLI, for the `otea` its program runs (held-bin.ts).
  otea?: OteaRuntime | undefined;
  // The assistant's text for a held program (core/agent-prompts.ts), and `rules`: what of it a
  // session that began with another cannot go on under, so it is begun anew.
  instructions: (name: string) => { text: string; rules: string };
  // Told after every change of the link's state, for the desk's feed.
  changed: () => void;
  clock?: Clock;
  pid?: number;
  alive?: (pid: number) => boolean;
  startOf?: (pid: number) => number | undefined;
  // Ends the program a killed server left, known by its id and start time.
  end?: (pid: number, started: number) => void;
  // How the processes are listed, to know what runs under the program.
  listing?: ProcessLister | undefined;
  // The system, where a test says another than the one it runs on.
  platform?: NodeJS.Platform | undefined;
};

// The turn in hand: what was handed (none for one of its own) and what it wrote so far.
type Running = {
  turn: Turn | undefined;
  live: LiveTurn;
  words: TurnWords;
  stopped: boolean;
  // The last message there was when it began.
  after: number;
  // The commands under way, whether it ran any, and whether the last to end failed.
  tools: Set<string>;
  ran: boolean;
  failed: boolean;
  // Let go so that the person's message goes first.
  cut: boolean;
  greeting: boolean;
  // The first turn of a session begun after an idle hour, while the old one can still be taken up.
  renewal: boolean;
  // The stamp of the rules it was handed with, noted as told once the program answers it.
  rules?: string | undefined;
  // Whether it was handed to the program, and what the program says it cost.
  sent: boolean;
  usage?: TurnUsage | undefined;
  // What handing it changed, put back if it is let go.
  before?: { times: number; at: number } | undefined;
  listed: boolean;
};

// How many of its own turns in a row are let go for the person's messages: past it, one is left to
// finish, so no news waits for ever.
const MAX_CUTS = 2;

// The start turn that ran a command may have started an agent for what it was handed: those are
// not told back for a reason that agent itself may be (app/start-refused.ts).
const mayHaveStarted = (asked: AskedStarts, handed: readonly string[] = []): AskedStarts =>
  new Map(
    [...asked].map(([id, start]) => [
      id,
      handed.includes(id) ? { ...start, ran: true as const } : start,
    ]),
  );

// What is at work inside the held program, as a change of account counts it (atWork).
type AtWork = { agents: number; atLeast: boolean; upTo: boolean };

// `end` handles its own failures: this is what is left, and must never end the server.
const endFailed = (error: unknown) =>
  console.error('otea: the account of a program let go could not be closed:', error);

// News let go that was a signal, a stretch or a start asked: whether it still waits is known.
const judged = (news: string): boolean => /^(signal|stretch|start) /.test(news);

const opening = (lang: string): string =>
  lang === 'es'
    ? 'Es la primera sesión de este proyecto y todavía no se dijo nada: salúdame ahora, sin ejecutar ningún comando. Una línea: que eres el asistente y que escuchas aquí; luego dos frases: Otea sirve también para planificar, porque los agentes investigan, preguntan, proponen y dibujan mientras yo apruebo o devuelvo con comentarios (lo que abre otra ronda); los tableros se pueden cambiar, puede haber varios, y cuando un pedido no encaja en los que hay, ofreces uno que sí. Nunca des la razón a que Otea solo sirva para tareas que ya se tienen.'
    : 'This is the first session of this project and nothing was said yet: greet me now, and run no command for it. One line: that you are the assistant and that you listen here; then two sentences: Otea serves to plan too, because agents research, ask, propose and draw while I approve or send back with comments (which opens another round); boards can be changed and there can be several, and when a request does not fit the boards there are, you offer one that does. Never agree that Otea is only for tasks one already has.';

export class AssistantHost {
  private readonly deps: HostDeps;
  private readonly clock: Clock;
  private readonly pid: number;
  // What this server holds is read with the same judgement of what runs (app/pending.ts).
  readonly alive: (pid: number) => boolean;
  private readonly startOf: (pid: number) => number | undefined;
  // The quick reading, kept a while, for a judgement made at every look.
  private readonly quickStartOf: (pid: number) => number | undefined;
  private readonly end: (pid: number, started: number) => void;

  private connection: HarnessConnection | undefined;
  // The one being started, so closing the server ends it too.
  private starting: HarnessConnection | undefined;
  private program: number | undefined;
  // The account the held program runs in, and what ends its use.
  private account: (Wanted & { use: Use }) | undefined;
  // The syncs of programs let go, one after another.
  private ending: Promise<void> = Promise.resolve();
  // Ends the wait for the account of a start the person chose away from.
  private interrupt: (() => void) | undefined;
  // What the terminal was last told of the held program.
  private toldHeld: string | undefined;
  // Whether each process an agent was noted under runs below the program, from the looks at the
  // process table since it started.
  private readonly below = new Map<number, boolean>();
  private running: Running | undefined;
  // A wake taken and not handed over yet.
  private held: AssistantWake | undefined;
  // A turn let go that is handed again from here: one that ran a command, or one of its own.
  private resume: AssistantWake | 'own' | undefined;
  // The items its answers asked to have an agent started for, not handed over yet. Not kept: what a
  // server that ends leaves is told by the unheard rule.
  private readonly toStart = new Map<string, { after: number; recent?: number; ran?: true }>();
  // Let go in a row, the news of those, and whether the next message of the person's is told.
  private cutsInRow = 0;
  private readonly cutNews = new Set<string>();
  // Of the news let go, what a command ran about.
  private readonly ranNews = new Set<string>();
  private wentFirst = false;
  // A new session did something and its turn failed: the next one handed says so.
  private unfinished = false;
  // How many times each wake was handed, and when the last turn that had it ended.
  private readonly again = new Map<string, { times: number; at: number }>();
  private wait: AssistantWait;
  // By the program's own id for each. A page answers with another one, never given again: a program
  // started later counts from the same number, and a tap on the old request must not answer it.
  private readonly asks = new Map<string, LinkAsk>();
  // The pages listening, each with what ends its stream.
  private readonly listeners = new Map<(event: LiveEvent) => void, () => void>();
  private windows: PlanWindow[] = [];
  // A permission chosen during the turn that runs holds only from the next message.
  private later = false;
  private usedAt = 0;
  // What the program said of each account's sign-in, by its folder, and when it was asked.
  private readonly signIns = new Map<string, { at: number; status: Promise<Status | undefined> }>();
  // Whether the program said, the last time it was asked, that nobody is signed in there.
  private readonly signedOutFolders = new Set<string>();
  private beatAt = 0;
  private activeAt = 0;
  private lastUse: number;
  private restartedAt: number | undefined;
  private restarting = false;
  // The next start begins a session anew after an idle hour.
  private renewing = false;
  private greeted = false;
  // The person just connected it: the check that costs nothing is run again.
  private recheck = false;
  private dropped: string[] = [];
  // What the session in course has had, so a turn says only what is new for it. Not kept: a
  // session resumed by another run of the server may be told a thing again.
  private session: SessionMemory = newSession();
  // A new session that has asked its model nothing yet: its first request says what it begins with.
  private fresh = false;
  private turns = 0;
  private closed = false;
  private work: Promise<void> = Promise.resolve();
  private switching: Promise<unknown> = Promise.resolve();
  // How many times the person chose how it is connected.
  private choice = 0;
  private lookQueued = false;

  constructor(deps: HostDeps) {
    this.deps = deps;
    this.clock = deps.clock ?? (() => new Date().toISOString());
    this.pid = deps.pid ?? process.pid;
    this.alive = deps.alive ?? ((pid) => processAlive(pid));
    this.startOf = deps.startOf ?? processStartSurely;
    this.quickStartOf = deps.startOf ?? processStart;
    this.end =
      deps.end ?? ((pid, started) => endNoted(pid, started, deps.startOf ?? processStartNow));
    this.wait = this.newWait();
    this.lastUse = this.now();
  }

  private now(): number {
    return Date.parse(this.clock());
  }

  private get db(): DatabaseSync {
    return this.deps.project.db;
  }

  // What was read before the turn that ended and left unanswered is owed to this wait, even within
  // the same millisecond.
  private newWait(): AssistantWait {
    return { ...startAssistantWait(() => new Date(this.now() + 1).toISOString()), talk: 'direct' };
  }

  // Resolves when the work queued so far is done, and the accounts of the programs let go are synced.
  idle(): Promise<void> {
    return this.work.then(() => this.ending);
  }

  // The sync after a program is not waited for by what lets it go: going by hand works at once. The
  // next sync before a start waits for it.
  private endUse(use: Use): void {
    this.ending = this.ending.then(() => use.end()).catch(endFailed);
  }

  // `work`, or nothing as soon as what it was for is chosen otherwise; `work` itself goes on.
  private unlessLeft<T>(work: Promise<T>): Promise<T | undefined> {
    return new Promise((done, failed) => {
      this.interrupt = () => done(undefined);
      work.then(done, failed);
    });
  }

  // Nothing more to do: it was closed, or the project's database was (nothing to read or write).
  private over(): boolean {
    return this.closed || !this.db.isOpen;
  }

  private queue(step: () => Promise<void> | void): Promise<void> {
    this.work = this.work.then(async () => {
      if (this.over()) return;
      try {
        await step();
      } catch (error) {
        console.error('otea: the assistant could not go on:', error);
      }
    });
    return this.work;
  }

  // Looks at what waits for the assistant and hands it over if the program is free.
  look(): Promise<void> {
    if (this.lookQueued) return this.work;
    this.lookQueued = true;
    return this.queue(async () => {
      this.lookQueued = false;
      await this.step();
    });
  }

  // Called on a timer: keeps the server and its program known to run, rests an idle one and looks.
  tick(): Promise<void> {
    if (this.over()) return this.work;
    // Kept known to run even while a step takes long.
    try {
      if (linkRecord(this.db).mode === 'direct' && this.claim()) this.beat();
    } catch (error) {
      console.error('otea: the assistant could not go on:', error);
    }
    return this.queue(async () => {
      await this.lookBelow();
      const idle = this.listeners.size === 0 && this.now() - this.lastUse >= REST_AFTER_MS;
      // A request that waits dies with the program: the person away is who it waits for.
      const busy = this.running || this.asks.size > 0;
      if (this.connection && !busy && idle && this.workers() === 0) await this.rest();
      else await this.step();
    });
  }

  private busy(): NotedHarness[] {
    return busyAgents(this.db, assistantName(this.db), this.clock, this.alive);
  }

  // The agents at work inside its program (background agents it launched): ending the program ends
  // them, so it is neither rested nor begun anew while there is one. One started through another
  // program (`npx`, a .cmd) has them further down. One whose place is not known counts, unless its
  // noted process is known to have ended.
  private workers(): number {
    return this.inside(this.busy()).length;
  }

  private inside(agents: NotedHarness[]): NotedHarness[] {
    const program = this.program;
    if (program === undefined) return [];
    return agents.filter(
      (agent) =>
        agent.harness === program || (this.below.get(agent.harness) !== false && !this.gone(agent)),
    );
  }

  // Known to have ended: marked so, no process under its id, or one that started at another time
  // than the noted one. A start not noted or not read says nothing, and nor does the end of a process
  // noted only as a candidate.
  private gone({ harness, started, confirmed }: NotedHarness): boolean {
    if (!confirmed) return false;
    if (started === GONE_START || !this.alive(harness)) return true;
    return started !== null && identityOf(this.quickStartOf(harness), started) === 'another';
  }

  private holding(): NotedHarness[] {
    return agentsHolding(this.db, assistantName(this.db));
  }

  // Whether what arrived goes to a new session, and if so the old one's program is let go. `inHand`:
  // what makes this no calm moment. The agents inside that only wait end with it, and are no longer
  // waiting. After an idle hour, why the session is kept goes to the server's log, by the name of the
  // condition alone.
  private async renews(name: string, inHand: string | undefined): Promise<boolean> {
    const record = linkRecord(this.db);
    const wait = renewalWait(this.db, record, this.now());
    if (wait === 'not-idle') return false;
    const kept = (why: string) => {
      console.error(`otea: the assistant kept its session after an idle hour: ${why}`);
      return false;
    };
    if (!record.renew) return kept('switched-off');
    if (record.session === undefined) return kept('no-session');
    if (record.rules !== this.rulesOf(name)) return kept('rules-changed');
    if (wait !== undefined) return kept(wait);
    if (settingUp(this.deps.project, name)) return kept('setting-up');
    if (inHand !== undefined) return kept(inHand);
    if (this.connection) {
      await this.lookBelow();
      // What happened while the processes were looked at.
      if (this.running) return kept('turn-running');
      if (this.asks.size > 0) return kept('request-waiting');
      // What ending the program would lose: an item or a note an agent inside holds, or work of its
      // own in the background. One that only waits loses nothing, where the program can tell that it
      // only waits; where it cannot, any agent that is or may be inside counts.
      if (this.inside(this.holding()).length > 0) return kept('something-held-inside');
      if (this.connection?.helperAtWork?.() ?? this.workers() > 0)
        return kept('helper-or-agent-at-work');
      const ended = this.inside(this.busy());
      await this.release();
      for (const agent of ended) endWaiting(this.db, agent.name, this.clock());
    }
    this.renewing = true;
    return true;
  }

  private async lookBelow(): Promise<void> {
    const program = this.program;
    if (program === undefined) return;
    const unknown = [...this.busy(), ...this.holding()].filter(
      ({ harness }) => harness !== program && !this.below.has(harness),
    );
    if (unknown.length === 0) return;
    const list = this.deps.listing ?? listProcesses;
    const table = await list(AbortSignal.timeout(LISTING_MS)).catch(() => undefined);
    if (table === undefined || this.program !== program) return;
    for (const { harness } of unknown)
      this.below.set(harness, ancestorsOf(table.rows, harness).includes(program));
    this.deps.changed();
  }

  // A page of the project was opened.
  private opened(): void {
    if (linkRecord(this.db).mode !== 'direct') return;
    this.lastUse = this.now();
    this.usage();
    void this.look();
  }

  private beat(force = false): void {
    if (!force && this.now() - this.beatAt < BEAT_EVERY_MS) return;
    this.beatAt = this.now();
    beatProcess(this.db, this.pid, this.clock);
    if (this.program !== undefined) beatProcess(this.db, this.program, this.clock);
  }

  // Makes this server the one that holds the project's assistant, unless another running one does.
  // A program a server that was killed left behind is ended, known by its id and start time.
  private claim(): boolean {
    const record = linkRecord(this.db);
    if (record.server === this.pid) return true;
    // Another server took it meanwhile: the program held here goes first.
    if (this.connection) void this.abandon();
    let left: { pid: number; started: string | null } | undefined;
    const mine = joinTransaction(this.db, () => {
      const current = linkRecord(this.db);
      const running = runningProcesses(this.db, this.clock, this.alive);
      if (current.server !== undefined && current.server !== this.pid && running(current.server))
        return false;
      left = current.program;
      changeLink(this.db, {
        server: this.pid,
        program: null,
        // What a server before this one said of its program is not true of this one.
        state: 'resting',
        failure: null,
        asks: [],
      });
      return true;
    });
    if (!mine) return false;
    // Another server may have held a session since: what it was told is read from the computer.
    this.session.rules = undefined;
    this.beat(true);
    // It may have been ended with a new session that had not worked yet.
    revertRenewal(this.db);
    const started = left?.started == null ? undefined : Number(left.started);
    if (
      left !== undefined &&
      started !== undefined &&
      this.alive(left.pid) &&
      identityOf(this.startOf(left.pid), started) === 'same'
    )
      this.end(left.pid, started);
    this.deps.changed();
    return true;
  }

  // Whether this server is the one the link names.
  private holds(): boolean {
    return linkRecord(this.db).server === this.pid;
  }

  // Whether another server that runs holds the assistant.
  private elsewhere(): boolean {
    const { mode, server } = linkRecord(this.db);
    if (mode !== 'direct' || server === undefined || server === this.pid) return false;
    return runningProcesses(this.db, this.clock, this.alive)(server);
  }

  private mustHold(): void {
    if (this.elsewhere())
      throw new OteaError(
        'held_elsewhere',
        'Another Otea server of this project holds the assistant: change it there, or close that one',
      );
  }

  // The claim went to another server (this one looked gone to it): the program ends, and the link
  // is the other's to write.
  private async abandon(): Promise<void> {
    const connection = this.connection;
    const program = this.program;
    const account = this.account;
    this.connection = undefined;
    this.program = undefined;
    this.account = undefined;
    this.windows = [];
    this.usedAt = 0;
    this.held = undefined;
    this.restarting = false;
    this.toStart.clear();
    this.asks.clear();
    this.finish(null, false);
    if (program !== undefined) endProcess(this.db, program);
    this.deps.changed();
    await connection?.close().catch(() => {});
    if (account) this.endUse(account.use);
  }

  // The account the assistant is to run in: only Claude Code has accounts.
  private wanted(record: LinkRecord = linkRecord(this.db)): Wanted {
    return record.harness === 'claude'
      ? wantedAccount(this.deps.machine, this.deps.project)
      : NO_ACCOUNT;
  }

  // Whether the held program runs in another account than the one chosen.
  private moved(): boolean {
    return (
      this.connection !== undefined &&
      ((this.account?.id ?? null) !== this.wanted().id || this.elsewhereFirst())
    );
  }

  // The held program is the first account's by name, and in another folder than the accounts are
  // clones of: one started before the first was added, from a folder other than ~/.claude.
  private elsewhereFirst(): boolean {
    const { env, machine } = this.deps;
    const held = this.account;
    const wanted = this.wanted();
    if (!held || held.id !== null || wanted.id !== null || !wanted.inPlay) return false;
    return !samePlace(firstHere(held.use.env).folder, firstIn(machine, env).folder);
  }

  // The folder of an account, and what the program says of its sign-in, kept about half a minute.
  private folderOf(wanted: Wanted): string | undefined {
    const { env, machine } = this.deps;
    if (accountProblem(env, machine, wanted) !== undefined) return undefined;
    const first = firstIn(machine, env);
    return wanted.row ? cloneOf(pathsOf(env, first, wanted.row.id)) : first.folder;
  }

  private signIn(launch: Launch, first: First, folder: string, fresh = false) {
    const kept = this.signIns.get(folder);
    if (kept && !fresh && this.now() - kept.at < SIGN_IN_KEPT_MS) return kept.status;
    const status = this.deps.harnesses.accountStatus(launch, this.deps.env, first, folder);
    this.signIns.set(folder, { at: this.now(), status });
    void status.then(
      (said) => {
        if (said?.signedIn === false) this.signedOutFolders.add(folder);
        else this.signedOutFolders.delete(folder);
      },
      () => this.signIns.delete(folder),
    );
    return status;
  }

  // Whether the program says nobody is signed in to the account, asked now or a moment ago.
  private async signedOutOf(wanted: Wanted, fresh = false): Promise<boolean> {
    const folder = this.folderOf(wanted);
    const launch = folder === undefined ? undefined : await this.claudeProgram();
    if (folder === undefined || !launch) return false;
    const first = firstIn(this.deps.machine, this.deps.env);
    return (await this.signIn(launch, first, folder, fresh))?.signedIn === false;
  }

  // What the change of account waits for, as an answer says it.
  private waitingFor(): Waiting {
    const wanted = this.wanted();
    const work = this.atWork();
    const { endAgents } = wanted;
    const covers =
      endAgents === 'all' || (!work.atLeast && endAgents !== undefined && work.agents <= endAgents);
    // A task nobody accepted to end is said before the sign-in: ending it is still offered.
    const uncovered = work.agents > 0 && !covers;
    // Your own account is never held back for its sign-in.
    const folder = this.folderOf(wanted);
    const why =
      this.asks.size > 0
        ? 'request'
        : this.running
          ? 'turn'
          : !uncovered &&
              wanted.id !== null &&
              folder !== undefined &&
              this.signedOutFolders.has(folder)
            ? 'sign-in'
            : 'tasks';
    return {
      ...this.said(work),
      for: why,
      ...(endAgents !== undefined && covers ? { accepted: true as const } : {}),
      ...(this.elsewhereFirst() ? { again: true as const } : {}),
    };
  }

  // What ending its program would lose: the agents inside that hold an item or a note, those that
  // acted a moment ago and do not wait, and the helpers of its own that do not only wait, each
  // counted once where the program shows which agent a helper is. `atLeast`: it cannot be counted.
  // `upTo`: there may be fewer, as one may have ended or be counted twice.
  private atWork(): AtWork {
    const connection = this.connection;
    const holding = new Set(this.inside(this.holding()).map(({ name }) => name));
    // A program that cannot tell who only waits: every agent inside counts.
    if (!connection?.helperAtWork) {
      for (const { name } of this.inside(this.busy())) holding.add(name);
      return { agents: holding.size, atLeast: holding.size > 0, upTo: false };
    }
    const helpers = connection.helpersAtWork?.();
    // One of them may be any of those holding: no more than those, or one, is sure.
    if (helpers === undefined && connection.helperAtWork())
      return { agents: Math.max(holding.size, 1), atLeast: true, upTo: false };
    const recent = recentAgents(this.db, assistantName(this.db), this.clock, this.alive);
    const ended = this.inside(recent).filter(({ name }) => !holding.has(name));
    const agents = new Set([...holding, ...ended.map(({ name }) => name)]);
    // The agents no helper has been matched with, and the helpers matched with none.
    const unmatched = new Set(agents);
    const others = (helpers ?? []).filter((name) => !name || !unmatched.delete(name)).length;
    // One no helper of the program's list was matched with may be done: it only holds an item, or
    // acted lately.
    return { agents: agents.size + others, atLeast: false, upTo: unmatched.size > 0 };
  }

  // As an answer says it.
  private said({ agents, atLeast, upTo }: AtWork) {
    return {
      agents,
      ...(atLeast ? { atLeast: true as const } : {}),
      ...(upTo ? { upTo: true as const } : {}),
    };
  }

  // For the person's terminal, which has no look into this process (`otea assistant account`). One
  // that cannot be written fails nothing, and is written at a later look.
  private noteHeld(waiting?: Waiting): void {
    const { machine, project } = this.deps;
    try {
      if (!this.account || this.program === undefined || !this.wanted().inPlay) return;
      const held = {
        program: this.program,
        name: this.account.name,
        ...waiting,
      };
      const said = JSON.stringify(held);
      if (said === this.toldHeld) return;
      noteHeldAccount(machine, project, held);
      this.toldHeld = said;
    } catch (error) {
      console.error('otea: what the assistant runs in could not be noted:', error);
    }
  }

  // The account changed: the program is let go once nothing is at work inside it, or the person
  // said they accept to end that many, and the next one starts in the other account. Never during a
  // turn or while a request waits for them.
  private async move(): Promise<void> {
    // The sign-in is asked first, as it may take a while: everything else is read after it, and
    // nothing is awaited between that and `release`.
    const asked = this.wanted();
    // Only of an added account: a key in the project's own settings is not in your own's status.
    const nobody = asked.id !== null && (await this.signedOutOf(asked));
    await this.lookBelow();
    // The person stayed or chose another meanwhile: a later look judges that.
    if (!this.moved() || this.wanted().id !== asked.id) {
      this.noteHeld(this.moved() ? this.waitingFor() : undefined);
      return;
    }
    if (this.running || this.asks.size > 0) {
      this.noteHeld(this.waitingFor());
      return;
    }
    const { endAgents } = this.wanted();
    const atWork = this.atWork();
    // A number covers what was counted: where it cannot be, none does. All is the person's word.
    const covered =
      endAgents === 'all' ||
      (!atWork.atLeast && endAgents !== undefined && atWork.agents <= endAgents);
    if (atWork.agents > 0 && !covered) {
      this.noteHeld(this.waitingFor());
      return;
    }
    // A session that works is never closed for an account nobody is signed in to.
    if (nobody) {
      this.noteHeld(this.waitingFor());
      return;
    }
    const ended = this.inside(this.busy());
    await this.release();
    for (const agent of ended) endWaiting(this.db, agent.name, this.clock());
    // The plan said is the other account's.
    const { offers } = linkRecord(this.db);
    if (offers) changeLink(this.db, { offers: { ...offers, planName: undefined } });
    // Started now, with nothing to hand over too: what the page says next is whether it works.
    this.restarting = true;
    this.restartedAt = undefined;
    this.recheck = true;
  }

  private async step(): Promise<void> {
    if (this.connection && !this.holds()) await this.abandon();
    const record = linkRecord(this.db);
    if (record.mode !== 'direct') {
      if (this.connection) await this.drop();
      return;
    }
    if (!this.claim() || record.state === 'failed') return;
    if (this.running) {
      // Also that nothing waits any more, once the person stays.
      this.noteHeld(this.moved() ? this.waitingFor() : undefined);
      this.letGo();
      return;
    }
    syncBoardPresets(this.deps.project);
    const name = assistantName(this.db) ?? holdPost(this.db, this.clock);
    this.wait.older = this.connection !== undefined;
    const theirs = selectPending(this.db).length > 0;
    // What makes this no calm moment, read before anything is taken: something held, cut or to go on
    // with, a start asked, a request or a batch out.
    this.forgetSettled();
    const news =
      this.held !== undefined ||
      this.resume !== undefined ||
      this.toStart.size > 0 ||
      this.dropped.length > 0 ||
      // What is out of a batch of housekeeping is `batchOut`'s to say.
      [...this.cutNews].some(judged);
    const inHand = news
      ? 'news-in-hand'
      : this.asks.size > 0
        ? 'request-waiting'
        : batchOut(this.db, this.now(), this.alive)
          ? 'batch-out'
          : undefined;
    if (theirs && this.held !== undefined && this.held.kind !== 'person_message')
      this.putOff(this.held);
    if (this.resume === 'own' && !theirs && this.held === undefined && this.connection) {
      this.resume = undefined;
      this.hand(undefined, OWN_AGAIN);
      return;
    }
    const wake =
      this.held ??
      (theirs ? undefined : (this.resumed() ?? this.askedStart())) ??
      assistantWake(this.deps.project, this.wait, this.clock, this.alive, false, (each) =>
        this.tooSoon(each),
      );
    const waited = this.held !== undefined;
    this.held = wake;
    // To somebody who looks: connected from Configuración it starts, and greets on the conversation.
    const greet = !this.greeted && this.listeners.size > 0 && this.nothingSaid();
    // Another language or setting since it began: what waits goes to a session with the new rules,
    // once no agent inside this one would end with it. Another account waits its own way.
    const moving = this.moved();
    const stale = !moving && this.connection && this.rulesOf(name) !== linkRecord(this.db).rules;
    if (moving) await this.move();
    else {
      this.noteHeld();
      if (stale && wake !== undefined && this.asks.size === 0) {
        await this.lookBelow();
        if (this.workers() === 0) await this.release();
      } else if (wake !== undefined) await this.renews(name, inHand);
    }
    // Started at need: something waits, a page looks, or it died in use.
    if (!this.connection) {
      if (wake === undefined && !this.restarting && this.listeners.size === 0) return;
      if (!(await this.start(name))) return;
      // Another account was chosen while it started: nothing is handed to this one.
      if (this.moved()) {
        void this.look();
        return;
      }
    }
    this.restarting = false;
    if (greet) {
      // A greeting is a session's first turn too: it has the person's rules from the start.
      const rules = assistantRules(this.deps.project);
      const lines = [
        opening(projectLanguage(this.deps.project)),
        ...(rules?.text ? ['', rules.text] : []),
      ];
      this.hand(undefined, lines.join('\n'), true, rules?.stamp);
      return;
    }
    if (wake === undefined) return;
    // Their message came while the program started: it goes first.
    if (wake.kind !== 'person_message' && selectPending(this.db).length > 0) {
      this.putOff(wake);
      void this.look();
    } else {
      // A start is judged as it is handed: one held while its program could not start, or while it
      // started, says nothing of how things stand now.
      let now: AssistantWake | undefined = wake;
      if (wake.start) {
        this.putOff(wake);
        now = this.askedStart();
        this.held = now;
      }
      if (now === undefined || (!this.take(name, now) && waited)) void this.look();
    }
  }

  // News taken before their message came waits behind it.
  private putOff(wake: AssistantWake): void {
    returnAssistantWake(this.db, wake);
    this.held = undefined;
    // One already let go once is kept here, as it was. A batch of older turns is offered anew, a
    // start it asked for is judged anew, and advice is built anew from what stands then.
    if (wake.start) this.startAgain(wake.start);
    else if (!['older', 'rules', 'review', 'advised'].includes(wake.kind) && this.wasCut(wake))
      this.resume = wake;
  }

  // News let go and settled elsewhere since (the person was told of the item, or acted on it) is
  // owed to nobody. While something here still holds it, it is left as it is.
  private forgetSettled(): void {
    if (this.cutNews.size === 0 || this.held || this.resume !== undefined || this.toStart.size > 0)
      return;
    const open = new Set([
      ...selectOpenSignals(this.db).map(({ id }) => `signal ${id}`),
      ...[...selectStretches(this.db)]
        .filter(([, stretch]) => !stretch.acked)
        .map(([key]) => `stretch ${key}`),
    ]);
    for (const news of this.cutNews) {
      // A batch of housekeeping has no signal or stretch to judge it by: it keeps its mark, so that
      // one offered again says its turn was cut.
      if (!judged(news) || open.has(news)) continue;
      this.cutNews.delete(news);
      this.ranNews.delete(news);
    }
  }

  private wantStart(ids: readonly string[] = []): void {
    for (const id of ids) {
      const atOnce = askStart(this.db, id, this.clock);
      const after = lastEventId(this.db, id);
      // One a cut turn may have started stays so while that request is still owed.
      const ran = this.toStart.get(id)?.ran;
      this.toStart.set(id, {
        after,
        ...(atOnce ? {} : { recent: Date.parse(this.clock()) }),
        ...(ran ? { ran } : {}),
      });
    }
  }

  // A start let go is owed still, as it was asked, unless it was asked anew meanwhile.
  private startAgain(asked: AskedStarts): void {
    for (const [id, start] of asked) if (!this.toStart.has(id)) this.toStart.set(id, start);
  }

  // The start its answer asked for, and what of it is told back with why.
  private askedStart(): AssistantWake | undefined {
    if (this.toStart.size === 0) return undefined;
    const asked = new Map(this.toStart);
    this.toStart.clear();
    return startWake(this.deps.project, asked, this.clock, this.alive);
  }

  private wasCut(wake: AssistantWake): boolean {
    return wakeNews(wake).some((news) => this.cutNews.has(news));
  }

  private resumed(): AssistantWake | undefined {
    const wake = this.resume;
    if (wake === undefined || wake === 'own') return undefined;
    this.resume = undefined;
    retakeAssistantWake(this.db, wake, this.clock);
    return wake;
  }

  // The person never waits behind a turn Otea began: it is let go at a safe point, at once or when
  // the command under way ends, never in the middle of one, and what woke it is handed again. Not
  // while a request waits for them, which stopping would answer no to in their name.
  private letGo(): void {
    const { running, connection } = this;
    if (!running || !connection || running.cut || running.stopped) return;
    if (running.live.answers.length > 0 || running.tools.size > 0 || this.asks.size > 0) return;
    if (this.cutsInRow >= MAX_CUTS) return;
    if (!selectPending(this.db).some(({ id }) => id > running.after)) return;
    // Stopping may end the agents it launched: never while one is at work.
    if (this.workers() > 0) return;
    running.cut = true;
    connection.stop({ gentle: true }).catch((error) => {
      console.error('otea: the assistant could not let its turn go:', error);
    });
  }

  // What a turn let go was handed is not read, told or settled: it is put back to be handed again.
  private takeBack({ turn, ran, greeting, before, listed }: Running): void {
    this.cutsInRow += 1;
    // The person's message is what the greeting was for.
    if (greeting) return;
    this.wentFirst = true;
    const wake = turn?.wake;
    if (wake === undefined) {
      this.resume = 'own';
      return;
    }
    this.session.listed = listed;
    if (before) this.again.set(wakeKey(wake), before);
    else this.again.delete(wakeKey(wake));
    returnAssistantWake(this.db, wake);
    const all = wakeNews(wake);
    for (const news of all) {
      this.cutNews.add(news);
      if (ran) this.ranNews.add(news);
    }
    // Its own command, in this turn or one let go before, may have taken the news off the list:
    // then only this server still has it.
    if (wake.start) this.startAgain(ran ? mayHaveStarted(wake.start, wake.items) : wake.start);
    else if (
      wake.kind !== 'older' &&
      wake.kind !== 'rules' &&
      wake.kind !== 'review' &&
      wake.kind !== 'advised' &&
      all.some((news) => this.ranNews.has(news))
    )
      this.resume = wake;
  }

  private tooSoon(wake: AssistantWake): boolean {
    if (wake.kind === 'person_message') return false;
    const handed = this.again.get(wakeKey(wake));
    if (handed === undefined) return false;
    const pause = AGAIN_AFTER_MS[handed.times];
    return pause === undefined || this.now() - handed.at < pause;
  }

  private nothingSaid(): boolean {
    return this.db.prepare('SELECT 1 FROM conversation_messages LIMIT 1').get() === undefined;
  }

  private setState(state: 'starting' | 'ready' | 'working' | 'resting'): void {
    changeLink(this.db, { state });
    this.deps.changed();
  }

  // The account is part of it: a session of one account is never resumed in another. With the
  // person's own folder it says nothing, so what was kept before accounts is still resumed.
  private rulesOf(name: string, account: string | null = this.wanted().id): string {
    const hash = createHash('sha256').update(this.deps.instructions(name).rules);
    if (account !== null) hash.update(`\0account:${account}`);
    // A session of the program's own folder is not one of the folder the accounts are clones of.
    else if (this.wanted().inPlay) {
      const first = firstIn(this.deps.machine, this.deps.env).folder;
      if (!samePlace(first, firstHere(this.deps.env).folder)) hash.update(`\0first:${first}`);
    }
    return hash.digest('hex');
  }

  // The folder whose `otea` is this server's. One that could not be written leaves the program the
  // `otea` of the PATH.
  private heldBin(): string | undefined {
    const { otea, env } = this.deps;
    if (otea === undefined) return undefined;
    try {
      return writeHeldOtea(oteaHome(env), otea);
    } catch (error) {
      console.error('otea: the assistant runs the otea of the PATH:', error);
      return undefined;
    }
  }

  // Otea started it and knows what it runs as, so Otea declares its profile: what the connection
  // says, and `unknown` where it says nothing a profile can hold.
  private declareHeld(name: string): void {
    const { harness, model, effort, offers } = linkRecord(this.db);
    if (harness === undefined) return;
    const exact = offers?.models.find(({ id }) => id === model)?.exact ?? model;
    const said = (value: string | undefined) =>
      value !== undefined && /^\S{1,100}$/.test(value) ? value : UNKNOWN;
    const profile = { model: said(exact), effort: said(effort) };
    const given = HARNESS[harness].profile;
    declareProfile(this.db, { agent: name, channel: 'cli', given, ...profile }, this.clock);
    saveStartedOne(this.db, name, false);
  }

  private async start(name: string): Promise<boolean> {
    const { project, env, harnesses } = this.deps;
    const record = linkRecord(this.db);
    this.setState('starting');
    // The person may choose something else while it starts: then it is not started, nor said to fail.
    const choice = this.choice;
    const left = () => this.closed || choice !== this.choice;
    const { renewing } = this;
    this.renewing = false;
    const wanted = this.wanted(record);
    const { machine } = this.deps;
    let use: Use | undefined;
    try {
      const { harness } = record;
      const program =
        harness === undefined
          ? undefined
          : await harnesses.program(
              harness,
              accountEnv(env, machine, wanted),
              project.root,
              record.command,
            );
      if (left()) return false;
      if (harness === undefined || program === undefined) throw new HarnessError('not-found');
      // After the sync of the one let go. The sync is not cut short by a person who goes by hand:
      // it ends by itself, and lets the account go then.
      const opening = this.ending.then(() => openAccount(env, machine, project, wanted, program));
      use = await this.unlessLeft(opening);
      if (use === undefined || left()) {
        // One that did not open holds nothing.
        this.ending = opening.then(
          (each) => each.end().catch(endFailed),
          () => {},
        );
        return false;
      }
      const rules = this.rulesOf(name, wanted.id);
      // A resumed session may keep the rules it began with (Claude Code does).
      const resume = !renewing && record.rules === rules ? record.session : undefined;
      const connection: HarnessConnection = program.connect({
        command: program.command,
        prefix: program.prefix,
        ...(program.args === undefined ? {} : { args: program.args }),
        cwd: project.root,
        // Pinned: it, and what it launches, write in no other project.
        env: { ...heldEnv(use.env, this.heldBin()), [PIN_ENV]: project.identity.id },
        instructions: this.deps.instructions(name).text,
        allowed: ALLOWED,
        writable: [oteaHome(env)],
        lang: projectLanguage(project, env),
        ...(record.model === undefined ? {} : { model: record.model }),
        ...(record.effort === undefined ? {} : { effort: record.effort }),
        ...(record.permission === undefined ? {} : { permission: record.permission }),
        ...(resume === undefined ? {} : { resume }),
        ...(record.start === undefined ? {} : { start: record.start }),
        onEvent: (event) => this.event(connection, event),
      });
      this.starting = connection;
      const began = await connection.start();
      // The account is held by the program too: were this server killed, it still runs in it.
      await use.child(began.pid);
      // It asked the person before, and this version has no way to: it is not left to run without.
      const strict = record.permission === 'ask' || record.permission === 'edits';
      if (strict && began.permission === undefined)
        throw new HarnessError(
          'permission',
          `it no longer has the permission '${record.permission}'`,
        );
      // Before anything is handed to it, and with nothing awaited from here to when it is held.
      const chosen = await this.asChosen(connection, record, began);
      this.starting = undefined;
      // Switched away or closing while it started.
      if (left() || linkRecord(this.db).mode !== 'direct') {
        await connection.close();
        this.endUse(use);
        return false;
      }
      this.connection = connection;
      this.program = began.pid;
      this.account = { ...wanted, use };
      this.fresh = !began.resumed;
      this.below.clear();
      // A resumed session has had the talk; a new one has had nothing.
      if (!began.resumed) {
        this.session = newSession();
        noteRulesTold(this.deps.project, 'held', '');
        // A new session has no turn of its own to go on with, nor was cut.
        if (this.resume === 'own') this.resume = undefined;
        this.wentFirst = false;
      } else {
        // Resumed after Otea started again, it remembers what it was told: only the stamp is kept.
        const rules = this.session.rules ?? rulesTold(this.deps.project, 'held');
        Object.assign(this.session, { past: true, listed: true, rules });
      }
      const started = this.startOf(began.pid);
      noteHeldProgram(
        this.db,
        name,
        {
          pid: began.pid,
          started,
          resumed: began.resumed,
          why: renewing ? 'idle' : wanted.inPlay ? 'account' : undefined,
        },
        this.clock,
      );
      // The session before a new one begun for idleness, or where accounts are in play, is kept
      // until this one does something: one that never did is begun again, with the talk before.
      // One just begun for an account is not begun again for the idle hour before it.
      const kept = (renewing || (wanted.inPlay && !began.resumed)) && record.session !== undefined;
      changeLink(this.db, {
        ...(kept
          ? {
              renewedAt: this.clock(),
              earlier: { session: record.session as string, rules: record.rules },
            }
          : began.resumed
            ? {}
            : { earlier: null }),
        session: began.session ?? null,
        rules,
        version: began.version ?? program.version ?? null,
        offers: {
          models: began.models,
          permissions: began.permissions,
          ...(began.plan === undefined ? {} : { planName: began.plan }),
        },
        model: chosen.model ?? null,
        effort: chosen.effort ?? null,
        // What runs, not what was asked: one with no modes (OpenCode) says none.
        permission: chosen.permission ?? null,
        program: { pid: began.pid, started: started === undefined ? null : String(started) },
        state: 'ready',
      });
      this.declareHeld(name);
      this.lastUse = this.now();
      this.deps.changed();
      this.usage();
      this.noteHeld();
      this.quickCheck(harness, program.version ?? began.version, use.env);
      return true;
    } catch (caught) {
      const half = this.starting;
      this.starting = undefined;
      await half?.close().catch(() => {});
      if (use) this.endUse(use);
      if (left()) return false;
      // Another sync holds the account's folders, which ends by itself; or another account was
      // chosen while this one was failing, whose trouble is nobody's now. Tried again.
      const busy = caught instanceof AccountBusy;
      if (busy || this.wanted().id !== wanted.id) {
        if (busy) console.error(`otea: the account "${wanted.name}" waits: ${caught.said}`);
        this.renewing = renewing;
        this.setState('resting');
        this.restarting = true;
        // A lock is looked at again at the next tick, never at once.
        if (!busy) void this.look();
        return false;
      }
      // The new one could not begin: the session kept is taken up, and no other is tried for an hour.
      if (renewing) {
        changeLink(this.db, { renewedAt: this.clock() });
        return this.start(name);
      }
      const error =
        caught instanceof HarnessError && caught.kind === 'signed-out' && wanted.id !== null
          ? signedOut(wanted.name)
          : caught;
      await this.fail(
        error instanceof HarnessError ? error.kind : 'protocol',
        error instanceof HarnessError ? error.said : String(error),
      );
      return false;
    }
  }

  // What it runs with. What the person chose while it started, or what it took looser than the
  // record says, is set on it now: a stored permission is never written back looser.
  private async asChosen(connection: HarnessConnection, asked: LinkRecord, began: Began) {
    const got: {
      model: string | undefined;
      effort: string | undefined;
      permission: Permission | undefined;
    } = {
      model: began.model ?? asked.model,
      effort: began.effort ?? asked.effort,
      permission: began.permission,
    };
    let known = asked;
    for (;;) {
      const now = linkRecord(this.db);
      const looser =
        now.permission !== undefined &&
        got.permission !== undefined &&
        PERMISSIONS.indexOf(got.permission) > PERMISSIONS.indexOf(now.permission);
      const model = now.model !== known.model ? now.model : undefined;
      const effort = now.effort !== known.effort ? now.effort : undefined;
      const permission = now.permission !== known.permission || looser ? now.permission : undefined;
      if (model === undefined && effort === undefined && permission === undefined) return got;
      known = now;
      if (model !== undefined) {
        await connection.setModel(model);
        got.model = model;
        got.effort = now.effort;
      }
      if (effort !== undefined) {
        await connection.setEffort(effort);
        got.effort = effort;
      }
      if (permission !== undefined) {
        await connection.setPermission(permission);
        got.permission = permission;
      }
    }
  }

  // The contract check that costs nothing: when the person connects it, and once for each version
  // installed here. A full check of the same version says more and is kept.
  private quickCheck(
    harness: HarnessId,
    version: string | undefined,
    env: NodeJS.ProcessEnv,
  ): void {
    const { machine, harnesses } = this.deps;
    const last = storedCheck(machine, harness);
    const fresh = version !== undefined && last?.version === version;
    const asked = this.recheck;
    this.recheck = false;
    if (fresh && (!asked || last.kind === 'full')) return;
    if (version === undefined && !asked) return;
    const { command } = linkRecord(this.db);
    const check = (env: NodeJS.ProcessEnv) =>
      harnesses.check({ harness, kind: 'quick', command, env, root: this.deps.project.root });
    // In an added account it holds the account itself: it goes on when the program is let go.
    const account = this.account;
    const run = async () => {
      if (!account || account.id === null) return check(env);
      const use = await this.accountFor(account.name);
      try {
        return await check(use.env);
      } finally {
        await use.end();
      }
    };
    run()
      .then((check) => {
        if (!this.closed) storeCheck(machine, harness, check);
      })
      // A check that could not run says nothing: it is tried again at the next start.
      .catch(() => {});
  }

  // Composes what a wake says and hands it over; only then is anything marked read. False when
  // there was nothing left to say of it.
  private take(name: string, wake: AssistantWake): boolean {
    const { listed } = this.session;
    const person = wake.kind === 'person_message';
    const turn = composeTurn(this.deps.project, {
      name,
      wake,
      dropped: this.dropped,
      session: this.session,
      again: this.wasCut(wake),
      wentFirst: person && this.wentFirst,
      unfinished: this.unfinished,
    });
    // Its message was taken back, or could not be read: not held, so it holds up nothing after it.
    // What is still unread comes again with a later look.
    if (turn === undefined) {
      this.held = undefined;
      return false;
    }
    if (!this.hand(turn, turn.text)) return true;
    const key = wakeKey(wake);
    const before = this.again.get(key);
    this.again.set(key, { times: (before?.times ?? 0) + 1, at: this.now() });
    if (this.running) Object.assign(this.running, { before, listed });
    this.unfinished = false;
    if (person) {
      this.wentFirst = false;
      heardAfter(this.deps.project, this.clock);
    } else for (const news of wakeNews(wake)) this.cutNews.delete(news);
    this.deps.changed();
    return true;
  }

  private hand(
    turn: Turn | undefined,
    text: string,
    greeting = false,
    rules = turn?.told.rules,
  ): boolean {
    const connection = this.connection;
    if (!connection) return false;
    this.begin(turn, greeting);
    try {
      connection.send(text, turn?.pictures ?? []);
      if (this.running) Object.assign(this.running, { sent: true, rules });
    } catch (error) {
      this.finish(null, false);
      // A program that had just gone says so itself, and is started again.
      if (!(error instanceof HarnessError)) void this.fail('protocol', String(error));
      return false;
    }
    this.held = undefined;
    this.greeted = true;
    this.dropped = [];
    this.session.past = true;
    if (turn) this.session.listed = true;
    for (const id of turn?.told.seen ?? []) this.session.seen.add(id);
    this.session.topics = turn?.told.topics ?? this.session.topics;
    return true;
  }

  private toldRules(stamp: string): void {
    if (stamp !== this.session.rules) noteRulesTold(this.deps.project, 'held', stamp);
    this.session.rules = stamp;
  }

  private begin(turn: Turn | undefined, greeting = false): void {
    this.turns += 1;
    const live: LiveTurn = {
      id: `${this.pid}-${this.turns}`,
      answers: turn?.answers ?? [],
      since: this.clock(),
      text: '',
    };
    const after = selectLastMessageId(this.db);
    this.running = {
      turn,
      live,
      words: new TurnWords(),
      stopped: false,
      after,
      tools: new Set(),
      ran: false,
      failed: false,
      cut: false,
      greeting,
      renewal: linkRecord(this.db).earlier !== undefined,
      sent: false,
      listed: this.session.listed,
    };
    this.lastUse = this.now();
    this.activeAt = this.now();
    changeLink(this.db, { state: 'working', activeAt: this.clock() });
    this.emit({ type: 'begun', turn: { ...live } });
    this.deps.changed();
  }

  // The turn is over: told to the pages with the message it left, if any.
  private finish(message: number | null, stopped: boolean): void {
    const running = this.running;
    this.running = undefined;
    this.later = false;
    this.wait = this.newWait();
    this.lastUse = this.now();
    if (!running) return;
    this.measured(running);
    // The pause before the same wake again counts from the end of its turn: one stopped is never
    // handed over at once.
    const handed = running.turn && this.again.get(wakeKey(running.turn.wake));
    if (handed) handed.at = this.now();
    if (running.cut) this.takeBack(running);
    this.emit({
      type: 'done',
      turn: running.live.id,
      message,
      ...(stopped ? { stopped: true } : {}),
    });
  }

  // What the turn cost, kept in numbers however it ended. A record that fails stops nothing.
  private measured({ sent, usage }: Running): void {
    if (!sent || !this.db.isOpen) return;
    try {
      recordTurn(this.db, this.clock(), usage);
      if (!this.fresh || usage?.calls === undefined) return;
      this.fresh = false;
      if (usage.first !== undefined) changeLink(this.db, { start: usage.first });
    } catch (error) {
      console.error('otea: the cost of a turn could not be kept:', error);
    }
  }

  private write(text: string): void {
    const running = this.running;
    if (!running || text === '') return;
    running.live.text += text;
    if (running.words.line === undefined) delete running.live.line;
    this.emit({ type: 'text', turn: running.live.id, text });
  }

  // The words as they are now: the line said before a command left them, or is back.
  private aside(): void {
    const running = this.running;
    if (!running) return;
    const { line, shown } = running.words;
    running.live.text = shown;
    if (line === undefined) delete running.live.line;
    else running.live.line = line;
    this.emit({
      type: 'aside',
      turn: running.live.id,
      text: shown,
      ...(line === undefined ? {} : { line }),
    });
  }

  private closeBlock(command: boolean): void {
    const running = this.running;
    if (!running) return;
    const { rest, aside } = running.words.close(command);
    if (aside) this.aside();
    else this.write(rest);
  }

  private doing(what: string | null): void {
    const running = this.running;
    if (!running) return;
    if (what === null) delete running.live.doing;
    else running.live.doing = what;
    this.emit({ type: 'doing', turn: running.live.id, doing: what });
  }

  private event(from: HarnessConnection, event: HarnessEvent): void {
    // A program that was let go says nothing any more.
    if (this.closed || (from !== this.connection && from !== this.starting)) return;
    if (from === this.connection && !this.holds()) {
      void this.abandon();
      return;
    }
    if (event.type === 'ended') {
      if (from === this.connection && this.running && event.usage) this.running.usage = event.usage;
      void this.queue(() => this.ended(from, event.kind, event.said));
      return;
    }
    if (from !== this.connection) return;
    const running = this.running;
    // The desk judges quiet by the last sign of work.
    if (running && this.now() - this.activeAt >= ACTIVE_EVERY_MS) {
      this.activeAt = this.now();
      changeLink(this.db, { activeAt: this.clock() });
      this.deps.changed();
    }
    switch (event.type) {
      case 'own-turn':
        if (!running) {
          this.begin(undefined);
          // The program runs it already.
          if (this.running) (this.running as Running).sent = true;
        }
        this.letGo();
        return;
      case 'block':
        this.closeBlock(false);
        return;
      case 'text':
        if (running) this.write(running.words.push(event.text));
        return;
      case 'tool':
        // It acts: a new session is the assistant's from here, whatever becomes of the turn.
        commitRenewal(this.db);
        if (running) {
          running.tools.add(event.id);
          running.ran = true;
        }
        this.closeBlock(true);
        this.doing(event.what);
        return;
      case 'tool-done':
        running?.tools.delete(event.id);
        if (running) running.failed = event.failed;
        this.doing(null);
        this.letGo();
        return;
      case 'ask':
        commitRenewal(this.db);
        this.asks.set(event.id, {
          id: randomUUID(),
          what: event.what,
          ...(event.why === undefined ? {} : { why: event.why }),
          since: this.clock(),
        });
        this.asked();
        return;
      case 'ask-gone':
        if (this.asks.delete(event.id)) this.asked();
        this.letGo();
        return;
      case 'done':
        // Recorded now, before anything else the program may say.
        this.done(event);
        void this.look();
        return;
    }
  }

  private done(event: Extract<HarnessEvent, { type: 'done' }>): void {
    const running = this.running;
    if (!running) return;
    running.usage = event.usage;
    if (event.failed) {
      void this.fail(event.failed.kind, event.failed.said);
      return;
    }
    // A new session that ended a turn is the assistant's now.
    commitRenewal(this.db);
    // The program has had what it was handed: only now is it told. A turn that failed, or a program
    // that died first, is handed the rules again.
    if (running.rules !== undefined) this.toldRules(running.rules);
    // It finished before it could be let go: its answer is whole and is kept.
    if (!event.stopped || running.stopped) running.cut = false;
    if (running.cut) {
      // Half an answer is never kept: it is written again when the news is handed again.
      this.finish(null, false);
      changeLink(this.db, { state: 'ready', activeAt: this.clock() });
      this.deps.changed();
      return;
    }
    if (running.live.answers.length === 0) this.cutsInRow = 0;
    // A program that hands its words only at the end.
    if (!running.words.heard && event.text !== '') this.write(running.words.push(event.text));
    const { rest, text } = running.words.end();
    this.write(rest);
    const stopped = event.stopped || running.stopped;
    const start = running.turn?.wake.start !== undefined;
    let recorded: Recorded;
    try {
      recorded = this.keep(running, text, stopped);
    } catch (error) {
      // Its words could not be kept: a turn that failed, and what it was handed stays unread.
      void this.fail('protocol', error instanceof Error ? error.message : String(error));
      return;
    }
    this.dropped = recorded.dropped;
    const answered = running.turn?.wake;
    for (const news of answered ? wakeNews(answered) : []) this.ranNews.delete(news);
    if (recorded.message !== null) this.session.seen.add(recorded.message);
    this.giveBack(recorded);
    // A start ended: it said words, or said nothing after a command that worked or `@otea
    // nothing`. Any other way it stays owed (app/assistant.ts, askStart). Where some of it was
    // told back, its words are about that and say nothing of the start.
    const said = recorded.message !== null && !running.turn?.wake.startRefused;
    const quiet = !running.failed && (running.ran || splitAnswer(text).lines.nothing);
    if (start && running.turn && !stopped && (said || quiet))
      closeStart(this.db, running.turn.wake, said, this.clock);
    this.finish(recorded.message, stopped);
    if (recorded.silent) {
      void this.fail('silent');
      return;
    }
    // Asked by the answer just kept, handed by the look that follows. Not from the start itself,
    // which would ask for itself again, nor from an answer they stopped.
    if (!start && !stopped) this.wantStart(recorded.start);
    changeLink(this.db, { state: 'ready', activeAt: this.clock() });
    this.deps.changed();
    this.usage();
  }

  // The line said before a command is in what was recorded: the page has it among the words again.
  private giveBack(recorded: { aside?: true }): void {
    if (!recorded.aside) return;
    this.running?.words.restore();
    this.aside();
  }

  // Records what it answered, and only then marks read what it was handed.
  private keep({ turn, live, after, words }: Running, text: string, stopped: boolean): Recorded {
    const { project } = this.deps;
    const name = assistantName(this.db);
    if (name === undefined) return { message: null, silent: false, dropped: [] };
    // Read when it was handed: what it told the person since settles only what was there then.
    if (turn) noteAssistantRead(this.db, name, [...turn.items, ...turn.read], () => live.since);
    const recorded = recordAnswer(project, {
      name,
      wake: turn?.wake ?? { kind: 'landed', text: '' },
      answers: turn?.answers ?? [],
      text,
      // A start says nothing when it went well: the line before its command is not an answer.
      aside: turn?.wake.start ? undefined : words.line,
      stopped,
      after,
    });
    if (!recorded.silent && turn?.commit) commitRead(project, turn.commit, this.clock);
    return recorded;
  }

  // Nothing more is tried until the person says: what waits is kept.
  // A turn that did not finish, in a new session that had done something: it is not given up for
  // the old one, and what is handed again says it may be done in part.
  private noteUnfinished(): void {
    if (this.running?.renewal && linkRecord(this.db).earlier === undefined) this.unfinished = true;
  }

  private async fail(kind: LinkFailureKind, said?: string): Promise<void> {
    // An added account that says nobody is signed in is said by its name.
    if (kind === 'signed-out' && this.account && this.account.id !== null) {
      const gone = signedOut(this.account.name);
      return this.fail(gone.kind, gone.said);
    }
    this.noteUnfinished();
    this.finish(null, false);
    changeLink(this.db, {
      state: 'failed',
      failure: { kind, at: this.clock(), ...(said === undefined ? {} : { said }) },
      // What it offered before is not to be picked: with it, it would run without asking.
      ...(kind === 'permission' ? { offers: null } : {}),
    });
    this.deps.changed();
    await this.release();
  }

  // Lets the program go, keeping what resumes its session.
  private async release(): Promise<void> {
    const connection = this.connection;
    const program = this.program;
    const account = this.account;
    this.connection = undefined;
    this.program = undefined;
    this.account = undefined;
    this.windows = [];
    this.usedAt = 0;
    // What the program asked goes with it.
    this.asks.clear();
    changeLink(this.db, { asks: [] });
    // A new session that did nothing is left for the one before it, which was told none of what
    // the new one was.
    if (revertRenewal(this.db)) {
      this.session = newSession();
      noteRulesTold(this.deps.project, 'held', '');
    }
    if (program !== undefined) {
      endProcess(this.db, program);
      changeLink(this.db, { program: null });
    }
    // Closing ends the program and what it started at once (src/harness/line-process.ts, which also
    // ends it when this process ends by itself).
    await connection?.close().catch(() => {});
    // Synced once nothing runs in it.
    if (account) this.endUse(account.use);
  }

  private async rest(): Promise<void> {
    if (!this.connection || this.running) return;
    await this.release();
    this.setState('resting');
  }

  private async ended(
    from: HarnessConnection,
    kind: LinkFailureKind,
    said: string | undefined,
  ): Promise<void> {
    if (from !== this.connection) return;
    const again =
      this.restartedAt === undefined || this.now() - this.restartedAt >= RESTART_WINDOW_MS;
    if (!again) {
      await this.fail(kind === 'ended' ? 'ended' : kind, said);
      return;
    }
    this.restartedAt = this.now();
    // What the turn in hand was for is still owed, and the next look brings it again.
    this.noteUnfinished();
    this.finish(null, false);
    await this.release();
    this.setState('resting');
    this.restarting = true;
    void this.look();
  }

  // What it had written of an answer when the person chose another way: said, as at a stop. It answers
  // nothing: the message is owed whole to whoever comes next.
  private keepHalf(): number | null {
    const running = this.running;
    const name = assistantName(this.db);
    if (!running || running.cut || name === undefined) return null;
    const { rest, text } = running.words.end();
    this.write(rest);
    if (text === '' && running.words.line === undefined) return null;
    try {
      const recorded = recordAnswer(this.deps.project, {
        name,
        wake: { kind: 'landed', text: '' },
        answers: [],
        text,
        aside: running.words.line,
        stopped: true,
        after: running.after,
      });
      this.giveBack(recorded);
      return recorded.message;
    } catch (error) {
      console.error('otea: the half of an answer could not be kept:', error);
      return null;
    }
  }

  // Closes the program and clears what was said of it, keeping the person's choices.
  private async drop(): Promise<void> {
    const half = this.keepHalf();
    this.finish(half, half !== null);
    this.held = undefined;
    this.forgetCuts();
    this.restarting = false;
    this.restartedAt = undefined;
    await this.release();
  }

  private forgetCuts(): void {
    this.resume = undefined;
    this.cutsInRow = 0;
    this.cutNews.clear();
    this.ranNews.clear();
    this.wentFirst = false;
    this.unfinished = false;
    this.toStart.clear();
  }

  // ---- what the person does ----

  private accountView(): AssistantLink['account'] {
    const wanted = this.wanted();
    if (!wanted.inPlay) return undefined;
    const name = this.account?.name ?? wanted.name;
    const running = this.connection ? { running: true as const } : {};
    if (!this.moved()) return { name, ...running };
    // The same account from another folder: there is no other to name, and it does not work in it yet.
    if (this.elsewhereFirst()) return { name, ...this.waitingFor() };
    return { name, next: wanted.name, ...running, ...this.waitingFor() };
  }

  // What another program of Claude Code started to try it (a check, a look at what is installed)
  // runs with: the account asked about, else the chosen one.
  private wantedFor(name?: string): Wanted {
    const { machine, project } = this.deps;
    return name === undefined ? wantedAccount(machine, project) : accountNamed(machine, name);
  }

  envFor(name?: string): NodeJS.ProcessEnv {
    return accountEnv(this.deps.env, this.deps.machine, this.wantedFor(name));
  }

  // The same, for a program that runs in the account: synced before it and after `end`.
  async accountFor(name?: string): Promise<Use & { name: string; added: boolean }> {
    const { project, env, machine, harnesses } = this.deps;
    const wanted = this.wantedFor(name);
    const about = { name: wanted.name, added: wanted.id !== null };
    const program = wanted.inPlay
      ? await harnesses.program('claude', this.envFor(name), project.root)
      : undefined;
    if (!program) return { env, child: async () => {}, end: async () => {}, ...about };
    return { ...(await openAccount(env, machine, project, wanted, program)), ...about };
  }

  // The person adds an account on the signed-in desk. The sign-in is the program's own, in their
  // terminal: this makes only the folder.
  async addAccount(name: string): Promise<void> {
    const { project, env } = this.deps;
    assertCanAdd(this.deps.platform);
    const launch = await this.claudeProgram();
    if (!launch)
      throw new OteaError(
        'not_found',
        'Claude Code is not found on this computer (claude on PATH)',
      );
    const { account, synced } = await addAccount(env, project.root, undefined, launch, name);
    this.signIns.clear();
    // The program that runs is the first account's: its quota is kept from now on, and said at once.
    this.usedAt = 0;
    this.usage();
    this.deps.changed();
    if (!synced.ok)
      throw new OteaError(
        'invalid_draft',
        `"${account.name}" was added, and is not ready: ${synced.problems.map(({ item, message }) => `${item}: ${message}`).join('; ')}`,
      );
    void this.look();
  }

  // And removes one, never while the assistant of this project is set to it or anything runs in it.
  async removeAccount(name: string): Promise<void> {
    const { env, machine, project } = this.deps;
    if (name.toLowerCase() === FIRST_NAME)
      throw new OteaError(
        'forbidden',
        `"${FIRST_NAME}" is your own configuration folder: Otea never removes it`,
      );
    const account = findAccount(env, name);
    const record = linkRecord(this.db);
    // By hand, or in another agent, nothing of Otea's runs in it: only a program still running
    // holds it (below), and the choice goes with it.
    const direct = record.mode === 'direct' && record.harness === 'claude';
    const uses = () =>
      wantedAccount(machine, project).id === account.id || this.account?.id === account.id;
    if (direct && uses())
      throw new OteaError(
        'in_use',
        `The assistant of this project uses "${account.name}": choose another account for it first. Nothing was removed`,
      );
    assertNoProjectChose(env, machine, account, { except: project.identity.id });
    // The sync of a program just let go holds the account a moment.
    await this.ending;
    const first = firstIn(machine, env);
    const running = await runningIn(pathsOf(env, first, account.id).account);
    if (running !== undefined)
      throw new OteaError(
        'in_use',
        `A program is running in "${account.name}" (process ${running}): end it, then remove the account. Nothing was removed`,
      );
    const removed = await removeAccount(env, first, await this.claudeProgram(), account);
    if (removed.removed && wantedAccount(machine, project).id === account.id)
      forgetAccountChoice(machine, project);
    this.signIns.clear();
    this.deps.changed();
    if (!removed.removed)
      throw new OteaError(
        'in_use',
        `"${account.name}" was not removed: ${removed.problems.map(({ item, message }) => `${item}: ${message}`).join('; ')}`,
      );
  }

  private claudeProgram() {
    const { env, harnesses, project } = this.deps;
    return harnesses.program('claude', env, project.root);
  }

  // The accounts of Claude Code, the chosen one, the one the program runs in, and what a change
  // waits for.
  async accounts(signing?: string): Promise<AssistantAccounts> {
    const { project, env, machine, harnesses } = this.deps;
    const wanted = wantedAccount(machine, project);
    const launch = await harnesses.program(
      'claude',
      accountEnv(env, machine, wanted),
      project.root,
    );
    // The program is asked who is signed in only where accounts are in use: with one added, and
    // never for a project whose assistant is another agent.
    const { harness } = linkRecord(this.db);
    const asks =
      selectAccounts(machine).some((each) => each.harness === 'claude') &&
      (harness === undefined || harness === null || harness === 'claude');
    const listed = await listAssistantAccounts(
      env,
      machine,
      project,
      async (first, folder, name) =>
        launch && asks
          ? this.signIn(launch, first, folder, name.toLowerCase() === signing?.toLowerCase())
          : undefined,
    );
    // Where each process runs is looked at, so a choice is made knowing the number.
    if (this.connection) await this.lookBelow();
    const work = this.connection ? this.said(this.atWork()) : undefined;
    return {
      ...listed,
      available: launch !== undefined,
      ...((this.deps.platform ?? process.platform) === 'darwin' ? { macos: true as const } : {}),
      ...(this.account && !this.elsewhereFirst() ? { running: this.account.name } : {}),
      ...(work ? { atWork: work } : {}),
      ...(this.moved() ? { waiting: this.waitingFor() } : {}),
    };
  }

  // The person chose the account of the assistant, on the signed-in desk: applied at the next calm
  // moment, as one recorded by their terminal is.
  async chooseAccount(name: string, endAgents?: number | 'all'): Promise<void> {
    this.mustHold();
    // One nobody is signed in to is refused before anything is closed for it; the one the program
    // runs in is not asked about again.
    const target = accountNamed(this.deps.machine, name);
    const held = this.account !== undefined && this.account.id === target.id;
    if (target.id !== null && !held && (await this.signedOutOf(target, true)))
      throw new OteaError(
        'forbidden',
        `Nobody is signed in to the account "${target.name}": run otea accounts sign-in ${target.name}`,
      );
    const failed = linkRecord(this.db).state === 'failed';
    chooseAccount(this.deps.env, this.deps.machine, this.deps.project, name, endAgents);
    if (failed) {
      this.restartedAt = undefined;
      this.again.clear();
      this.wait = this.newWait();
      this.restarting = true;
    }
    this.deps.changed();
    void this.look();
  }

  view(): AssistantLink {
    const account = this.accountView();
    return linkView(linkRecord(this.db), rememberedHarness(this.deps.machine), {
      ...(account ? { account } : {}),
      windows: this.windows,
      // Read as every surface reads them, so also those another server holds.
      asks: waitingAsks(this.db, this.clock, this.alive),
      later: this.later,
      workers: this.workers(),
      elsewhere: this.elsewhere(),
      renewed: selectRenewals(this.db).length > 0,
    });
  }

  // The person chooses how it is connected. Directly: the post goes to Otea. By hand: the program is
  // closed and the post is free for the next pasted session.
  // One at a time, in the order asked: each closes a program, so a later one must not be overtaken.
  switchTo(mode: LinkMode, harness?: unknown, command?: string): Promise<AssistantLink> {
    const done = this.switching.then(() => this.switchNow(mode, harness, command));
    this.switching = done.catch(() => {});
    return done;
  }

  private async switchNow(
    mode: LinkMode,
    harness: unknown,
    command: string | undefined,
  ): Promise<AssistantLink> {
    this.mustHold();
    // One that is starting is not waited for: it may take its whole limit to fail.
    this.choice += 1;
    this.interrupt?.();
    void this.starting?.close().catch(() => {});
    const before = linkRecord(this.db);
    const { machine, project } = this.deps;
    const kept = directChoice(machine, project);
    if (mode === 'manual') {
      // From here on nothing starts for a database that says otherwise.
      if (kept) recordDirectChoice(machine, project, { ...kept, on: false });
      changeLink(this.db, { mode, state: null, failure: null });
      await this.queue(() => this.drop());
      if (before.mode === 'direct') releasePost(this.db, this.clock);
      changeLink(this.db, { server: null, program: null });
      this.deps.changed();
      return this.view();
    }
    const chosen = harness ?? before.harness ?? rememberedHarness(this.deps.machine);
    if (!isHarnessId(chosen))
      throw new OteaError('invalid_fields', 'Say which agent Otea is to start');
    const custom = command?.trim() || (chosen === 'custom' ? before.command : undefined);
    if (chosen === 'custom' && !custom)
      throw new OteaError('invalid_fields', 'Another agent needs the command that starts it');
    const other = chosen !== before.harness || (chosen === 'custom' && custom !== before.command);
    await this.queue(() => this.drop());
    this.again.clear();
    this.recheck = true;
    rememberHarness(this.deps.machine, chosen);
    const started = chosen === 'custom' ? (custom ?? null) : null;
    // The person's act on this computer: without it what the database says starts nothing.
    const same = kept?.harness === chosen && kept.command === started;
    const permission = same ? kept.permission : null;
    recordDirectChoice(machine, project, {
      harness: chosen,
      command: started,
      permission,
      on: true,
    });
    joinTransaction(this.db, () => {
      changeLink(this.db, {
        mode,
        harness: chosen,
        command: started,
        // Whatever a connection nobody chose here had noted is not this one's.
        ...(before.mode === 'direct' ? {} : { server: null, program: null }),
        // Another agent's session, models and permissions mean nothing to this one.
        ...(other
          ? {
              session: null,
              rules: null,
              version: null,
              offers: null,
              model: null,
              effort: null,
              permission: null,
              start: null,
              earlier: null,
              renewedAt: null,
            }
          : {}),
        state: 'resting',
        failure: null,
      });
      if (before.mode !== 'direct') holdPost(this.db, this.clock);
    });
    this.wait = this.newWait();
    this.lastUse = this.now();
    this.claim();
    // Started now, with nothing to hand over too: what the page says next is whether it works.
    this.restarting = true;
    this.restartedAt = undefined;
    changeLink(this.db, { state: 'starting' });
    this.deps.changed();
    void this.look();
    return this.view();
  }

  private direct(): void {
    if (linkRecord(this.db).mode !== 'direct')
      throw new OteaError('not_found', 'The assistant is connected by hand');
  }

  async set(change: {
    model?: string;
    effort?: string;
    permission?: Permission;
    renew?: boolean;
  }): Promise<AssistantLink> {
    this.direct();
    this.mustHold();
    const record = linkRecord(this.db);
    const { offers } = record;
    const model = offers?.models.find(({ id }) => id === (change.model ?? record.model));
    if (change.model !== undefined && offers && offers.models.length > 0 && !model)
      throw new OteaError('invalid_fields', `This agent offers no model ${change.model}`);
    if (change.effort !== undefined && model && !model.efforts.includes(change.effort))
      throw new OteaError('invalid_fields', `${model.name} takes no effort ${change.effort}`);
    if (
      change.permission !== undefined &&
      offers &&
      !offers.permissions.includes(change.permission)
    )
      throw new OteaError('invalid_fields', `This agent has no permission ${change.permission}`);
    const connection = this.connection;
    try {
      if (change.model !== undefined) await connection?.setModel(change.model);
      if (change.effort !== undefined) await connection?.setEffort(change.effort);
      if (change.permission !== undefined) {
        const holds = await connection?.setPermission(change.permission);
        this.later = holds === 'next' && this.running !== undefined;
      }
    } catch (error) {
      throw new OteaError(
        'invalid_fields',
        `The agent did not take it: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    if (change.permission !== undefined) {
      const kept = directChoice(this.deps.machine, this.deps.project);
      const { permission } = change;
      if (kept) recordDirectChoice(this.deps.machine, this.deps.project, { ...kept, permission });
    }
    // An effort the model chosen does not take is not kept: the agent says its own at the next start.
    const lost =
      change.model !== undefined &&
      change.effort === undefined &&
      model !== undefined &&
      record.effort !== undefined &&
      !model.efforts.includes(record.effort);
    changeLink(this.db, { ...change, ...(lost ? { effort: null } : {}) });
    const name = assistantName(this.db);
    if (name !== undefined) this.declareHeld(name);
    this.deps.changed();
    return this.view();
  }

  // Tries again after a failure, with what waits owed afresh.
  retry(): AssistantLink {
    this.direct();
    this.mustHold();
    if (linkRecord(this.db).state === 'failed') {
      this.restartedAt = undefined;
      resetOwed(this.db);
      this.again.clear();
      this.wait = this.newWait();
      changeLink(this.db, { state: 'starting', failure: null });
      // Started even with nothing to hand over: the person asked to see whether it works.
      this.restarting = true;
      this.deps.changed();
    }
    void this.look();
    return this.view();
  }

  // `turn` is the one the page saw: one that arrives after it ended stops no later one.
  async stop(turn?: string): Promise<boolean> {
    this.mustHold();
    if (!this.running || !this.connection) return false;
    if (turn !== undefined && turn !== this.running.live.id) return false;
    this.running.stopped = true;
    // Their stop takes over a gentle one: what it wrote is kept, marked as stopped by them.
    this.running.cut = false;
    // What waits is denied by the connector, which says each is gone.
    await this.connection.stop();
    return true;
  }

  answer(id: string, yes: boolean): AssistantLink {
    this.mustHold();
    const own = [...this.asks].find(([, ask]) => ask.id === id)?.[0];
    if (!this.connection || own === undefined)
      throw new OteaError(
        'not_found',
        'That request is gone: it was already answered, or the turn ended',
      );
    this.asks.delete(own);
    this.connection.answer(own, yes);
    this.asked();
    return this.view();
  }

  // The requests that wait are kept with the link, so every reader of the database counts them.
  private asked(): void {
    changeLink(this.db, { asks: [...this.asks.values()] });
    this.deps.changed();
  }

  // The plan's windows, asked at most once a minute.
  usage(): void {
    const connection = this.connection;
    if (!connection || this.now() - this.usedAt < USAGE_EVERY_MS) return;
    this.usedAt = this.now();
    connection
      .usage()
      .then(({ windows }) => {
        if (connection !== this.connection) return;
        // What each account had left, and when it was read. Also of a program started before the
        // first account was added, which runs in the first one.
        if (this.account && this.wanted().inPlay && !this.elsewhereFirst())
          keepUsage(this.deps.machine, this.account.id, { at: this.clock(), windows });
        if (JSON.stringify(windows) === JSON.stringify(this.windows)) return;
        this.windows = windows;
        this.deps.changed();
      })
      .catch(() => {});
  }

  // ---- the live words ----

  // The listener gets what runs now first, then what happens; returns how to leave. A page listens
  // only while it is looked at, so one listening is a page open. `end` is called when there will be
  // nothing more: the project is let go of.
  subscribe(listener: (event: LiveEvent) => void, end: () => void = () => {}): () => void {
    listener({ type: 'now', turn: this.running ? { ...this.running.live } : null });
    this.listeners.set(listener, end);
    this.opened();
    return () => {
      // Idle is counted from the moment the last page left.
      if (this.listeners.delete(listener)) this.lastUse = this.now();
    };
  }

  private emit(event: LiveEvent): void {
    for (const listener of this.listeners.keys()) listener(event);
  }

  // ---- the end ----

  // The server ends: its program ends with it.
  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    this.finish(null, false);
    for (const end of [...this.listeners.values()]) end();
    this.listeners.clear();
    const starting = this.starting;
    this.starting = undefined;
    const held = this.holds();
    const released = held ? this.release() : this.abandon();
    if (held) changeLink(this.db, { server: null, program: null, state: 'resting' });
    endProcess(this.db, this.pid);
    this.interrupt?.();
    await Promise.all([released, starting?.close().catch(() => {})]);
    await this.ending;
  }
}
