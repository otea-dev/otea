import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import type { DatabaseSync } from 'node:sqlite';
import {
  type AgentStatus,
  agentStatus,
  isQuiet,
  LISTEN_WINDOW_MS,
  THERE_FOR_MS,
} from '../core/agent-status.ts';
import type { AgentRole } from '../core/assistant.ts';
import type { AgentChannel } from '../core/authority.ts';
import { OteaError } from '../core/errors.ts';
import { isAgentName } from '../core/item.ts';
import { activeLease, DEFAULT_LEASE_TTL_MS, leaseExpiry } from '../core/lease.ts';
import { pathKey } from '../core/path-key.ts';
import {
  clearStretchesFor,
  forgetSessions,
  insertAssistantSession,
  type SessionWhy,
  selectLastAssistantSession,
  selectRoles,
} from '../store/assistant.ts';
import { selectHeldPost } from '../store/assistant-link.ts';
import { resetOwed } from '../store/conversation.ts';
import { joinTransaction } from '../store/database.ts';
import {
  answeredSince,
  clearListening,
  clearWaiter,
  clearWaiting,
  deleteProcessBeat,
  findAgent,
  findProfile,
  forgetHarness,
  GONE_START,
  type ListenerProcesses,
  markItemWaiting,
  markListening,
  markWaiting,
  type NameOffer,
  type ProfileView,
  profileView,
  releasedSince,
  renewLease,
  saveHarness,
  saveMcpLoad,
  saveNameOffer,
  saveProcessBeat,
  saveProcessCall,
  saveProcessStart,
  saveProfile,
  selectAgents,
  selectEvents,
  selectHumanWaiters,
  selectItemWaiters,
  selectLastReleases,
  selectLatestStartBesides,
  selectLeases,
  selectListener,
  selectListenerProcesses,
  selectListening,
  selectMcpLoads,
  selectNameOffers,
  selectProcessBeats,
  selectProcessCalls,
  selectProfileChanges,
  selectWaiting,
  selectWaitScopes,
  takeLease,
  unconfirmProfile,
  upsertAgent,
} from '../store/queries.ts';
import { askingItems } from './asking.ts';
import { type Clock, systemClock } from './items.ts';
import {
  identityOf,
  processStart,
  processStartKnown,
  processStartNow,
  processStartSurely,
  psEnv,
  psProgram,
} from './process-start.ts';

// What an agent came through: an MCP client's clientInfo, or `cli` for the command line.
export type Harness = { name: string; version?: string | undefined };

export const CLI_HARNESS: Harness = { name: 'cli' };

// An agent seen acting, through a channel and maybe a known harness. `newSession`: the first time
// it is seen in a session (an MCP client initialized the server, or its first call there).
export type Sighting = {
  agent: string;
  channel: AgentChannel;
  harness?: Harness | undefined;
  newSession?: boolean;
  // The MCP server it is heard through (its process id), which keeps its name to itself.
  session?: number;
  // The harness process that started that server (the server's parent process id).
  launcher?: number;
  // The folder it works from: the command's working directory, or the one its MCP server runs in.
  folder?: string | undefined;
  // The command-line wait it is heard through (its process id), while that wait runs.
  waiter?: number;
  // A command it ran (not a listener's beat): when it last acted (P1-R3-8).
  call?: boolean;
  // The command was proven to come from the session noted for the agent's name (session guard:
  // bound), not from another shell under the same name, nor unverified. Only such a command keeps
  // the assistant «at work» (boundAt).
  bound?: boolean;
};

// Seen again after this long away, an agent connects anew (its connectedAt starts over).
export const LIVE_WINDOW_MS = 5 * 60_000;

// An agent counts as connected while it listens, or ran an otea command within LISTEN_WINDOW_MS: a
// listener (an open MCP server, a running otea wait) is heard every LISTEN_BEAT_MS, and counts as
// listening for LISTEN_WINDOW_MS after the last beat, so a closed session drops out within it. An
// agent working through the command line, between its commands, counts as connected too, never as
// listening: having run a command lately is no listening. A lease alone keeps no agent connected
// (P7-R3-10): after its session ended, it would stay «trabajando» until the lease ran out.
export const LISTEN_BEAT_MS = 60_000;
// The window is the core's, so the desk (ui/src/listening.ts) grants a holder the same moment.
export { LISTEN_WINDOW_MS };

// A sighting counts for this long: an agent seen, between its commands, counts as connected, and
// an ended subagent drops out soon after its last call (P1-11).
export const ACTIVE_WINDOW_MS = 90_000;

// Seen again within this, an agent's last-seen time is left as it is: an agent reading item after
// item writes once, not on every call (each write wakes the live UI).
export const SEEN_PRECISION_MS = 30_000;

// A command-line agent has no session Otea can see: back after this long away, it counts as a new
// one, and its profile stands unconfirmed until it declares it again.
export const CLI_SESSION_GAP_MS = 60 * 60_000;

// `profile`: what the agent declares it runs as (null before it declares one), `profileConfirmed`
// whether it declared it in its current session, `profileChangedAt` when its model or effort last
// changed (null while it never did).
export type AgentPresence = {
  name: string;
  harness: string | null;
  harnessVersion: string | null;
  connectedAt: string | null;
  holding: string[];
  lastSeen: string;
  // When it last ran an otea command, through the command line or MCP (null if never): a
  // listener's beat is none.
  actedAt: string | null;
  // When it last ran a command proven to come from the session noted for its name (null if never).
  boundAt: string | null;
  // When it was last heard listening (a beat of its wait or MCP server), null if never: beats come
  // oftener than a sighting is written.
  heardAt: string | null;
  // Connected: it listens, or ran an otea command within LISTEN_WINDOW_MS; never for a lease alone.
  live: boolean;
  // What it is doing now, the one word every surface uses (core/agent-status.ts).
  status: AgentStatus;
  // While the board reads it as working on what is known of its session alone and it gave no sign
  // for QUIET_AFTER_MS: when it last did (isQuiet); null otherwise, and while it announced a step.
  quietSince: string | null;
  // Every process it was heard listening through (its MCP server, its wait) has ended: it hears
  // nothing. Never for one heard through none, such as one at the command line. It does not say the
  // agent is gone: that is `ended`.
  sessionEnded: boolean;
  // Its session is known to be over, and it gave no sign since: its harness is gone with no listener
  // of it running, or it was last heard through a listener now gone and did nothing since, or it is
  // a subagent that finished. What it holds is held by nobody (leftAt, D-448242). Stricter than
  // `sessionEnded`, which a command-line agent that went on calling Otea after its wait ended also is.
  ended: boolean;
  // The session it runs under runs now and gave a sign within THERE_FOR_MS: whatever it holds, it
  // is at (a long step makes no otea call).
  there: boolean;
  // Heard listening within LISTEN_WINDOW_MS.
  listening: boolean;
  // Heard waiting in otea wait within LISTEN_WINDOW_MS: what the person does on the desk reaches
  // it. An agent idle in its chat with its MCP server open listens, but hears nothing. Never the
  // assistant: it waits for the person and for what the boards leave unheard, and is no listener
  // on the boards, so the desk and the notifier do not count it (`attending`).
  waiting: boolean;
  // Heard waiting in otea wait, whatever it waits for: `waiting`, or the assistant in its wait.
  attending: boolean;
  // The board its wait is for (otea wait --collection), null while it waits for any: a worker that
  // waits for one board is no listener, and no worker, of another (D-bbe4f3).
  waitsOn: string | null;
  // The one item its wait is for (otea wait <id>), null for any other wait: it hears that item and no
  // board, so no board counts it as a listener (listensFor).
  waitsItem: string | null;
  // Whether its wait is for the person's turn (otea wait --turn human): it hears the desk, and takes
  // no item an agent is to do.
  waitsForPerson: boolean;
  // The role it declared (otea profile --role), or null: an agent like any other.
  role: AgentRole | null;
  profile: ProfileView | null;
  profileConfirmed: boolean;
  profileChangedAt: string | null;
  // When it was last heard through Otea's MCP server (null if never), and whether it asked for that
  // connection (otea connect) and was never heard through it: its harness declined the server, or
  // it was never added.
  mcpAt: string | null;
  mcpMissing: boolean;
  // MCP as the desk tells it (P2S-R2-6, P6-R2-10): `missing` while it, or another agent of its
  // harness, asked for the server (otea connect) and that harness never loaded it since; `unused`
  // once the harness loaded it (or another agent of it was heard through it) while this agent
  // still works through the command line; null when nobody asked, or it was heard through it.
  mcp: 'missing' | 'unused' | null;
  // The folder it was last seen working from (null before any).
  folder: string | null;
};

