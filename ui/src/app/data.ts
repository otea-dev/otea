import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { PhoneOffer } from '../../../src/app/phone-offer.ts';
import type { AgentsLimit, AssistantLink } from '../../../src/core/assistant-link.ts';
import { withoutUndone } from '../../../src/core/board/history.ts';
import type { GuideView } from '../../../src/core/guide.ts';
import { FEED_DAY_MAX, FEED_SIZE, type FeedEvent, mergeFeed } from '../activity.ts';
import {
  fetchAssistant,
  fetchCollections,
  fetchEvents,
  fetchGuide,
  fetchItems,
  fetchPending,
  fetchPresets,
  fetchProject,
  fetchProjects,
  fetchSession,
} from '../api.ts';
import { currentProjectId } from '../base.ts';
import { forgetClosed } from '../components/review/unsent.ts';
import type { AssistantView } from '../conversation.ts';
import { heardStyle } from '../diagram-live/style-pref.ts';
import {
  type Connection,
  useBeat,
  useLasted,
  useLive,
  useReads,
  useRemote,
  useThrottled,
} from '../hooks.ts';
import { shownAssistant } from '../listening.ts';
import { useLiveStream } from '../live.ts';
import { flushMarks } from '../offline/marks-queue.ts';
import { flushQueue, queueAvailable } from '../offline/queue-store.ts';
import { type SyncState, useSync } from '../offline/sync-state.ts';
import type { Pending } from '../pending.ts';
import type { Agent } from '../presence.ts';
import type { Remote } from '../remote.ts';
import type { CollectionView, Item, PresetView, ProjectOverview, ProjectView } from '../types.ts';
import { useAgents } from '../use-agents.ts';

// Everything the app reads from the server, kept live (moved out of App.tsx): the stream, the
// items, the session, the project and the others on this machine, the boards and presets (read
// again when Studio writes), the agents, and the project's feed of events.

export type Session = {
  canWrite: boolean;
  canConfigure: boolean;
  canManageDevices: boolean;
  // Not read yet: nothing may be done, and nothing is said about what this browser may do.
  reading?: boolean;
};

export type LoadedData = {
  connection: Connection;
  // Tries the PC again now: the stream and every read (the offline line's Reintentar).
  retry: () => void;
  version: number;
  presence: number;
  now: number;
  session: Session;
  // Whether the PC answers, and when it last did: while it does not, the app shows the last data
  // it saw, read-only, and a capture goes to the queue (canCapture).
  sync: SyncState;
  // Otea has not answered for LOST_MS: what was last read of the assistant is not news.
  pcLost: boolean;
  canCapture: boolean;
  project?: ProjectView;
  projects?: ProjectOverview[];
  items: Remote<Item[]>;
  all: Item[];
  collections: CollectionView[];
  // The boards have been read once: a board missing from them is not there.
  collectionsReady: boolean;
  presets: PresetView[];
  presetsRemote: Remote<PresetView[]>;
  agents: Agent[] | null | undefined;
  // What waits for the person, as Otea counts it; undefined until the first answer.
  pending: Pending | undefined;
  // The first read of it has not answered yet.
  pendingLoading: boolean;
  // The project's assistant and what waits for it, as GET /api/assistant says; null while the
  // project has none, undefined until the first answer.
  assistant: AssistantView | null | undefined;
  // The project has no board of its own and no assistant: the desk opens on the assistant view
  // (first-open.ts). Undefined until the first answer.
  firstOpen: boolean | undefined;
  // The project has a published board of its own, as the server counts it (the empty project page
  // says «no boards yet» from this, never from its own count of the boards it was handed).
  ownBoards: boolean | undefined;
  // What decides whether the desk may tell the person there is a phone, as the server reads it
  // (src/app/phone-offer.ts); undefined until the first answer.
  phoneOffer: PhoneOffer | undefined;
  // How the assistant is connected: its state, model, plan and what it asks. What it is writing now is
  // apart (live.ts). Undefined until the first answer.
  assistantLink: AssistantLink | undefined;
  // Whether the assistant may start agents, and the most at once.
  agentsLimit: AgentsLimit | undefined;
  // What the person has seen of the on-screen guide and whether it is on, kept by the server for this
  // computer (src/core/guide.ts): undefined until the first answer.
  guide: GuideView | undefined;
  // What to add to this device's clock to get the PC's (ms), from the last answer of the assistant:
  // a phone adds it to its own time before it says how long ago the assistant did something.
  skew?: number;
  feed: FeedEvent[];
  // The feed has been read once: until then a day's recap would say zeros it does not know.
  feedLoaded: boolean;
  studioWrites: number;
  studioChanged(): void;
  // Every project read again now: something was done in one that is not on this server's stream.
  reloadProjects(): void;
};

const ready = <T>(r: Remote<T>): T | undefined => (r.status === 'ready' ? r.value : undefined);

// What the feed keeps whole: today and yesterday, the two days Te toca's recap may tell (recapOf).
const keptSince = (now: number): number => {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - 1);
  return d.getTime();
};

