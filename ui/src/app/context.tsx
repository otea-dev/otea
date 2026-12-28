import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import type { PhoneOffer } from '../../../src/app/phone-offer.ts';
import type { AgentsLimit, AssistantLink } from '../../../src/core/assistant-link.ts';
import type { GuideView } from '../../../src/core/guide.ts';
import type { Proposal } from '../../../src/core/note-place.ts';
import type { FeedEvent } from '../activity.ts';
import { answerUndoable } from '../answer-undo.ts';
import {
  type AnswerGiven,
  clearWaitingOn,
  type LandAnswer,
  landItem,
  linkItems,
  type MoveChoiceInput,
  markWaitingOn,
  moveItem,
  type NoteAnchorInput,
  postAnswer,
  postNote,
  editNote as postNoteEdit,
  withdrawNote as postNoteWithdraw,
  changeProposal as postProposalChange,
  postSendBack,
  postUnanswer,
  postWaive,
  reassignItem,
  reopenDropped,
  restartItem,
  resumeItem,
  undoMove,
  undoRelease,
  unlinkItems,
  updateItemFields,
} from '../api.ts';
import type { IntakeParent } from '../components/NewItemForm.tsx';
import type { AssistantView } from '../conversation.ts';
import { type Connection, usePhone, useRoute, useShort } from '../hooks.ts';
import { announce, cleared, retireToast, toast } from '../kit/pop/toast.tsx';
import { rowOf } from '../lanes/dom.ts';
import { landed } from '../motion/bus.ts';
import type { SyncState } from '../offline/sync-state.ts';
import type { Pending } from '../pending.ts';
import type { Agent } from '../presence.ts';
import { linkRequestOf, unlinkRequestOf } from '../relations.ts';
import type { Remote } from '../remote.ts';
import { hashOf, type Route, type ViewRoute } from '../selection.ts';
import type {
  CollectionView,
  Item,
  PresetView,
  ProjectOverview,
  ProjectView,
  RelatedItem,
  RelationView,
  TypeView,
} from '../types.ts';
import { type Session, useAppData } from './data.ts';
import { Q } from './queue.ts';
import { followRoute, workspace } from './workspace.ts';

// The app's shared state and actions (SPEC §6.3): every slice reads the data and acts through here.

export type AppData = {
  connection: Connection;
  version: number;
  // A 30 s beat.
  now: number;
  session: Session;
  // Whether the PC answers and when it last did; while it does not, writes wait (read-only) and
  // a quick capture goes to the queue, where the app can keep one.
  sync: SyncState;
  // The cut has lasted (data.ts): the desk says nothing of the assistant (listening.ts).
  pcLost?: boolean;
  // Tries the PC again now (the offline line's Reintentar).
  retry: () => void;
  canCapture: boolean;
  project?: ProjectView;
  projects?: ProjectOverview[];
  items: Remote<Item[]>;
  all: Item[];
  collections: CollectionView[];
  // The boards have been read once: a board missing from them is not there.
  collectionsReady: boolean;
  collectionOf(name: string): CollectionView | undefined;
  presets: PresetView[];
  // The presets as loaded (the module catalog shows their loading); bumps when Studio writes.
  presetsRemote: Remote<PresetView[]>;
  studioWrites: number;
  agents: Agent[] | null | undefined;
  // What waits for the person, as Otea counts it (questions of the Bandeja and of the assistant
  // beside the items): undefined until the first answer.
  pending?: Pending | undefined;
  // The first read of pending has not answered yet (a read that failed is not loading).
  pendingLoading?: boolean | undefined;
  // The assistant's state and what waits for it: the one every screen shows (undefined until read,
  // null while the project has none).
  assistant?: AssistantView | null | undefined;
  // The project is at its first open (no board of its own, no assistant): undefined until read.
  firstOpen?: boolean | undefined;
  // The project has a board of its own, as the server counts it: undefined until read.
  ownBoards?: boolean | undefined;
  // What decides whether the person may be told there is a phone: undefined until read.
  phoneOffer?: PhoneOffer | undefined;
  // How the assistant is connected (src/core/assistant-link.ts): undefined until read. What it is
  // writing now is `useLiveTurn` (live.ts).
  assistantLink?: AssistantLink | undefined;
  // Whether the assistant may start agents, and the most at once: undefined until read.
  agentsLimit?: AgentsLimit | undefined;
  // The on-screen guide: what the person has seen and whether it is on (src/core/guide.ts): undefined
  // until read.
  guide?: GuideView | undefined;
  // What to add to this device's clock to get the PC's (ms); 0 or absent when unknown.
  skew?: number;
  // The latest 200 project events, merged live.
  feed: FeedEvent[];
  feedLoaded: boolean;
  route: Route;
  phone: boolean;
  // A screen too short for the strips over a conversation (a phone on its side): they fold.
  short: boolean;
};