// The harness an agent is known by after a sighting: an MCP client names itself and replaces what
// was known; the command line only fills a harness nobody named, so an MCP agent that also runs
// `otea` keeps its client's name.
function harnessAfter(
  known: { harness: string | null; harnessVersion: string | null } | undefined,
  { channel, harness }: Sighting,
): { harness: string | null; harnessVersion: string | null } {
  const given = harness ? { harness: harness.name, harnessVersion: harness.version ?? null } : null;
  if (channel === 'mcp' && given) return given;
  if (known?.harness) return { harness: known.harness, harnessVersion: known.harnessVersion };
  return given ?? { harness: null, harnessVersion: null };
}

// Records that an agent was seen now. Reading first keeps the many calls of a busy agent from
// taking the write lock: it writes only when the harness changed or the last sighting is older
// than SEEN_PRECISION_MS. Returns whether it wrote.
export function seeAgent(db: DatabaseSync, sighting: Sighting, now: Clock = systemClock): boolean {
  const at = now();
  const known = findAgent(db, sighting.agent);
  const away = known && Date.parse(at) - Date.parse(known.lastSeen) > CLI_SESSION_GAP_MS;
  // The held program's profile is Otea's own declaration: it stands while Otea holds the post.
  const anew = sighting.newSession || (sighting.channel === 'cli' && away);
  if (anew && !selectHeldPost(db, sighting.agent)) unconfirmProfile(db, sighting.agent);
  followClient(db, sighting, at);
  const next = harnessAfter(known, sighting);
  const fresh = known && Date.parse(at) - Date.parse(known.lastSeen) < SEEN_PRECISION_MS;
  const same =
    known && known.harness === next.harness && known.harnessVersion === next.harnessVersion;
  // It connects anew on its first sighting, in a new session, or back after it was away.
  const back = !known?.connectedAt || Date.parse(at) - Date.parse(known.lastSeen) > LIVE_WINDOW_MS;
  const connectedAt = sighting.newSession || back ? at : (known?.connectedAt ?? at);
  // Heard through the MCP server: its harness loaded Otea's server.
  const mcp = sighting.channel === 'mcp';
  const moved = sighting.folder !== undefined && sighting.folder !== known?.folder;
  // A command it ran is noted as an act, as precisely as a sighting; and always when it let go of
  // an item since the last one noted, for what it does after that (its wait, its next item) is what
  // says it did not finish (D-188b41).
  const acted =
    sighting.call === true &&
    (!known?.actedAt ||
      Date.parse(at) - Date.parse(known.actedAt) >= SEEN_PRECISION_MS ||
      releasedSince(db, sighting.agent, known.actedAt) ||
      // And when the person answered it meanwhile: its next command is the sign it read the answer.
      answeredSince(db, sighting.agent, known.actedAt));
  // A command proven to come from the agent's own session, as precisely as an act.
  const bound =
    sighting.call === true &&
    sighting.bound === true &&
    (!known?.boundAt || Date.parse(at) - Date.parse(known.boundAt) >= SEEN_PRECISION_MS);
  const unchanged =
    fresh && same && connectedAt === known?.connectedAt && !moved && !acted && !bound;
  if (unchanged && (!mcp || known?.mcpAt)) return false;
  upsertAgent(db, {
    name: sighting.agent,
    ...next,
    lastSeen: at,
    connectedAt,
    ...(mcp ? { mcpAt: at } : {}),
    ...(sighting.folder === undefined ? {} : { folder: sighting.folder }),
    ...(sighting.call ? { actedAt: at } : {}),
    ...(sighting.call && sighting.bound ? { boundAt: at } : {}),
  });
  return true;
}

// Hears an agent that listens now: sees it, and notes it listening. Returns when, for endListening.
// The listener it is heard through (its MCP server, its wait) is the process calling: it runs.
export function hearAgent(db: DatabaseSync, sighting: Sighting, now: Clock = systemClock): string {
  const at = now();
  seeAgent(db, sighting, () => at);
  markListening(db, sighting.agent, at, sighting.session, sighting.launcher, sighting.waiter);
  for (const pid of [sighting.session, sighting.waiter])
    if (pid !== undefined) beatProcess(db, pid, () => at);
  return at;
}

// The harness session a command-line agent's wait runs under (its process, above the shells that
// run its commands), for as long as that session lives: when it is gone the agent's session is over
// though no process of Otea's runs, which is what an assistant between two waits looks like.
export function noteHarness(
  db: DatabaseSync,
  agent: string,
  pid: number,
  now: Clock = systemClock,
  // A harness known by name (claude, codex...): the session itself, trusted at the first find.
  known = false,
  // When that process started (epoch ms), kept with its id.
  started?: number,
  alive: (pid: number) => boolean = processAlive,
  // The processes above this harness: the one noted among them is the session this harness is a
  // part of (a helper it started), so this wait is the session's, not another's.
  above: readonly number[] = [],
  // The noted harness the session guard judged, before this command left any sign under the name, to
  // be no session (its id runs as another process): it holds nothing.
  ended?: number,
): boolean {
  // Read and written under one lock: sessions that start together under one name (four waits at
  // once) must find one winner, not each its own turn at an empty binding.
  return joinTransaction(db, () => {
    // A name Otea holds is its own program's only, also while that one rests or has not started.
    const held = selectHeldPost(db, agent);
    if (held && held.program !== pid) return false;
    // The harness noted for a name that runs is not replaced by another's: a session that waits under
    // the name of another live one (an impersonator's first wait) leaves the binding as it is, and is
    // refused at its acts (cli/session-guard.ts). A new session takes over once that one is gone.
    // Says whether this harness is the one noted: false for the session that lost.
    const own = selectListenerProcesses(db).get(agent);
    const bound = own?.harness ?? null;
    // Noted and running is not enough: its id may run as another process (harnessHolds). So for
    // any name and any wait, a worker's too: an id that is no session holds nobody's name.
    if (
      bound !== null &&
      bound !== pid &&
      bound !== ended &&
      harnessHolds(db, bound, own?.harnessStarted ?? null, now, alive)
    ) {
      if (!above.includes(bound)) return false;
      beatProcess(db, bound, now);
      return true;
    }
    saveHarness(db, agent, pid, known, started);
    beatProcess(db, pid, now);
    // The assistant's session is another one: the messages the earlier sessions read and left
    // unanswered are owed to it again, however many times they were told (a session that never
    // declares the role again would otherwise find the returns used up).
    if (bound !== pid && selectRoles(db).get(agent) === 'assistant') {
      resetOwed(db);
      // And Talk says the role passed to it, unless it is the project's first or the same session.
      const last = selectLastAssistantSession(db);
      if (last !== pid) insertAssistantSession(db, pid, now());
    }
    return true;
  });
}

// An agent speaks again: the harness noted for it that ended means another session of it (the same
// name after a restart), so the old one no longer counts against it, and its next wait notes its
// own; one that runs is noted as running (HARNESS_BEAT_MS), at most every SEEN_PRECISION_MS.
// `anotherSession` false: what speaks is not shown to be another session, so an ended one stays noted.
export function forgetGoneHarness(
  db: DatabaseSync,
  agent: string,
  alive: (pid: number) => boolean = processAlive,
  now: Clock = systemClock,
  anotherSession = true,
): void {
  const harness = selectListenerProcesses(db).get(agent)?.harness ?? null;
  if (harness === null) return;
  if (!alive(harness)) {
    if (anotherSession) forgetHarness(db, agent, harness);
    return;
  }
  const beat = selectProcessBeats(db).get(harness);
  if (beat === undefined || Date.parse(now()) - Date.parse(beat) >= SEEN_PRECISION_MS) {
    beatProcess(db, harness, now);
  }
}

// A listener that ends (an MCP server whose client closed it, a wait whose session ended) stops
// counting its agent as listening at once, not a listening window later: unless another one heard
// the agent after its last beat (`heardAt`, what hearAgent returned). An MCP server that ends
// gives its `session`: the calls it served heard the agent after its beat, through it.
export function endListening(
  db: DatabaseSync,
  agent: string,
  heardAt: string,
  session?: number,
): void {
  clearListening(db, agent, heardAt, session);
}

// Whether a process still runs on this computer, where every MCP server of the project runs, as
// the system tells it by its id alone.
// A zombie (ended, its parent not yet told) still answers a signal: a Linux container without an
// init never reaps its children, so `otea serve stop` said «did not end» of a server that was down
// (field study 7). The process state says it: Z is gone.
export type ProcessProbe = {
  platform: NodeJS.Platform;
  // The text of /proc/<pid>/stat (Linux), or undefined.
  stat: (pid: number) => string | undefined;
  // What `ps -o stat= -p <pid>` prints (macOS and the BSDs), or undefined.
  ps: (pid: number) => string | undefined;
};