// The first look at the feed: the newest events, and as many more as it takes to reach back to the
// start of the day when the newest ones are all of today (a busy day holds more than FEED_SIZE).
export async function firstFeed(
  today: number,
  read: (latest: number) => Promise<FeedEvent[]>,
): Promise<FeedEvent[]> {
  let size = FEED_SIZE;
  let events = await read(size);
  while (
    events.length === size &&
    size < FEED_DAY_MAX &&
    Date.parse(events[0]?.at ?? '') >= today
  ) {
    size = Math.min(size * 3, FEED_DAY_MAX);
    events = await read(size);
  }
  return events;
}

// The project's latest events, then the ones after the last on every change.
// `loaded`: the first look has come back; before it the events are none, which is not a day with
// nothing in it.
export function useFeed(
  version: number,
  connection: Connection = 'live',
): { events: FeedEvent[]; loaded: boolean } {
  const [feed, setFeed] = useState<{ events: FeedEvent[]; loaded: boolean }>({
    events: [],
    loaded: false,
  });
  const current = useRef(feed);
  current.current = feed;
  const load = useCallback((signal: AbortSignal) => {
    const { loaded, events } = current.current;
    return loaded
      ? fetchEvents({ since: events.at(-1)?.id ?? 0 }, signal)
      : firstFeed(keptSince(Date.now()), (latest) => fetchEvents({ latest }, signal));
  }, []);
  useReads(
    load,
    version,
    connection,
    (arrived) => {
      const today = keptSince(Date.now());
      setFeed((was) => {
        const events = mergeFeed(was.events, arrived, today);
        // Nothing new: what reads the feed has nothing to work out again.
        return was.loaded && arrived.length === 0 ? was : { events, loaded: true };
      });
      current.current = {
        events: mergeFeed(current.current.events, arrived, today),
        loaded: true,
      };
    },
    () => undefined,
  );
  return useMemo(
    () => ({ events: withoutUndone(feed.events), loaded: feed.loaded }),
    [feed.events, feed.loaded],
  );
}

// When the boards are read again: on this window's Studio writes and on every change of the
// project, so a board published elsewhere (another window, the phone) draws its new fields by their
// names (P5-R3-9). Both counts only grow, so their sum changes whenever either does.
// `rereads`: how many times the boards were read again because an item named one the desk did not
// have (newlyUnknown). All three counts only grow.
export function boardsKey(studioWrites: number, version: number, rereads = 0): number {
  return studioWrites + version + rereads;
}

// The boards the items are on that the loaded boards do not include, each once.
export function unknownBoards(
  items: readonly Pick<Item, 'collection'>[],
  collections: readonly Pick<CollectionView, 'name'>[],
): string[] {
  const known = new Set(collections.map((board) => board.name));
  return [...new Set(items.map((item) => item.collection))].filter((name) => !known.has(name));
}

// A board made elsewhere while this page held older answers (or served them from the cache) left
// its items with a hidden step id and no type words. The boards are read again for a set of
// unknown ones the desk has not looked for yet, once: a board that stays unknown (an item whose
// board was archived) does not read them in a loop.
export function newlyUnknown(unknown: readonly string[], looked: string): string | undefined {
  const names = unknown.join('\n');
  return names !== '' && names !== looked ? names : undefined;
}

// Nuevo: online as the session allows; offline into the queue, where there is one, unless the
// session said no. A session never read while the PC answered stays unknown, and the queue still
// takes the capture: the PC refuses it later if it must, and the queue shows that (TS-6).
export function canCaptureNow({
  canWrite,
  offline,
  queue,
}: {
  canWrite: boolean | undefined;
  offline: boolean;
  queue: boolean;
}): boolean {
  if (!offline) return canWrite === true;
  return queue && canWrite !== false;
}

// At most one read of every project's state in this many ms, however fast the items change.
export const PROJECTS_READ_MS = 5_000;

// What waits for you is read at most this often as the project changes (the server also keeps the
// answer while nothing changed).
export const PENDING_READ_MS = 1_500;

// How long a cut lasts before the desk takes it that nothing can be known: past the browser's own
// retry of the stream (about 3 s), so a restart of a second or two says nothing.
export const LOST_MS = 5_000;