export type AppActions = {
  // Goes to a view, with nothing open.
  go(view: ViewRoute): void;
  // Opens an item in the current view when its row is there, else on its board.
  openItem(id: string): void;
  closeItem(): void;
  // A Q-ordered move. With a toast message, the toast offers Deshacer: the server takes the move
  // back while the toast is up, whatever the workflow allows. `choice`: on a board item that
  // carries options, the one you pick with this approval (kept as its own event).
  move(
    id: string,
    to: string,
    reason?: string,
    toast?: string,
    choice?: MoveChoiceInput,
    // The hand-off the approval or the send-back was pressed on: the server refuses another.
    handIn?: string,
  ): Promise<void>;
  // Fills fields of an item as the person, keyed by part id.
  update(id: string, fields: Record<string, string>): Promise<void>;
  // A note to the agent doing the item's step, optionally on a piece of evidence; it moves nothing.
  note(id: string, text: string, anchor?: NoteAnchorInput): Promise<void>;
  // The review's send-back as one request (its notes, the verdicts and the move), with the same
  // notice and Deshacer as a move made on the page.
  sendBack(
    id: string,
    review: Parameters<typeof postSendBack>[1],
    key: string,
    toast: string,
  ): Promise<void>;
  // A review comment of the review still open, changed or taken back before it goes.
  editNote(id: string, note: number, text: string): Promise<void>;
  withdrawNote(id: string, note: number): Promise<void>;
  // A change proposed on a diagram, asked for differently before it goes: the same note.
  changeProposal(id: string, note: number, proposal: Proposal): Promise<void>;
  // Your answer to an agent's question (your words, one of its options, or the decision left to
  // it): the turn goes back to it, with no move to undo.
  answer(id: string, given: AnswerGiven, toast?: string): Promise<void>;
  // You let the item go on without a file its step asks for (by the part's name).
  waive(id: string, part: string, reason: string, toast?: string): Promise<void>;
  // A stuck item: back in the queue of its step (restart), or left for an agent (reassign). Both
  // run as any change does (the lists' handoff), then the toast offers Deshacer: the lease that
  // ran out comes back while the toast is up.
  restart(id: string, toast: string): Promise<void>;
  // «Try again» on an approved item Otea could not land: what `otea land` does, answered now with
  // what happened (never queued; the item itself is read again through the feed).
  land(id: string): Promise<LandAnswer>;
  reassign(id: string, agent: string, toast: string): Promise<void>;
  // An item an agent set aside for later, taken up again (Retomar): nothing moves, so the toast
  // comes at once, with nothing to undo.
  resume(id: string, toast: string): Promise<void>;
  // An item that waits for you, marked as waiting on someone else (who, in your words), and taken
  // back to your turn: nothing moves, so the toast comes at once (D-2e8543).
  waitOn(id: string, who: string, toast: string): Promise<void>;
  takeBack(id: string, toast: string): Promise<void>;
  // A discard taken back (Reabrir): the item returns to the state it left, so it reads as before.
  reopenDropped(id: string, toast: string): Promise<void>;
  link(id: string, kind: RelationView, other: string): Promise<void>;
  unlink(id: string, relation: RelatedItem): Promise<void>;
  newItem(o?: { board?: string; parent?: IntakeParent }): void;
  openActivity(): void;
  closeActivity(): void;
  openConnect(): void;
  closeConnect(): void;
  // An agent's sheet beside the list, in place of any open item.
  openAgent(name: string): void;
  closeAgent(): void;
  studioChanged(): void;
  // Every project read again now (the answer given to a question of another one).
  reloadProjects(): void;
};

export type App = AppData & AppActions;

const AppContext = createContext<App | null>(null);

const LISTS = new Set(['toca', 'atasco', 'board', 'projects']);