// Where the state of a process is: the letter after the command's closing parenthesis, which the
// command itself may contain.
function procState(stat: string): string | undefined {
  const at = stat.lastIndexOf(')');
  return at < 0 ? undefined : stat.slice(at + 1).trim()[0];
}

// How long a `ps` answer is kept: the desk looks at every process of every agent on a timer, and a
// `ps` per look would be a process spawned per agent.
const PS_KEPT_MS = 1000;
const psKept = new Map<number, { at: number; state: string | undefined }>();

const SYSTEM_PROBE: ProcessProbe = {
  platform: process.platform,
  stat: (pid) => {
    try {
      return readFileSync(`/proc/${pid}/stat`, 'utf8');
    } catch {
      return undefined;
    }
  },
  ps: (pid) => {
    const at = Date.now();
    const kept = psKept.get(pid);
    if (kept && at - kept.at < PS_KEPT_MS) return kept.state;
    let state: string | undefined;
    try {
      state = execFileSync(psProgram() ?? '', ['-o', 'stat=', '-p', String(pid)], {
        encoding: 'utf8',
        env: psEnv(),
        timeout: 2000,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'ignore'],
      });
    } catch {
      state = undefined;
    }
    psKept.set(pid, { at, state });
    return state;
  },
};

// Whether a signal to `pid` finds a process (one that may not be signalled is one).
function signalReaches(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

// Whether a process that answered a signal has ended all the same.
function hasEnded(pid: number, probe: ProcessProbe): boolean {
  if (probe.platform === 'linux') {
    const stat = probe.stat(pid);
    // No stat: it was reaped after it answered, unless it answers still (no /proc, or one that
    // hides other users' processes).
    if (stat === undefined) return !signalReaches(pid);
    // Z: ended, not reaped. X: being taken away.
    return ['Z', 'X', 'x'].includes(procState(stat) ?? '');
  }
  if (probe.platform === 'darwin' || probe.platform.endsWith('bsd')) {
    return probe.ps(pid)?.trim().startsWith('Z') === true;
  }
  return false;
}

export function processAlive(pid: number, given?: ProcessProbe | number): boolean {
  // Passed straight to every/some/filter, the second argument is the array index, not a probe.
  const probe = typeof given === 'object' && given !== null ? given : SYSTEM_PROBE;
  return signalReaches(pid) && !hasEnded(pid, probe);
}

// Long past any listening window: the rows of processes killed before they could say they ended.
const BEATS_KEPT_MS = 24 * 60 * 60_000;

// A process id alone is no proof an Otea process (an MCP server, a command-line wait) still runs:
// once it ends, the system may give its id to another process, as Windows does within seconds, and
// its session would stay open on the desk (P3C-R3-12). So each one says it still runs (beatProcess)
// as it starts and on every LISTEN_BEAT_MS, and one that ends on its own says so (endProcess).
// The program Otea holds for the assistant, noted as its bound session: what it runs is the
// assistant's own. `resumed` is the same conversation in a new process, so Talk says no new session
// took the role.
export function noteHeldProgram(
  db: DatabaseSync,
  agent: string,
  {
    pid,
    started,
    resumed,
    why,
  }: { pid: number; started: number | undefined; resumed: boolean; why?: SessionWhy | undefined },
  now: Clock = systemClock,
): void {
  joinTransaction(db, () => {
    // Whatever was noted before (the MCP server of a session pasted by hand, still open) would keep
    // the name, since a harness is not noted over a session.
    forgetSessions(db, agent);
    saveHarness(db, agent, pid, true, started);
    beatProcess(db, pid, now);
    resetOwed(db);
    if (!resumed && selectLastAssistantSession(db) !== pid)
      insertAssistantSession(db, pid, now(), why);
  });
}

export function beatProcess(db: DatabaseSync, pid: number, now: Clock = systemClock): void {
  const at = now();
  saveProcessBeat(db, pid, at, new Date(Date.parse(at) - BEATS_KEPT_MS).toISOString());
}

// An MCP server says it starts: it served no call yet. The start is what tells a server its harness
// stopped talking to from one still in use (claimName).
export function startProcess(db: DatabaseSync, pid: number, now: Clock = systemClock): void {
  const at = now();
  saveProcessStart(db, pid, at, new Date(Date.parse(at) - BEATS_KEPT_MS).toISOString());
}

// An MCP server serves a tool call now; `open` 1 as a long call (a wait) begins, -1 as it ends.
// A short call is written only when another server started since this one's last noted call, the
// one thing a later start is compared with, so a busy agent's calls rarely write.
export function noteCall(db: DatabaseSync, pid: number, now: Clock = systemClock, open = 0): void {
  const at = now();
  if (open === 0) {
    const noted = selectProcessCalls(db, pid);
    if (!noted) return;
    const latest = selectLatestStartBesides(db, pid);
    if (noted.calledAt !== null && (latest === null || latest <= noted.calledAt)) return;
  }
  saveProcessCall(db, pid, at, open);
}

// Whether the MCP server `session` started after the server `older`, which has served no call
// since then and holds none open: its harness talks to the new one only (it reloaded its config
// and left the old one running, P8-R3-1). Unknown for a server that never noted its start.
function quietSince(db: DatabaseSync, older: number, session: number): boolean {
  const mine = selectProcessCalls(db, session);
  const theirs = selectProcessCalls(db, older);
  if (!mine?.startedAt || !theirs?.startedAt || theirs.calling > 0) return false;
  if (Date.parse(theirs.startedAt) >= Date.parse(mine.startedAt)) return false;
  return theirs.calledAt === null || Date.parse(theirs.calledAt) < Date.parse(mine.startedAt);
}

export function endProcess(db: DatabaseSync, pid: number): void {
  deleteProcessBeat(db, pid);
}

// Which process ids name an Otea process that runs now: one the system says runs (`alive`) that
// beat within LISTEN_WINDOW_MS. One killed with its session counts as running until then, even
// once its id is another process's; one that ended on its own, no longer. Read once per look.
export function runningProcesses(
  db: DatabaseSync,
  now: Clock = systemClock,
  alive: (pid: number) => boolean = processAlive,
  windowMs: number = LISTEN_WINDOW_MS,
): (pid: number) => boolean {
  const at = Date.parse(now());
  const beats = selectProcessBeats(db);
  return (pid) => {
    const beat = beats.get(pid);
    return beat !== undefined && at - Date.parse(beat) <= windowMs && alive(pid);
  };
}

// A harness session is no Otea process, so nothing of Otea beats for it, but what the assistant
// does keeps noting it as running (a wait's beat every minute, each command it runs): its id means
// the session while it was noted lately, and only then. Past the assistant's held time with no
// sign of it, an id that still runs may be another process's, as Windows hands them out within
// seconds of one ending.
export const HARNESS_BEAT_MS = THERE_FOR_MS;

// An MCP session (`session`, its server's process id) takes an agent name only while no other open
// session works under it: two sessions under one name would take one item twice and hand off each
// other's work. A session that closed or went quiet leaves the name free; a command-line wait
// shares it with its own agent. A new server (`fresh`: its first call under the name) takes the name
// from the older one, which is refused from then on, when its harness no longer talks to that one:
// the same harness process (`harness`, its parent's id) started both, or, for a harness that starts
// each server through a shell of its own, the agent's harness (`client`, the name its MCP client
// gives) started the new one in this project and the old one served no call since then and holds
// none open (P8-R3-1). A real second session under the name, at work or waiting, is still refused.
export function claimName(
  db: DatabaseSync,
  agent: string,
  session: number,
  alive: (pid: number) => boolean = processAlive,
  now: Clock = systemClock,
  harness?: number,
  fresh = false,
  client?: string,
): void {
  const heard = selectListener(db, agent);
  if (!heard?.session || heard.session === session || !heard.at) return;
  if (Date.parse(now()) - Date.parse(heard.at) >= LISTEN_WINDOW_MS) return;
  const running = runningProcesses(db, now, alive);
  if (!running(heard.session)) return;
  if (fresh && harness !== undefined && heard.harness === harness) return;
  const sameClient = client !== undefined && findAgent(db, agent)?.harness === client;
  if (fresh && sameClient && quietSince(db, heard.session, session)) return;
  // The name it is told is handed to it, so a third session refused the same name is told another:
  // the refused session is the process calling, which runs.
  const at = now();
  beatProcess(db, session, () => at);
  const offers = handedOut(db, session, at, running);
  const free = freeName(db, agent, offers);
  if (free !== null) saveNameOffer(db, { name: free, at, session });
  const take =
    free === null
      ? 'passing as another name of your own on every call'
      : `passing as "${free}" on every call (no other agent or session has that name)`;
  throw new OteaError(
    'name_in_use',
    `Another session works as ${agent} right now: give this one its own name, ${take}, and declare its profile under it`,
  );
}

// A name handed out (otea whoami, a refused session) stays that session's for this long: another
// session asking meanwhile is handed another one, so two sessions started together never share one.
export const OFFER_WINDOW_MS = LIVE_WINDOW_MS;

// The names handed lately to a session other than `session` (an MCP server's process id; a
// command-line session has none Otea can tell apart, so every earlier one is another). A name
// handed to a session that ended is free again (P4-R3-2): the MCP server it was handed to is gone,
// or, handed on the command line, the name was heard since through listeners that all ended.
// `running`: runningProcesses.
function handedOut(
  db: DatabaseSync,
  session: number | undefined,
  at: string,
  running: (pid: number) => boolean,
): Set<string> {
  const heard = selectListening(db);
  const listeners = selectListenerProcesses(db);
  const other = ({ session: to }: NameOffer) => to === null || to !== session;
  const lately = ({ at: when }: NameOffer) => Date.parse(at) - Date.parse(when) < OFFER_WINDOW_MS;
  const ended = ({ name, at: when, session: to }: NameOffer) => {
    if (to !== null) return !running(to);
    const last = heard.get(name);
    return last !== undefined && last >= when && listenersEnded(listeners.get(name), running);
  };
  return new Set(
    selectNameOffers(db)
      .filter((offer) => lately(offer) && other(offer) && !ended(offer))
      .map(({ name }) => name),
  );
}

// Whether the agent's session ended: every process it was heard listening through (its MCP server,
// its wait) has ended, the test whoami hands its name back on (P4-R3-2). Never for an agent heard
// through none, such as one at the command line between its commands. An answer is not claimed
// for it, and another agent's claim takes over its lease (P3C-R3-11). `sure`: for a path that acts on
// the answer (harnessLives).
export function sessionEnded(
  db: DatabaseSync,
  agent: string,
  now: Clock = systemClock,
  alive: (pid: number) => boolean = processAlive,
  sure = false,
): boolean {
  return listenersEnded(
    selectListenerProcesses(db).get(agent),
    runningProcesses(db, now, alive),
    harnessLives(db, now, alive, sure),
  );
}

// Whether the harness at `pid`, noted with the start `noted`, still exists.
type HarnessExists = (pid: number, noted: number | null) => boolean;

// The same by its beat alone, which is the id's: a gone mark, or a start already read that says
// another process, outweighs it.
const harnessBeats =
  (beating: (pid: number) => boolean): HarnessExists =>
  (pid, noted) =>
    noted !== GONE_START &&
    beating(pid) &&
    (noted === null || identityOf(processStartKnown(pid), noted) !== 'another');

// The harness sessions that still exist: one that beat within HARNESS_BEAT_MS and runs, or one that
// runs and is the very process that was noted (its id and its start time, which a process id handed
// out again does not share). A session quiet for long, whose process is the same, has not ended: a
// long command makes no otea call, and only a process that is gone says its session is. It is no
// proof of work (`sessionRuns`, `there` keep the beat window); it only keeps a live session from
// being read as closed.
//
// No answer is never «ended». A process that runs under the noted id, whose start the system did not
// give (a PowerShell that failed or ran out its time on a busy machine), is one whose session is not
// known to be over: it lives, and what was known stays. Only a process that is gone (no such process
// is an answer, at once) or one whose start says it is another's ends it. The desk's looks and every
// path that only shows ask for the start in a moment, as before (`sure` false: a read that fails is
// asked again at the next look, a few seconds on). A path that acts on «ended» (a lease taken, an item
// freed or offered to another) passes `sure`: a start that did not come is asked for again, with time
// for a busy machine (processStartSurely), and if it still does not come nothing is done on it.
export function harnessLives(
  db: DatabaseSync,
  now: Clock = systemClock,
  alive: (pid: number) => boolean = processAlive,
  sure = false,
): HarnessExists {
  const beating = runningProcesses(db, now, alive, HARNESS_BEAT_MS);
  const heard = harnessBeats(beating);
  // `noted`: the asking agent's own, since an id may be noted for several at different times.
  return (pid, noted) => {
    if (noted === GONE_START) return false;
    if (beating(pid)) {
      // The beat is the id's: a path that acts asks whose the process is, and the looks that follow
      // know it (processStartKnown).
      if (sure && noted !== null) processStartSurely(pid);
      return heard(pid, noted);
    }
    // With no start noted nothing says the process under the id is the session but its beat.
    if (noted === null || !alive(pid)) return false;
    const at = sure ? processStartSurely(pid) : processStart(pid);
    // Unknown: it runs, and nothing says it is another process.
    return at === undefined || identityOf(at, noted) === 'same';
  };
}

// Whether the harness at `pid`, which started at `started`, is shown to have ended: no process under
// its id, or one that started at another time. A start the system does not give shows nothing.
export function harnessEnded(
  pid: number,
  started: number | undefined,
  alive: (pid: number) => boolean = processAlive,
): boolean {
  if (!alive(pid)) return true;
  return started !== undefined && identityOf(processStartNow(pid), started) === 'another';
}

// Whether the harness noted for a name holds it against a new session that asks for it: it lives
// (harnessLives) and is not known to be another process. Its beat is the id's, and Windows hands ids
// out again within seconds, so a killed session's id may run, beating, as a stranger. The start time
// costs a process spawned on Windows: it is read here, where the name changes hands, and not in the
// desk's look every 2 s, which may show the killed session as connected until its beat runs out.
//
// A start the system did not give (a PowerShell that failed or ran out its time on a busy machine) is
// asked for again, longer (processStartSurely), and if it still does not come it says nothing: the id
// runs, so it holds. No answer is never «there is none»: read as «not the process noted» it handed the
// role to a second session while the first still ran (CI, assistant-takeover); read as «not another
// process» it refuses a new session while the noted id runs as a stranger, which is the safe side, and
// the person (or the next command) tries again once the system answers.
export function harnessHolds(
  db: DatabaseSync,
  pid: number,
  // The start noted for the name asked about.
  noted: number | null,
  now: Clock = systemClock,
  alive: (pid: number) => boolean = processAlive,
): boolean {
  if (noted === GONE_START) return false;
  const beating = runningProcesses(db, now, alive, HARNESS_BEAT_MS)(pid);
  // With no start noted nothing says the process under the id is the session but its beat.
  if (noted === null) return beating;
  if (!beating && !alive(pid)) return false;
  const at = processStartSurely(pid);
  // With the start unknown it is no process known to be another: it runs, so it holds.
  if (at === undefined) return alive(pid);
  const identity = identityOf(at, noted);
  return identity !== 'another' && (beating || identity === 'same');
}

// Whether the agent's session is open: a process it was heard through runs (its MCP server, its
// wait), or its harness session still exists (harnessLives). That says nothing of whether this
// agent works: several share one session.
export function sessionOpen(
  db: DatabaseSync,
  agent: string,
  now: Clock = systemClock,
  alive: (pid: number) => boolean = processAlive,
): boolean {
  const processes = selectListenerProcesses(db).get(agent);
  if (!processes) return false;
  if (listenerRuns(processes, alive)) return true;
  const { harness, harnessStarted } = processes;
  return harness !== null && harnessLives(db, now, alive)(harness, harnessStarted);
}

// Whether the agent's session runs now: some process it was heard listening through (its MCP
// server, its wait) still runs, or its wait was killed and it went on under a harness that beats
// (`sessionOver` says it is there). Never for an agent heard through none, such as one at the command
// line between its commands: nothing tells. A lease of it that ran out is still its own then
// (P1-R3-6): it may be at work on a long step with no otea call.
export function sessionRuns(
  db: DatabaseSync,
  agent: string,
  now: Clock = systemClock,
  alive: (pid: number) => boolean = processAlive,
): boolean {
  const processes = selectListenerProcesses(db).get(agent);
  if (!processes) return false;
  const beats = harnessBeats(runningProcesses(db, now, alive, HARNESS_BEAT_MS));
  if (!listenersEnded(processes, runningProcesses(db, now, alive), beats)) return true;
  const { harness, harnessStarted } = processes;
  return harness !== null && beats(harness, harnessStarted) && !sessionOver(db, agent, now, alive);
}

// Whether the agent's session is alive now (P7-R3-11): a process it listens through (its MCP
// server, its wait) still runs and beats, or it made an otea call within LISTEN_WINDOW_MS (a
// command-line agent between its commands). An agent heard through nothing that runs, quiet past
// that, has no session Otea can see: an answer is not claimed for it, and whoami hands its name
// back with what it holds, though its lease runs on and still keeps the item from other agents.
// The harness it ran under is no listener of it: a subagent shares it with its lead and every other
// subagent, so it runs long after this one finished (D-ff99da). That is a sign for a lease that ran
// out (sessionRuns), never for who reads an answer.
export function sessionAlive(
  db: DatabaseSync,
  agent: string,
  now: Clock = systemClock,
  alive: (pid: number) => boolean = processAlive,
): boolean {
  if (listenerRuns(selectListenerProcesses(db).get(agent), runningProcesses(db, now, alive)))
    return true;
  return calledLately(findAgent(db, agent)?.actedAt, now());
}

// Whether the agent is not there any more: what every path that asks «is it there?» reads (the desk's
// items, a claim or an offer of its item, its wait). It is the session's judgement (`ended`, the one
// that makes it «away» on the pill), stricter than `sessionEnded`, which only says that it hears
// nothing: a wait its harness killed leaves that true while the agent goes on calling Otea. Read
// through that quick check first: the agents are listed only for one whose listeners ended.
export function sessionOver(
  db: DatabaseSync,
  agent: string,
  now: Clock = systemClock,
  alive: (pid: number) => boolean = processAlive,
  sure = false,
): boolean {
  if (!sessionEnded(db, agent, now, alive, sure)) return false;
  return listAgents(db, now, alive).find(({ name }) => name === agent)?.ended !== false;
}

// When an agent that holds work was last there, once its session is known to be over: its last sign
// (a call, a beat of its wait). Null while its session runs, or when Otea cannot tell it ended. A
// claim of its item by another agent takes the lease over on the same judgement (lease-take.ts), so
// what the desk says of who is on an item and what a claim does never disagree (D-448242).
export function leftAt(
  db: DatabaseSync,
  agent: string,
  now: Clock = systemClock,
  alive: (pid: number) => boolean = processAlive,
): string | null {
  if (!sessionOver(db, agent, now, alive)) return null;
  const record = findAgent(db, agent);
  const signs = [record?.lastSeen, record?.actedAt, selectListening(db).get(agent)].filter(
    (each): each is string => typeof each === 'string' && each !== '',
  );
  return signs.sort().at(-1) ?? now();
}

// Whether an agent that ran an otea command at `actedAt` (a listener's beat is none) still counts
// as connected at `at`: within LISTEN_WINDOW_MS (P7-R2-9, P7-R3-11). That is not work: only a lease
// makes an agent work (core/agent-status.ts).
function calledLately(actedAt: string | null | undefined, at: string): boolean {
  return !!actedAt && Date.parse(at) - Date.parse(actedAt) <= LISTEN_WINDOW_MS;
}

// Any otea call of an agent keeps what it holds (P1-R3-6): each live lease of it with less than half
// of a default lease left is extended to a default lease from now, never shortened, so a busy agent
// writes it rarely. A lease that already ran out stays as it is: the agent claims it again.
export function renewLeases(db: DatabaseSync, agent: string, now: Clock = systemClock): void {
  const at = now();
  const half = leaseExpiry(at, DEFAULT_LEASE_TTL_MS / 2);
  const until = leaseExpiry(at, DEFAULT_LEASE_TTL_MS);
  for (const { id, lease } of selectLeases(db)) {
    const live = activeLease(lease, at);
    if (live?.holder !== agent || live.expiresAt >= half) continue;
    takeLease(db, id, { holder: agent, expiresAt: until }, at);
  }
}

// What a wait keeps, for an agent that is in `otea run` and so makes no otea call: the harness noted
// for it is noted as running, and each live lease it holds is extended to a default lease from now,
// never shortened, and only while it is still the one read (a release or a take since wins). It
// says nothing of the agent: not seen, not heard, not waiting.
export function keepHeld(db: DatabaseSync, agent: string, now: Clock = systemClock): void {
  const at = now();
  const harness = selectListenerProcesses(db).get(agent)?.harness ?? null;
  if (harness !== null) beatProcess(db, harness, () => at);
  const until = leaseExpiry(at, DEFAULT_LEASE_TTL_MS);
  for (const { id, lease } of selectLeases(db)) {
    if (activeLease(lease, at)?.holder !== agent || lease.expiresAt >= until) continue;
    renewLease(db, id, lease, until);
  }
}

// Whether every process an agent was heard listening through (its MCP server, its wait) has ended;
// never for one heard through none.
function listenersEnded(
  processes: ListenerProcesses | undefined,
  alive: (pid: number) => boolean,
  // Whether the harness session still runs. Without it the harness is not looked at.
  exists?: HarnessExists,
): boolean {
  const { session = null, waiter = null, harness = null, harnessStarted = null } = processes ?? {};
  // A listener that runs is the session: nothing about another process overrides it.
  if ((session !== null && alive(session)) || (waiter !== null && alive(waiter))) return false;
  // None runs. The harness session its waits ran under is gone, and every process of the session
  // with it, whether a wait runs now or not.
  if (harness !== null && exists && !exists(harness, harnessStarted)) return true;
  if (session === null && waiter === null) return false;
  return true;
}

// Whether a listener process of the agent runs (its MCP server, its wait).
function listenerRuns(
  processes: ListenerProcesses | undefined,
  alive: (pid: number) => boolean,
): boolean {
  const { session = null, waiter = null } = processes ?? {};
  return (session !== null && alive(session)) || (waiter !== null && alive(waiter));
}

// Whether a wait of the agent's runs now: it was heard waiting within the listening window and a
// process it listens through (its wait, its MCP server) still runs and beats. A wait that ended by
// its timeout leaves the agent «waiting» for the window (the desk would blink to nobody waiting
// between two waits), but runs no more: that is no wait running when the person answers.
export function waitRuns(
  db: DatabaseSync,
  agent: string,
  now: Clock = systemClock,
  alive: (pid: number) => boolean = processAlive,
): boolean {
  const beat = selectWaiting(db).get(agent);
  if (beat === undefined || Date.parse(now()) - Date.parse(beat) > LISTEN_WINDOW_MS) return false;
  return listenerRuns(selectListenerProcesses(db).get(agent), runningProcesses(db, now, alive));
}

// A name of the same stem as `base` that no agent ever used and no other session was handed:
// claude, claude-2 and claude-3 taken give claude-4. Null when none fits an agent name.
function freeName(db: DatabaseSync, base: string, handed: ReadonlySet<string>): string | null {
  const stem = base.replace(/-\d+$/, '');
  for (let n = 2; n < 100; n += 1) {
    const name = `${stem}-${n}`;
    if (!isAgentName(name)) return null;
    if (!handed.has(name) && !findAgent(db, name)) return name;
  }
  return null;
}

// Whether the process that started a wait is gone (`start`, the parent it had then; `current`, the
// parent it has now; `chain`, the shells above it up to its harness): one of them ended, or the
// wait was handed to another parent. A wait left running after its agent's session ended would
// keep the agent shown as listening until it timed out.
export function ownerGone(
  start: number,
  current: number,
  alive: (pid: number) => boolean = processAlive,
  chain: readonly number[] = [start],
): boolean {
  if (start <= 1) return false;
  return current !== start || !chain.every(alive);
}

// The beat of a wait (watch's `beat`): hears the agent again, never as a new session, and notes it
// waiting. Far inside CLI_SESSION_GAP_MS, so a wait of hours is no time away and its profile stays
// confirmed.
export function waitBeat(
  db: DatabaseSync,
  { newSession: _, ...sighting }: Sighting,
  now: Clock = systemClock,
  // false: the wait is for something other than the boards' work (the refiner's for the Bandeja):
  // the agent is heard, but it is no listener on the boards.
  boards = true,
  // The board the wait is for (otea wait --collection): it listens for that one only.
  collection?: string,
  // What it waits for: agent work, or the person's turn (otea wait --turn human).
  turn: 'agent' | 'human' = 'agent',
  // One item it waits for (otea wait <id>): it hears that item and no other, so it is no listener of
  // a board and ends no stretch of work nobody heard.
  item?: string,
): { everyMs: number; run: () => string } {
  const run = () => {
    const at = hearAgent(db, sighting, now);
    if (boards && item !== undefined) {
      markItemWaiting(db, sighting.agent, at, item);
    } else if (boards) {
      markWaiting(db, sighting.agent, at, collection ?? null, turn);
      // A listener for agent work ends the stretches of work nobody heard of its board (the assistant
      // is none, nor is one that waits for the person's turn).
      if (turn === 'agent') clearStretchesFor(db, sighting.agent, collection);
    }
    // The harness its wait was noted under still runs: noted again, a minute at a time.
    const harness = selectListenerProcesses(db).get(sighting.agent)?.harness ?? null;
    if (harness !== null) beatProcess(db, harness, () => at);
    keepLeases(db, sighting.agent, at);
    return at;
  };
  return { everyMs: LISTEN_BEAT_MS, run };
}

// A lease within this of running out (or already out) of a holder that is there is extended.
export const LEASE_RENEW_AHEAD_MS = 3 * 60_000;

// What the last look at the leases found per project: the holders it left alone, and when, so a
// really stuck item does not make every read list the agents again.
const lookedAt = new WeakMap<DatabaseSync, { key: string; at: number }>();

// A worker at a long step makes no otea call, so its lease runs out while it works: its session is
// the sign it is there (a harness noted by its commands, a listener of it), and the lease is the
// promise it works (H2, field study 4). Each lease about to run out, or out, of a holder that is
// there (its session runs and gave a sign within THERE_FOR_MS) is extended to a default lease from
// now, never shortened, so the item is not «atascado» for a worker that is at it. A holder whose
// session is gone, or that has been quiet for long, keeps no lease: that is the stuck item. Cheap
// when no lease is near its end, and the agents are read only then.
export function keepLeasesOfAgentsThere(
  db: DatabaseSync,
  now: Clock = systemClock,
  processes: (pid: number) => boolean = processAlive,
): void {
  // A read is no reason to fail: a handle that cannot write (read-only, busy) skips the renewal.
  try {
    renewLapsingLeases(db, now, processes);
  } catch {
    // Nothing to renew now; the next look tries again.
  }
}

function renewLapsingLeases(
  db: DatabaseSync,
  now: Clock,
  processes: (pid: number) => boolean,
): void {
  const at = now();
  const soon = leaseExpiry(at, LEASE_RENEW_AHEAD_MS);
  const due = selectLeases(db).filter(({ lease }) => lease.expiresAt < soon);
  if (due.length === 0) return;
  const key = JSON.stringify(due.map(({ id, lease }) => [id, lease.holder, lease.expiresAt]));
  const last = lookedAt.get(db);
  const stamp = Date.parse(at);
  if (last && last.key === key && Math.abs(stamp - last.at) < LOOK_AGAIN_MS) return;
  // Each holder that is there, with when its silence began: its last sign.
  const there = new Map<string, number>();
  for (const agent of listAgents(db, () => at, processes)) {
    if (!agent.there || agent.role === 'assistant') continue;
    there.set(
      agent.name,
      Math.max(Date.parse(agent.lastSeen), Date.parse(agent.actedAt ?? agent.lastSeen)),
    );
  }
  let left = 0;
  for (const { id, lease } of due) {
    const silentSince = there.get(lease.holder);
    if (silentSince === undefined || grantedFor(db, id, lease.holder) < LEASE_RENEW_AHEAD_MS) {
      left += 1;
      continue;
    }
    // A default lease from now, never past the silence the desk tolerates (THERE_FOR_MS after the
    // holder's last sign), so a session that hangs does not hold the item for ever.
    const until = new Date(
      Math.min(stamp + DEFAULT_LEASE_TTL_MS, silentSince + THERE_FOR_MS),
    ).toISOString();
    // Written only if the lease is still the one read: a release or a take since wins.
    if (!renewLease(db, id, lease, until)) left += 1;
  }
  if (left > 0) lookedAt.set(db, { key, at: stamp });
  else lookedAt.delete(db);
}

const LOOK_AGAIN_MS = 5_000;

// How long the holder's claim granted the lease for (its `claimed` event: when, and until when).
// Unknown (no such event) counts as the default lease, so an older record is still renewed.
function grantedFor(db: DatabaseSync, id: string, holder: string): number {
  const claimed = selectEvents(db, id).findLast(
    (event) => event.type === 'claimed' && event.data.holder === holder,
  );
  const until = Date.parse(String(claimed?.data.expiresAt ?? ''));
  const from = Date.parse(claimed?.at ?? '');
  return Number.isNaN(until) || Number.isNaN(from) ? DEFAULT_LEASE_TTL_MS : until - from;
}

// A waiting agent is alive: a parent waiting on its children, or on the person's answer, keeps
// what it holds, each live lease extended to a default lease from now, never shortened. A lease
// that already ran out stays as it is (Atasco): the agent claims it again.
function keepLeases(db: DatabaseSync, agent: string, at: string): void {
  const until = leaseExpiry(at, DEFAULT_LEASE_TTL_MS);
  for (const { id, lease } of selectLeases(db)) {
    const live = activeLease(lease, at);
    if (live?.holder !== agent || live.expiresAt >= until) continue;
    takeLease(db, id, { holder: agent, expiresAt: until }, at);
  }
}

// A wait that ends (it found what it waited for, or its session ended) stops its agent waiting at
// once, unless another wait heard it after `heardAt`, its last beat. A wait that timed out leaves
// it: the agent calls it again at once, and the desk would blink to nobody waiting between them.
export function endWaiting(db: DatabaseSync, agent: string, heardAt: string): void {
  clearWaiting(db, agent, heardAt);
}

// A wait that ends by itself, however it ends: its process is no longer one to watch, so its
// agent is not counted as gone when it exits. Only a wait whose session ended stays noted: one
// killed with it, or one that saw its session gone and stopped.
export function endWaiter(db: DatabaseSync, agent: string, waiter: number): void {
  clearWaiter(db, agent, waiter);
}

// The agents an MCP server should stop hearing on its beats (`calls`: when each last called through
// it, in ms): a subagent that has not called within the listening window has ended, though the
// session's own agent (`own`), idle in its chat with the server open, still listens.
//
// A rename mid-session is told by the agent, never guessed from names: `named` holds the names that
// ran whoami or profile through this server other than `own`. Once one of them called after `own`
// did, and `own` has not called for a listening window, `own` is an old name and goes quiet too.
export function quietVoices(
  calls: ReadonlyMap<string, number>,
  own: string | undefined,
  now: number,
  named: ReadonlySet<string> = new Set(),
): string[] {
  const ownAt = own === undefined ? undefined : calls.get(own);
  const replaced =
    own !== undefined &&
    ownAt !== undefined &&
    now - ownAt > LISTEN_WINDOW_MS &&
    [...named].some((name) => name !== own && (calls.get(name) ?? -Infinity) > ownAt);
  return [...calls]
    .filter(([name, at]) => (name !== own || replaced) && now - at > LISTEN_WINDOW_MS)
    .map(([name]) => name);
}

// A harness loaded Otea's MCP server (its client's initialize): every agent of that harness can
// reach it, whatever name it took, and otea connect --check says the server works. `session`: the
// server's process, so the desk says MCP is at hand only while it runs (P4-R3-7).
export function mcpLoaded(
  db: DatabaseSync,
  harness: Harness,
  now: Clock = systemClock,
  session?: number,
): void {
  const key = harnessKey(harness.name);
  if (key === '') return;
  const at = now();
  saveMcpLoad(db, { harness: key, name: harness.name, at, session: session ?? null });
  if (session !== undefined) beatProcess(db, session, () => at);
}

// A profile's harness is the MCP client's until a harness is declared: a profile preset for the
// command line (`cli`, otea connect without --harness) follows the client once it names itself. A
// declared harness stays, whether the agent declared it before or after the client was first heard
// (P8-F3).
function followClient(db: DatabaseSync, { agent, channel, harness }: Sighting, at: string): void {
  if (channel !== 'mcp' || !harness) return;
  const declared = findProfile(db, agent);
  if (!declared || declared.profile.harness !== CLI_HARNESS.name) return;
  if (declared.profile.harness === harness.name) return;
  const profile = { ...declared.profile, harness: harness.name };
  saveProfile(db, agent, profile, { at, channel, confirmed: declared.confirmed });
}

// The agents seen in the project, never the human: live ones first, then the most recently seen.
// `processes` says whether a process id runs on this computer, and a listener (its MCP server, its
// wait) runs while it also beats (runningProcesses): an agent heard through a listener that is gone
// no longer listens, and if it did nothing since, its session ended (killed, or the computer
// restarted): it is gone, though a lease of its runs on.
export function listAgents(
  db: DatabaseSync,
  now: Clock = systemClock,
  processes: (pid: number) => boolean = processAlive,
): AgentPresence[] {
  const at = now();
  const alive = runningProcesses(db, () => at, processes);
  const holding = new Map<string, string[]>();
  // Whoever holds an item on which it said a long step goes on, and the time it gave has not run out.
  const noticed = new Set<string>();
  // Whoever has an item's lease, run out or not: what a cut wait must not take from it at once.
  const leased = new Set<string>();
  for (const { id, lease, noticeUntil } of selectLeases(db)) {
    leased.add(lease.holder);
    const live = activeLease(lease, at);
    if (!live) continue;
    holding.set(live.holder, [...(holding.get(live.holder) ?? []), id]);
    if (noticeUntil !== undefined && Date.parse(noticeUntil) > Date.parse(at)) {
      noticed.add(live.holder);
    }
  }
  const heard = selectListening(db);
  const waits = selectWaiting(db);
  const scopes = selectWaitScopes(db);
  const itemWaiters = selectItemWaiters(db);
  const personWaiters = selectHumanWaiters(db);
  const roles = selectRoles(db);
  const listeners = selectListenerProcesses(db);
  const since = (last: string | undefined, window: number) =>
    last !== undefined && Date.parse(at) - Date.parse(last) <= window;
  const within = (last: string | undefined) => since(last, LISTEN_WINDOW_MS);
  // Every listener process it was heard through has ended.
  const harnessRuns = runningProcesses(db, () => at, processes, HARNESS_BEAT_MS);
  // The session still exists: beating lately, or the very process that was noted (harnessLives).
  const harnessExists = harnessLives(db, () => at, processes);
  const silenced = (name: string) => listenersEnded(listeners.get(name), alive, harnessExists);
  // The harness session it was heard through is gone and no listener of it runs: nothing of it
  // can still be acting. A listener that runs is never overridden by another process.
  const harnessGone = (name: string) => {
    const { harness = null, harnessStarted = null } = listeners.get(name) ?? {};
    return (
      harness !== null &&
      !harnessExists(harness, harnessStarted) &&
      !listenerRuns(listeners.get(name), alive)
    );
  };
  // Only its wait is gone: no MCP server of it was noted, and the harness session it ran under is
  // the very process noted (its id and its start time) and still runs. A wait its environment cut at
  // a time limit is no sign the agent left.
  const onlyItsWaitGone = (name: string) => {
    const { session = null, harness = null, harnessStarted = null } = listeners.get(name) ?? {};
    return (
      session === null &&
      harness !== null &&
      !!harnessStarted &&
      // Asks the system nothing new for a harness that beats: what is known of its start.
      harnessExists(harness, harnessStarted)
    );
  };
  // The harness session it was heard through runs now and was noted lately.
  const harnessThere = (name: string) => {
    const harness = listeners.get(name)?.harness ?? null;
    return harness !== null && harnessRuns(harness);
  };
  const records = selectAgents(db);
  const released = selectLastReleases(db);
  // Whoever has a question of its own waiting for the person: it waits for the answer, not at work.
  const asked = askingItems(db);
  const askers = new Set([...asked.values()].map(({ by }) => by));
  // It waits for the answer only while that is all it holds: an item it works on besides the one it
  // asked on keeps it at work (D-4b945f: «queued: it is connected» beside «it is doing it»).
  const holdsOnlyWhatItAsked = (name: string, held: readonly string[]) =>
    held.every((id) => asked.get(id)?.by === name);
  const names = records.map(({ name }) => name);
  // A subagent that let go of what it held and ran nothing since, for a short while, has finished,
  // whatever wait of it still beats in its parent's shells (P1-R3-8).
  const finished = (record: (typeof records)[number], held: readonly string[]) => {
    const release = released.get(record.name);
    if (held.length > 0 || release === undefined || !isSubagent(record.name, names)) return false;
    const quiet = Date.parse(record.actedAt ?? record.lastSeen) <= Date.parse(release);
    return quiet && Date.parse(at) - Date.parse(release) > ACTIVE_WINDOW_MS;
  };
  const declaredOf = new Map(records.map(({ name }) => [name, findProfile(db, name)]));
  // The harness an agent works through, as one key: its MCP client's, else the one it declared.
  const keyOf = ({ name, harness }: (typeof records)[number]): string | null => {
    const named =
      harness && harness.toLowerCase() !== 'cli' ? harness : declaredOf.get(name)?.profile.harness;
    return named ? harnessKey(named) : null;
  };
  // Per harness: the latest ask for MCP.
  const asks = new Map<string, string>();
  for (const record of records) {
    const key = keyOf(record);
    const value = record.mcpAskedAt;
    if (!key || key === 'cli' || !value) continue;
    const known = asks.get(key);
    if (known === undefined || known < value) asks.set(key, value);
  }
  // The harnesses with an MCP server running now: the last one each loaded, or one an agent of it
  // listens through. A load an ended session left is no server at hand (P4-R3-7).
  const serving = new Set<string>();
  for (const load of selectMcpLoads(db))
    if (load.session !== null && alive(load.session)) serving.add(load.harness);
  for (const record of records) {
    const key = keyOf(record);
    const session = listeners.get(record.name)?.session ?? null;
    if (key && session !== null && alive(session)) serving.add(key);
  }
  const mcpOf = (record: (typeof records)[number]): AgentPresence['mcp'] => {
    if (record.mcpAt) return null;
    const key = keyOf(record);
    const asked = [record.mcpAskedAt, key ? asks.get(key) : undefined]
      .filter((each): each is string => Boolean(each))
      .sort()
      .at(-1);
    if (asked === undefined) return null;
    return key && serving.has(key) ? 'unused' : 'missing';
  };
  const agents = records.map((record) => {
    const { name, harness, harnessVersion, connectedAt, lastSeen, mcpAt, folder } = record;
    const held = holding.get(name) ?? [];
    const heardAt = heard.get(name);
    const done = finished(record, held);
    const orphan = harnessGone(name);
    const gone = done || orphan || (heardAt !== undefined && silenced(name));
    const listening = within(heardAt) && !gone;
    const quietMs =
      Date.parse(at) - Math.max(Date.parse(lastSeen), Date.parse(record.actedAt ?? lastSeen));
    // Its session ended: it is a subagent that finished; or the harness session it ran under is
    // gone, which no later command of its own undoes (a new session notes its own, forgetHarness);
    // or it was last heard through a listener now gone and did nothing since. That last one is not
    // said of a wait alone that was cut while its session runs, until it gave no sign for
    // THERE_FOR_MS: a long step makes no otea call.
    const ended =
      done ||
      orphan ||
      (gone &&
        heardAt !== undefined &&
        Date.parse(lastSeen) <= Date.parse(heardAt) &&
        !(
          quietMs < THERE_FOR_MS &&
          // The time is for whoever has an item. The assistant's seat and the refiner's notes are
          // freed as soon as their wait is gone, so someone else hears the person.
          leased.has(name) &&
          roles.get(name) !== 'assistant' &&
          onlyItsWaitGone(name)
        ));
    // It was seen lately (a command-line agent between its commands); a profile given for it by
    // the person, with no sighting of its own, is no act.
    const active = connectedAt !== null && since(lastSeen, ACTIVE_WINDOW_MS);
    // It ran an otea command within the listening window: connected, though that is no work (P6-F1):
    // only a lease it holds makes it work. What it holds counts only while it is heard (P7-R3-10).
    const called = calledLately(record.actedAt, at);
    const declared = declaredOf.get(name);
    const mcp = mcpOf(record);
    const live = !ended && (listening || active || called);
    const attending = within(waits.get(name)) && !gone;
    const role = roles.get(name) ?? null;
    // The assistant's wait hears the person, not the boards' desk: it is never a board listener.
    const waiting = attending && role !== 'assistant';
    const sessionEnded = silenced(name);
    // The session it runs under runs now (its harness noted by the commands it ran, or a listener
    // of it) and it gave a sign lately: a long step with no otea call is no silence.
    // `ended`, never `sessionEnded`, is what says it is over here and in its status: the judgement
    // an item is shown by (leftAt). A wait its harness killed leaves a dead process noted while the
    // agent goes on: read as «away», the desk said «ana is doing it. No agent connected».
    const there =
      !ended &&
      quietMs < THERE_FOR_MS &&
      (listenerRuns(listeners.get(name), alive) || harnessThere(name));
    const status = agentStatus({
      live,
      // The assistant talks and keeps others at work: whatever it holds (a note of the Bandeja it
      // refines itself, an item it made) is never the work the person counts as «trabajando»
      // (field study 4, U7: with it dead, the top bar still said «1 trabajando»).
      holding: role === 'assistant' ? 0 : held.length,
      waiting,
      asking: askers.has(name) && holdsOnlyWhatItAsked(name, held),
      sessionEnded: ended,
      quietMs,
      there,
      noticed: noticed.has(name),
    });
    return {
      name,
      harness,
      harnessVersion,
      connectedAt,
      holding: held,
      lastSeen,
      actedAt: record.actedAt ?? null,
      boundAt: record.boundAt ?? null,
      heardAt: heardAt ?? null,
      live,
      status,
      quietSince: isQuiet({ status, noticed: noticed.has(name), quietMs })
        ? new Date(Date.parse(at) - quietMs).toISOString()
        : null,
      sessionEnded,
      ended,
      there,
      listening,
      waiting,
      attending,
      waitsOn: attending ? (scopes.get(name) ?? null) : null,
      waitsItem: attending ? (itemWaiters.get(name) ?? null) : null,
      waitsForPerson: attending && personWaiters.has(name),
      role,
      profile: declared ? profileView(declared.profile) : null,
      profileConfirmed: declared?.confirmed ?? false,
      profileChangedAt: profileChangedAt(db, name),
      mcpAt: mcpAt ?? null,
      mcpMissing: mcp === 'missing',
      mcp,
      folder: folder ?? null,
    };
  });
  return agents.sort(
    (a, b) =>
      Number(b.live) - Number(a.live) ||
      Date.parse(b.lastSeen) - Date.parse(a.lastSeen) ||
      a.name.localeCompare(b.name),
  );
}

// Whether `name` is a subagent's, as the guide has them named: another agent's name, then a role
// (claude-haiku-hacer, claude-haiku-integrar-2). A number alone after it is another session of the
// same agent (claude-2, as whoami hands it out), never a subagent.
export function isSubagent(name: string, names: readonly string[]): boolean {
  return names.some((parent) => {
    if (parent === name || !name.startsWith(`${parent}-`)) return false;
    return !/^\d+$/.test(name.slice(parent.length + 1));
  });
}

// What changes when an agent's presence does, leaving out `live`, which only time changes: the
// stream tells the UI to read the agents again when it differs. What time alone changes is
// livenessSignature's.
export function presenceSignature(db: DatabaseSync, now: Clock = systemClock): string {
  return presenceSignatureOf(listAgents(db, now));
}

// The same, of agents already read: a caller that also needs them for something else reads them
// once.
export function presenceSignatureOf(agents: readonly AgentPresence[]): string {
  const sorted = [...agents].sort((a, b) => a.name.localeCompare(b.name));
  return JSON.stringify(
    sorted.map((agent) => [
      agent.name,
      agent.harness,
      agent.holding,
      agent.lastSeen,
      agent.profile,
      agent.profileConfirmed,
      agent.waiting,
      agent.attending,
      agent.waitsOn,
      agent.waitsItem,
      agent.role,
      agent.mcp,
    ]),
  );
}

// When the agent last changed model or effort: a harness the client renamed is no change of its.
export function profileChangedAt(db: DatabaseSync, agent: string): string | null {
  const changes = selectProfileChanges(db, agent);
  const key = ({ profile }: (typeof changes)[number]) => `${profile.model} ${profile.effort}`;
  const keys = changes.map(key);
  const at = keys.findLastIndex((each, i) => i > 0 && each !== keys[i - 1]);
  return at < 0 ? null : (changes[at]?.at ?? null);
}

// What a session should call itself (otea whoami): the name it worked under before, when an agent
// of the same harness worked from this folder (or one inside or around it) and no session listens
// or holds a lease under it now, so a returning session keeps one name, even right after its last
// one closed; never a name a session listens or works under, so a second terminal never takes
// another's. `name`: the one to reuse, the most recently seen; `lately`: it acted moments ago (a
// command-line agent between its commands may still be at work), which the session is told;
// `others`, the rest that fit; `working`, the names connected now or handed to another session
// lately; `suggested`, when no name fits but this one's earlier name is taken, a free one of its
// stem to take instead; `harness`, the harness the name to reuse is known by (null when unknown),
// and `sameHarness`, whether it is the one the session named.
export type NameAdvice = {
  name: string | null;
  lately: boolean;
  others: string[];
  working: string[];
  suggested: string | null;
  harness: string | null;
  sameHarness: boolean;
  // What the name to reuse still holds from its last session: the session reusing it carries it on.
  holding: string[];
};

// A harness as one key, however it is written: "Claude Code" is claude-code, and "Open Code 2.0"
// is opencode, its version left out.
export const harnessKey = (name: string) =>
  name
    .toLowerCase()
    .replace(/[\s_-]*v?\d+(?:\.\d+)*$/, '')
    .replace(/[^a-z0-9]/g, '');

function sameFolder(a: string, b: string): boolean {
  const [x, y] = [pathKey(a, process.platform), pathKey(b, process.platform)];
  const inside = (outer: string, inner: string) =>
    inner === outer || inner.startsWith(outer.endsWith('/') ? outer : `${outer}/`);
  return inside(x, y) || inside(y, x);
}

export function nameFor(
  db: DatabaseSync,
  {
    folder,
    harness,
    session,
  }: { folder: string; harness?: string | undefined; session?: number | undefined },
  now: Clock = systemClock,
  processes: (pid: number) => boolean = processAlive,
): NameAdvice {
  const agents = listAgents(db, now, processes);
  const alive = runningProcesses(db, now, processes);
  const handed = handedOut(db, session, now(), alive);
  const working = [
    ...new Set([...agents.filter(({ live }) => live).map(({ name }) => name), ...handed]),
  ];
  const wanted = harness && harness.toLowerCase() !== 'cli' ? harnessKey(harness) : undefined;
  // The harnesses it is known by: its MCP client's, and the one its profile declares. A profile
  // declared for the command line (a test name, P6-R2-2) is known as cli; the command line it was
  // merely seen through says nothing of the harness behind it.
  const harnesses = (agent: AgentPresence) =>
    [agent.harness?.toLowerCase() === 'cli' ? null : agent.harness, agent.profile?.harness]
      .filter((each): each is string => Boolean(each))
      .map(harnessKey);
  // The best fit first: an agent whose harness is the one named, then one with a profile, then one
  // with none (a name seen only on a failed command, P2S-R2-3); the most recently seen within each.
  const rank = (agent: AgentPresence) =>
    wanted !== undefined && harnesses(agent).includes(wanted) ? 2 : agent.profile ? 1 : 0;
  // Busy: a lease, or another session listening under the name. The MCP server asking (`session`,
  // its process id) is no other session: a harness that keeps one server for its new sessions
  // (OpenCode does) asks through the server its agent was heard by. A server that is gone (its
  // harness was killed) is no session either.
  const listens = (agent: AgentPresence) => {
    if (!agent.listening) return false;
    const heard = selectListener(db, agent.name);
    if (!heard?.session) return true;
    return heard.session !== session && alive(heard.session);
  };
  // Its session ended (P4-R3-2), never a killed wait alone. Its lease is then the returning
  // session's to carry on, and its last acts no other terminal's.
  const ended = (agent: AgentPresence) => sessionOver(db, agent.name, now, processes);
  // A lease keeps a name busy only while its session is alive: one heard through nothing that
  // runs, quiet past the listening window, left it to whoever comes back under it (P7-R3-11).
  const holds = (agent: AgentPresence) =>
    agent.holding.length > 0 && !ended(agent) && sessionAlive(db, agent.name, now, processes);
  const busy = (agent: AgentPresence) => listens(agent) || holds(agent) || handed.has(agent.name);
  const earlier = agents
    // The assistant's name is its own (a session that starts as the assistant asks for it with
    // `whoami --role assistant`): a worker never wears it (D-17baf2).
    .filter((agent) => agent.role !== 'assistant')
    .filter((agent) => agent.connectedAt !== null && agent.folder !== null)
    .filter((agent) => sameFolder(agent.folder ?? '', folder))
    .filter((agent) => {
      const known = harnesses(agent);
      return wanted === undefined || known.length === 0 || known.includes(wanted);
    })
    .sort((a, b) => rank(b) - rank(a) || Date.parse(b.lastSeen) - Date.parse(a.lastSeen));
  const fits = earlier.filter((agent) => !busy(agent));
  const [first] = fits;
  const taken = first === undefined ? earlier[0] : undefined;
  const known = first ? (first.profile?.harness ?? first.harness) : null;
  return {
    name: first?.name ?? null,
    // Live on a lease alone, quiet with nothing running, it acted no moment ago.
    lately: first?.live === true && !ended(first) && sessionAlive(db, first.name, now, processes),
    holding: first?.holding ?? [],
    others: fits.slice(1).map(({ name }) => name),
    working: working.filter((name) => name !== first?.name),
    suggested: taken ? freeName(db, taken.name, handed) : null,
    harness: first && harnesses(first).length > 0 ? known : null,
    sameHarness: first !== undefined && wanted !== undefined && harnesses(first).includes(wanted),
  };
}

// What otea whoami tells a session (nameFor), and the name it hands it noted as handed out, so a
// session asking next is handed another one. The MCP server asking (`session`) is the process
// calling: it runs.
export function offerName(
  db: DatabaseSync,
  asking: { folder: string; harness?: string | undefined; session?: number | undefined },
  now: Clock = systemClock,
  alive: (pid: number) => boolean = processAlive,
): NameAdvice {
  const at = now();
  if (asking.session !== undefined) beatProcess(db, asking.session, () => at);
  const advice = nameFor(db, asking, () => at, alive);
  const name = advice.name ?? advice.suggested;
  if (name !== null) saveNameOffer(db, { name, at, session: asking.session ?? null });
  return advice;
}