export function useAppData(): LoadedData {
  const { connection, version, presence, opened, retry } = useLive();
  const beat = useBeat(30_000);
  const now = useNow(beat);
  const items = useRemote(fetchItems, version, connection);
  // Asked again each time the stream is back and once a day: it keeps this browser signed in for a
  // month more, and a session taken meanwhile (the desktop app's) shows as signed in.
  const day = useBeat(24 * 3_600_000);
  const session = useRemote(fetchSession, opened + day, connection);
  const [studioWrites, setStudioWrites] = useState(0);
  const [rereads, setRereads] = useState(0);
  const looked = useRef('');
  // Boards and presets change seldom: a burst of changes reads them once a window. A write of this
  // page's Studio reads them at once.
  const boards = boardsKey(studioWrites, useThrottled(version, PENDING_READ_MS), rereads);
  const collections = useRemote(fetchCollections, boards, connection);
  const boardsRead = ready(collections);
  const itemsRead = ready(items);
  const unknown =
    boardsRead && itemsRead ? unknownBoards(itemsRead, boardsRead).join('\n') : undefined;
  useEffect(() => {
    if (unknown === undefined) return;
    if (unknown === '') looked.current = '';
    else if (newlyUnknown(unknown.split('\n'), looked.current) !== undefined) {
      looked.current = unknown;
      setRereads((n) => n + 1);
    }
  }, [unknown]);
  const presets = useRemote(fetchPresets, boards, connection);
  const project = useRemote(fetchProject, 0, connection);
  const owner = ready(project)?.id;
  useEffect(() => {
    if (owner !== undefined && itemsRead) forgetClosed(owner, itemsRead);
  }, [owner, itemsRead]);
  // Other projects are not on this server's stream: read again as this one changes, and on the beat.
  // The read looks at every project (its items, its agents), so a burst of changes asks once.
  const projectsVersion = useThrottled(version, PROJECTS_READ_MS);
  const [projectsAsked, setProjectsAsked] = useState(0);
  const reloadProjects = useCallback(() => setProjectsAsked((n) => n + 1), []);
  const projects = useRemote(
    fetchProjects,
    projectsVersion * 1000 + beat + projectsAsked * 1_000_000_000,
    connection,
  );
  const agents = useAgents(version, presence, connection);
  // An assistant gone offline sends presence, not a change: both read it again (both only grow).
  // A burst of changes (an agent at work writes often) reads it once per window, the last one.
  const pendingKey = useThrottled(version + presence, PENDING_READ_MS);
  const pending = useRemote(fetchPending, pendingKey, connection);
  // The assistant's state is read here once, on the same trigger, and every screen shows this one:
  // the rail, Hablar, Te toca, the phone's sheet (s-real2, D-51081c: Hablar kept «conectado» after
  // the agents menu had dropped it, because it read the state only when an item changed).
  const assistant = useRemote(fetchAssistant, pendingKey, connection);
  // The person's diagram style comes with it: handed to the store the canvas and Preferences read.
  const assistantRead = ready(assistant);
  useEffect(() => {
    if (assistantRead) heardStyle(assistantRead.diagramStyle);
  }, [assistantRead]);
  // What the person has seen of the guide is the machine's, so any tab's or the phone's write reaches
  // this page as a change of the stream, and it is read again with each.
  const guide = useRemote(fetchGuide, pendingKey, connection);
  useLiveStream(ready(assistant)?.link?.mode === 'direct' && connection === 'live');
  const feed = useFeed(version, connection);
  const studioChanged = useCallback(() => setStudioWrites((n) => n + 1), []);
  // The PC is back (the live stream reconnected): what was captured without it goes now.
  useEffect(() => {
    if (connection === 'live') {
      void flushQueue();
      void flushMarks();
    }
  }, [connection]);
  const s = ready(session);
  const sync = useSync();
  const pcLost = useLasted(sync.offline || connection === 'reconnecting', LOST_MS);
  const told = ready(assistant);
  const shown = useMemo(() => shownAssistant(told?.assistant, told?.link), [told]);
  const data: LoadedData = {
    connection,
    retry,
    version,
    presence,
    now,
    session: {
      canWrite: s?.canWrite === true && !sync.offline,
      canConfigure: s?.canConfigure === true,
      canManageDevices: s?.canManageDevices === true,
      reading: session.status === 'loading',
    },
    sync,
    pcLost,
    canCapture: canCaptureNow({
      canWrite: s?.canWrite,
      offline: sync.offline,
      // Outside any project (`/` with nothing saved) a capture has nowhere to go.
      queue: queueAvailable() && currentProjectId() !== undefined,
    }),
    items,
    all: ready(items) ?? [],
    collections: ready(collections) ?? [],
    collectionsReady: collections.status === 'ready',
    presets: ready(presets) ?? [],
    presetsRemote: presets,
    agents,
    pending: ready(pending),
    pendingLoading: pending.status === 'loading',
    assistant: shown,
    firstOpen: ready(assistant)?.firstOpen,
    ownBoards: ready(assistant)?.ownBoards,
    phoneOffer: ready(assistant)?.phone,
    assistantLink: ready(assistant)?.link,
    agentsLimit: ready(assistant)?.agents,
    guide: ready(guide),
    skew: ready(assistant)?.skew ?? 0,
    feed: feed.events,
    feedLoaded: feed.loaded,
    studioWrites,
    studioChanged,
    reloadProjects,
  };
  const p = ready(project);
  if (p) data.project = p;
  const ps = ready(projects);
  if (ps) data.projects = ps;
  return data;
}

// The time, read again on each beat.
function useNow(beat: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (beat > 0) setNow(Date.now());
  }, [beat]);
  return now;
}