// The type an item follows, from its board.
export function typeOfItem(
  item: Pick<Item, 'collection' | 'type'>,
  collectionOf: (name: string) => CollectionView | undefined,
): TypeView | undefined {
  const types = collectionOf(item.collection)?.types ?? [];
  return types.find((t) => t.name === item.type) ?? types[0];
}

// The route that opens an item: the current list's when the item's row is in it, else its board.
// Over Triage it always opens there: the pass stays as it was under it, and closing the item goes
// back to it (P7-R3-2).
export function routeToOpen(
  route: Route,
  item: Pick<Item, 'id' | 'collection'>,
  inView: boolean,
): Route {
  if (route.view === 'triage') return { view: 'triage', item: item.id };
  if (LISTS.has(route.view) && inView) {
    const { item: _open, ...view } = route;
    return { ...view, item: item.id } as Route;
  }
  if (!item.collection) return { view: 'toca', item: item.id };
  return { view: 'board', board: item.collection, item: item.id };
}

// The move whose toast offers Deshacer: where the item was and where the move put it. An item found
// anywhere else has gone past it (an agent took an approved one on to Done), and the toast that
// still offered to undo it goes (D-a2a21a).
type OfferedUndo = { id: string; from: string; to: string };
let offered: OfferedUndo | null = null;

export function passedOffer(o: OfferedUndo, state: string): boolean {
  return state !== o.from && state !== o.to;
}

const go = (route: Route) => {
  const hash = hashOf(route);
  if (window.location.hash !== hash) window.location.hash = hash;
};

export function AppProvider({ children }: { children: ReactNode }) {
  const data = useAppData();
  const route = useRoute();
  const phone = usePhone();
  const short = useShort();
  const ref = useRef({ data, route });
  ref.current = { data, route };

  // The new item page belongs to where it was opened: going anywhere else puts it away.
  const place = hashOf(route);
  const placeAt = useRef(route);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the place is the route, by its hash
  useEffect(() => {
    followRoute(workspace, placeAt.current, route);
    placeAt.current = route;
  }, [place]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: on each read of the items
  useEffect(() => {
    if (!offered) return;
    const now = data.all.find((each) => each.id === offered?.id);
    if (!now || !passedOffer(offered, now.state)) return;
    retireToast(offered.id);
    offered = null;
  }, [data.all]);

  // The item's title, for a screen reader to hear with the notice of what the person did to it (the
  // notice itself shows the id and one short line).
  const heard = useCallback((id: string): { title?: string } => {
    const title = ref.current.data.all.find((each) => each.id === id)?.title;
    return title ? { title } : {};
  }, []);

  const collectionOf = useCallback(
    (name: string) => ref.current.data.collections.find((c) => c.name === name),
    [],
  );

  const actions = useMemo<AppActions>(
    () => ({
      go(view) {
        workspace.set({ intake: null });
        go(view);
      },
      openItem(id) {
        const { data: d, route: r } = ref.current;
        const item = d.all.find((each) => each.id === id);
        workspace.set({ intake: null });
        go(routeToOpen(r, item ?? { id, collection: '' }, !!rowOf(id) || !item));
      },
      closeItem() {
        const { item: _open, ...view } = ref.current.route;
        go(view as ViewRoute);
      },
      async move(id, to, reason = '', message, choice, handIn) {
        const before = ref.current.data.all.find((each) => each.id === id);
        await Q.run(() => moveItem(id, to, reason, choice, handIn));
        // The same move tried again went through: the failure it left stands no more.
        cleared(`move:${id}`);
        if (message === undefined) return;
        // Line, then surface, then content: the toast comes once the item has landed.
        await landed();
        const back = before?.state;
        offered = back ? { id, from: back, to } : null;
        toast({
          msg: message,
          id,
          ...heard(id),
          ...(back ? { undo: () => void Q.run(() => undoMove(id, back)) } : {}),
        });
      },
      async update(id, fields) {
        await Q.run(() => updateItemFields(id, fields));
      },
      async note(id, text, anchor) {
        await Q.run(() => postNote(id, text, anchor));
      },
      async sendBack(id, review, key, message) {
        const before = ref.current.data.all.find((each) => each.id === id);
        const done = await Q.run(() => postSendBack(id, review, key));
        cleared(`move:${id}`);
        await landed();
        const back = before?.state;
        offered = back ? { id, from: back, to: done.item.state } : null;
        toast({
          msg: message,
          id,
          ...heard(id),
          ...(back ? { undo: () => void Q.run(() => undoMove(id, back)) } : {}),
        });
      },
      async editNote(id, note, text) {
        await Q.run(() => postNoteEdit(id, note, text));
      },
      async withdrawNote(id, note) {
        await Q.run(() => postNoteWithdraw(id, note));
      },
      async changeProposal(id, note, proposal) {
        await Q.run(() => postProposalChange(id, note, { kind: 'proposal', ...proposal }));
      },
      async answer(id, given, message) {
        // A tap on a dropping option dropped the item as that answer: its Deshacer reopens the item
        // (the answer itself is not taken back).
        const asked = ref.current.data.all.find((each) => each.id === id)?.asks;
        const drops = asked?.drops ?? [];
        const later = asked?.later ?? [];
        await Q.run(() => postAnswer(id, given));
        if (message === undefined) return;
        await landed();
        // A tap on an option can be taken back while the toast stands (Deshacer, Ctrl+Z).
        toast({
          msg: message,
          id,
          ...heard(id),
          ...(answerUndoable(given, drops, later)
            ? {
                undo: () =>
                  void Q.run(() => postUnanswer(id)).catch((error: unknown) =>
                    toast({
                      msg: error instanceof Error ? error.message : String(error),
                      id,
                      fail: `undo:${id}`,
                    }),
                  ),
              }
            : 'option' in given && drops.includes(given.option)
              ? {
                  undo: () =>
                    void Q.run(() => reopenDropped(id)).catch((error: unknown) =>
                      toast({
                        msg: error instanceof Error ? error.message : String(error),
                        id,
                        fail: `undo:${id}`,
                      }),
                    ),
                }
              : {}),
        });
      },
      async waive(id, part, reason, message) {
        await Q.run(() => postWaive(id, part, reason));
        if (message === undefined) return;
        await landed();
        // The item's page shows the part waived: only a reader of the screen is told.
        announce(message);
      },
      async land(id) {
        const answer = await landItem(id);
        await landed();
        return answer;
      },
      async restart(id, message) {
        await Q.run(() => restartItem(id));
        await landed();
        toast({ msg: message, id, ...heard(id), undo: () => void Q.run(() => undoRelease(id)) });
      },
      async reassign(id, agent, message) {
        await Q.run(() => reassignItem(id, agent));
        await landed();
        toast({ msg: message, id, ...heard(id), undo: () => void Q.run(() => undoRelease(id)) });
      },
      async resume(id, message) {
        await Q.run(() => resumeItem(id));
        toast({ msg: message, id, ...heard(id) });
      },
      async waitOn(id, who, message) {
        await Q.run(() => markWaitingOn(id, who));
        toast({ msg: message, id, ...heard(id), undo: () => void Q.run(() => clearWaitingOn(id)) });
      },
      async takeBack(id, message) {
        await Q.run(() => clearWaitingOn(id));
        // The row moves back to the list where the person is looking: only a reader is told.
        announce(message);
      },
      async reopenDropped(id, message) {
        await Q.run(() => reopenDropped(id));
        await landed();
        toast({ msg: message, id, ...heard(id) });
      },
      async link(id, kind, other) {
        await Q.run(() => linkItems(linkRequestOf(id, kind, other)));
      },
      async unlink(id, relation) {
        await Q.run(() => unlinkItems(unlinkRequestOf(id, relation)));
      },
      newItem(o = {}) {
        workspace.set({ intake: o });
      },
      openActivity: () => workspace.set({ activity: true }),
      closeActivity: () => workspace.set({ activity: false }),
      openConnect: () => workspace.set({ connect: true }),
      closeConnect: () => workspace.set({ connect: false }),
      openAgent(name) {
        workspace.set({ intake: null, agent: name });
        const { item: open, ...view } = ref.current.route;
        if (open) go(view as ViewRoute);
      },
      closeAgent: () => workspace.set({ agent: null }),
      studioChanged: () => ref.current.data.studioChanged(),
      reloadProjects: () => ref.current.data.reloadProjects(),
    }),
    [heard],
  );

  const value: App = {
    connection: data.connection,
    version: data.version,
    now: data.now,
    session: data.session,
    sync: data.sync,
    pcLost: data.pcLost,
    retry: data.retry,
    canCapture: data.canCapture,
    ...(data.project ? { project: data.project } : {}),
    ...(data.projects ? { projects: data.projects } : {}),
    items: data.items,
    all: data.all,
    collections: data.collections,
    collectionsReady: data.collectionsReady,
    collectionOf,
    presets: data.presets,
    presetsRemote: data.presetsRemote,
    studioWrites: data.studioWrites,
    agents: data.agents,
    pending: data.pending,
    pendingLoading: data.pendingLoading,
    assistant: data.assistant,
    firstOpen: data.firstOpen,
    ownBoards: data.ownBoards,
    phoneOffer: data.phoneOffer,
    assistantLink: data.assistantLink,
    agentsLimit: data.agentsLimit,
    guide: data.guide,
    ...(data.skew === undefined ? {} : { skew: data.skew }),
    feed: data.feed,
    feedLoaded: data.feedLoaded,
    route,
    phone,
    short,
    ...actions,
  };
  return <AppValue value={value}>{children}</AppValue>;
}

// The same app, to be asked for one thing of it: a piece drawn many times over (a row of a long
// thread) is drawn again only when what it asked for changed, not on every change of the app.
type Store = { read: () => App; subscribe: (tell: () => void) => () => void };
const StoreContext = createContext<Store | null>(null);

function AppValue({ value, children }: { value: App; children: ReactNode }) {
  const held = useRef(value);
  held.current = value;
  const [{ store, told }] = useState(() => {
    const listeners = new Set<() => void>();
    const store: Store = {
      read: () => held.current,
      subscribe: (tell) => {
        listeners.add(tell);
        return () => listeners.delete(tell);
      },
    };
    const told = () => {
      for (const tell of listeners) tell();
    };
    return { store, told };
  });
  useLayoutEffect(() => {
    if (value) told();
  }, [value, told]);
  return (
    <StoreContext.Provider value={store}>
      <AppContext.Provider value={value}>{children}</AppContext.Provider>
    </StoreContext.Provider>
  );
}

// `pick` gives the same value for the same app: a part of it, or something worked out once.
export function useAppPick<T>(pick: (app: App) => T): T {
  const store = useContext(StoreContext);
  if (!store) throw new Error('useAppPick outside AppProvider');
  const read = () => pick(store.read());
  return useSyncExternalStore(store.subscribe, read, read);
}

const idsOf = new WeakMap<readonly Item[], ReadonlySet<string>>();
let lastIds: ReadonlySet<string> = new Set();

// The ids of the project's items, the very same set while no item comes or goes.
function knownItems(app: App): ReadonlySet<string> {
  let ids = idsOf.get(app.all);
  if (!ids) {
    const next = new Set(app.all.map((item) => item.id));
    const same = next.size === lastIds.size && [...next].every((id) => lastIds.has(id));
    ids = same ? lastIds : next;
    lastIds = ids;
    idsOf.set(app.all, ids);
  }
  return ids;
}

export const useKnownItems = (): ReadonlySet<string> => useAppPick(knownItems);

// For a piece that is also drawn outside the app (a test, a preview): null there.
export const useAppIfAny = (): App | null => useContext(AppContext);

export function useApp(): App {
  const app = useContext(AppContext);
  if (!app) throw new Error('useApp outside AppProvider');
  return app;
}

// The app when there is one around: a part drawn on its own (the reader in a test) goes without.
export const useAppAround = (): App | null => useContext(AppContext);

// The app as a reader sees it: what is under it acts as a browser that cannot write (an item of
// an archived board).
// `collection`: the archived board's, which no list holds, read by its name.
export function ReadOnly({
  on,
  collection,
  children,
}: {
  on: boolean;
  collection?: CollectionView | undefined;
  children: ReactNode;
}) {
  const app = useApp();
  const value = useMemo(() => {
    if (!on) return app;
    const session = { ...app.session, canWrite: false };
    if (!collection) return { ...app, session };
    const collectionOf = (name: string) =>
      name === collection.name ? collection : app.collectionOf(name);
    return { ...app, session, collectionOf };
  }, [app, on, collection]);
  return <AppValue value={value}>{children}</AppValue>;
}

// For tests and previews: a provider over given data.
export function AppTestProvider({ value, children }: { value: App; children: ReactNode }) {
  return <AppValue value={value}>{children}</AppValue>;
}
