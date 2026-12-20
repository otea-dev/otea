import { GUIDE_MOMENTS, type GuideGroup, type GuideId, groupOf } from '../../../src/core/guide.ts';
import { isStuck, waitsForPerson } from '../../../src/core/waiting.ts';
import type { App } from '../app/context.tsx';
import type { BoardSummary } from '../board-studio/api.ts';
import { agentsHere, assistantHere } from '../listening.ts';
import { roundOf } from '../rounds.ts';
import type { Route, ViewRoute } from '../selection.ts';
import { lanesPressed, storedLook } from '../views/hablar/sides-look.ts';

// The on-screen guide's moments as the desk tells them (G1): for each, when it is due, what it lights
// and where it goes. A new moment is one entry here (and its words in the catalogs, its place in
// src/core/guide.ts and what the history says of it in src/app/guide-known.ts); nothing else moves.
//
// `due` reads only what the desk already has (the app's own state), never a count of its own: a moment
// is due when its thing is in play. It is told only when what it lights is also on the screen (the
// engine finds each name in `lights` as a `data-guide` on the real element), so a moment whose thing is
// not in sight waits, and goes away unseen if the thing leaves.

// How many days something of the person's waits before the guide says they can mark it as waiting on
// someone else. Three: a review or a decision that sits a day or two is ordinary (a night, a weekend
// day), and a teammate asked in that time has had the chance to answer; at three days it is stuck on
// someone else more often than it is just not done yet, and still early enough that the person did
// not forget what they asked.
export const WAIT_DAYS = 3;
const DAY_MS = 24 * 60 * 60_000;

export type GuideFacts = {
  phone: boolean;
  route: Route;
  // The assistant has been read and the project has none.
  noAssistant: boolean;
  // An assistant is connected (listening or not): the conversation and the agents have a meaning.
  assistantHere: boolean;
  // An agent is connected (the agents' pill has someone to list).
  agentsHere: boolean;
  ownBoards: boolean;
  // The board open on this page is one of the person's own, published (never Requests).
  onOwnBoard: boolean;
  // The first of their own published boards, by name, to go to; and by Studio id, for its editor.
  firstBoard: { name: string; id: string } | undefined;
  // The item open on this page, when an agent holds it now.
  heldHere: boolean;
  // The item open on this page waits for their review.
  reviewHere: boolean;
  // The item open on this page came back (round two or later) and waits for them.
  returnedHere: boolean;
  // The item open on this page gave no sign and nobody is on it (stuck).
  quietHere: boolean;
  // The item open on this page has waited for them for WAIT_DAYS days or more.
  waitedHere: boolean;
  // Something waits for their decision in Te toca (an item on their turn).
  waits: boolean;
  // The first item that waits for them, and the first that an agent holds, to go to.
  firstWaiting: { id: string; board: string } | undefined;
  firstHeld: { id: string; board: string } | undefined;
  firstReview: { id: string; board: string } | undefined;
  firstReturned: { id: string; board: string } | undefined;
  firstStuck: { id: string; board: string } | undefined;
  firstWaited: { id: string; board: string } | undefined;
  // A phone is paired (true), none is (false), or it has not been read.
  phonePaired: boolean | undefined;
  canPair: boolean;
  // What a phone could be told (src/app/phone-offer.ts): whether this computer can send it notices.
  notices: boolean;
  // Their assistant drafted another board next to the one they have, and it waits for them.
  proposal: boolean;
  // They can create boards (the sidebar's «Nuevo tablero» is there).
  canCreateBoards: boolean;
  // The page is the editor of a published board and it has changes not published.
  editing: boolean;
  // The editor of a board is open (Studio's board page).
  inEditor: boolean;
  // The desktop app: its window was closed to the system tray and is in sight again.
  trayClosed: boolean;
  // This is the desktop app (a bridge says so): the tray is a thing it has.
  desktopApp: boolean;
  // The lanes of the conversation stand together on a device that never pressed the button.
  lanesNews: boolean;
};

export type Where = { here: true } | { route: ViewRoute & { item?: string } } | null;

export type Moment = {
  id: GuideId;
  group: GuideGroup;
  desk?: true;
  // The `data-guide` names it lights, on a computer and on a phone.
  lights: { desk: readonly string[]; phone: readonly string[] };
  due(f: GuideFacts): boolean;
  // Where the page of the guide takes the person to see it: null while its thing does not exist.
  where(f: GuideFacts): Where;
  // The moment «Seguir» goes on to at once.
  next?: GuideId;
  // The «Pregúntale más» button needs an assistant to ask.
  asks: boolean;
};

const view = (route: Route, ...names: string[]) => names.includes(route.view);

const at = (id: string, board: string) => ({ route: { view: 'board' as const, board, item: id } });

export const MOMENTS: readonly Moment[] = [
  {
    id: 'start',
    group: 'start',
    // On a phone the card is as tall as the room there is: the steps and the button that copy are lit.
    lights: { desk: ['start'], phone: ['start-steps', 'start-copy'] },
    due: (f) => f.noAssistant && view(f.route, 'hablar'),
    where: (f) => (f.noAssistant ? { route: { view: 'hablar' } } : null),
    asks: false,
  },
  {
    id: 'talk',
    group: 'start',
    lights: { desk: ['talk-thread', 'talk-box'], phone: ['talk-box'] },
    due: (f) => f.assistantHere && view(f.route, 'hablar'),
    where: (f) => (f.assistantHere ? { route: { view: 'hablar' } } : null),
    next: 'agents',
    asks: true,
  },
  {
    id: 'agents',
    group: 'start',
    lights: { desk: ['agents'], phone: ['agents'] },
    due: (f) => f.assistantHere,
    where: (f) => (f.assistantHere ? { here: true } : null),
    asks: true,
  },
  {
    id: 'board',
    group: 'first',
    lights: { desk: ['board-steps'], phone: ['board-steps'] },
    // Their own published board, never the Requests board every project has.
    due: (f) => f.onOwnBoard,
    where: (f) =>
      f.firstBoard === undefined ? null : { route: { view: 'board', board: f.firstBoard.name } },
    asks: true,
  },
  {
    id: 'task',
    group: 'first',
    lights: { desk: ['leave-note'], phone: ['leave-note'] },
    due: (f) => f.heldHere,
    where: (f) => (f.firstHeld === undefined ? null : at(f.firstHeld.id, f.firstHeld.board)),
    asks: true,
  },
  {
    id: 'toca',
    group: 'first',
    lights: { desk: ['toca-row'], phone: ['toca-row'] },
    due: (f) => f.waits && view(f.route, 'toca') && f.route.item === undefined,
    where: (f) => (f.firstWaiting === undefined ? null : { route: { view: 'toca' } }),
    asks: true,
  },
  {
    id: 'review',
    group: 'first',
    lights: { desk: ['review-acts'], phone: ['review-dock'] },
    due: (f) => f.reviewHere,
    where: (f) => (f.firstReview === undefined ? null : at(f.firstReview.id, f.firstReview.board)),
    asks: true,
  },
  {
    id: 'round2',
    group: 'later',
    lights: { desk: ['compare'], phone: ['compare'] },
    due: (f) => f.returnedHere,
    where: (f) =>
      f.firstReturned === undefined ? null : at(f.firstReturned.id, f.firstReturned.board),
    asks: true,
  },
  {
    id: 'quiet',
    group: 'later',
    lights: { desk: ['stuck-acts'], phone: ['stuck-acts'] },
    due: (f) => f.quietHere,
    where: (f) => (f.firstStuck === undefined ? null : at(f.firstStuck.id, f.firstStuck.board)),
    asks: true,
  },
  {
    id: 'waiting',
    group: 'later',
    desk: true,
    lights: { desk: ['wait-on'], phone: [] },
    due: (f) => f.waitedHere,
    where: (f) => (f.firstWaited === undefined ? null : at(f.firstWaited.id, f.firstWaited.board)),
    asks: true,
  },
  {
    id: 'nofit',
    group: 'later',
    desk: true,
    lights: { desk: ['new-board'], phone: [] },
    due: (f) => f.proposal && f.canCreateBoards,
    where: (f) => (f.proposal && f.canCreateBoards ? { here: true } : null),
    asks: true,
  },
  {
    id: 'tray',
    group: 'later',
    desk: true,
    // Not a thing of the page: the window drew a picture of the system's tray for it (GuideHost).
    lights: { desk: ['tray'], phone: [] },
    due: (f) => f.trayClosed,
    where: (f) => (f.desktopApp ? { here: true } : null),
    asks: true,
  },
  {
    id: 'editor',
    group: 'later',
    desk: true,
    lights: { desk: ['try'], phone: [] },
    // They changed a published board and it is not published yet: that is the time to try it.
    due: (f) => f.inEditor && f.editing,
    where: (f) =>
      f.firstBoard === undefined || !f.canCreateBoards
        ? null
        : { route: { view: 'studio', page: { kind: 'board', board: f.firstBoard.id } } },
    asks: true,
  },
  {
    id: 'lanes',
    group: 'news',
    lights: { desk: ['lanes-switch'], phone: ['lanes-switch'] },
    due: (f) => f.lanesNews && view(f.route, 'hablar'),
    where: () => ({ route: { view: 'hablar' } }),
    asks: true,
  },
];

// The moments of the list, each with its entry here (the list of the core is the one that says which
// exist; a moment with no entry here would be told by no desk).
export function momentOf(id: GuideId): Moment {
  const found = MOMENTS.find((m) => m.id === id);
  if (!found) throw new Error(`the guide has no moment ${id}`);
  return found;
}

export const GROUPS: readonly GuideGroup[] = ['start', 'first', 'later', 'news'];

export const listed = (phone: boolean) =>
  GUIDE_MOMENTS.filter((m) => !(phone && 'desk' in m)).map((m) => momentOf(m.id));

// The group the page lists a moment in (the news of old versions rest in their own).
export const groupFor = (id: GuideId): GuideGroup => {
  const entry = GUIDE_MOMENTS.find((m) => m.id === id);
  return entry ? groupOf(entry) : 'later';
};

// The version a moment of the news arrived in, for the page.
export const versionOf = (id: GuideId): string | undefined => {
  const entry = GUIDE_MOMENTS.find((m) => m.id === id);
  return entry && 'version' in entry ? entry.version : undefined;
};

// The boards of their own that are published (never the built-in Requests), with the collection each
// is the form of.
const ownPublished = (boards: readonly BoardSummary[]) =>
  boards.filter((b) => !b.builtin && b.liveVersion !== null && b.collection !== null);

// What the desk knows of the moments, from the app's own state, the boards' list (`boards`) and what
// only the window knows (`window`: the desktop app's tray).
export function factsOf(
  app: App,
  boards: readonly BoardSummary[] = [],
  window: { trayClosed: boolean; desktopApp: boolean } = { trayClosed: false, desktopApp: false },
): GuideFacts {
  const open =
    app.route.item === undefined ? undefined : app.all.find((i) => i.id === app.route.item);
  const held = (i: App['all'][number]) =>
    i.lease !== null && Date.parse(i.lease.expiresAt) > app.now;
  const reviews = (app.pending?.entries ?? []).filter(({ kind }) => kind === 'review');
  const reviewItem = (ref: string) => app.all.find((i) => i.id === ref);
  const firstReviewItem = reviews.map(({ ref }) => reviewItem(ref)).find((i) => i !== undefined);
  // What waits for them is one rule (src/core/waiting.ts), never a count of this file's.
  const waiting = app.all.find((i) => waitsForPerson(i, app.now));
  const heldAny = app.all.find((i) => held(i) && i.turn === 'agent');
  const returned = app.all.find((i) => waitsForPerson(i, app.now) && roundOf(i, app.feed) >= 2);
  const stuck = app.all.find((i) => isStuck(i, app.now));
  const sinceOf = (ref: string) => (app.pending?.entries ?? []).find((e) => e.ref === ref)?.since;
  const waitedDays = (i: App['all'][number]) => {
    const since = sinceOf(i.id);
    return (
      i.turn === 'human' &&
      !i.waitingOn &&
      !i.asks &&
      since != null &&
      app.now - Date.parse(since) >= WAIT_DAYS * DAY_MS
    );
  };
  const waited = app.all.find(waitedDays);
  const at2 = (i: App['all'][number] | undefined) =>
    i === undefined ? undefined : { id: i.id, board: i.collection };
  const own = ownPublished(boards);
  const ownNames = new Set(own.map((b) => b.collection));
  // Their assistant drafted another board (a Pedido an agent made) and it waits for them to read.
  const proposal =
    own.length > 0 &&
    boards.some(
      (b) =>
        !b.builtin &&
        b.liveVersion === null &&
        b.status === 'draft' &&
        b.requestItem !== null &&
        // The assistant's own: the Pedido of the draft was made under its name.
        app.assistant != null &&
        app.all.find((i) => i.id === b.requestItem)?.createdBy.name === app.assistant.name,
    );
  const first = own[0];
  return {
    phone: app.phone,
    route: app.route,
    noAssistant: app.assistant === null,
    assistantHere: assistantHere(app.assistant) !== undefined,
    agentsHere: agentsHere(app.agents),
    ownBoards: app.ownBoards === true,
    onOwnBoard: app.route.view === 'board' && ownNames.has(app.route.board),
    firstBoard:
      first && first.collection !== null ? { name: first.collection, id: first.id } : undefined,
    heldHere: open !== undefined && held(open) && open.turn === 'agent' && app.ownBoards === true,
    reviewHere: open !== undefined && reviews.some(({ ref }) => ref === open.id),
    returnedHere:
      open !== undefined && waitsForPerson(open, app.now) && roundOf(open, app.feed) >= 2,
    quietHere: open !== undefined && isStuck(open, app.now),
    waitedHere: open !== undefined && waitedDays(open),
    waits: waiting !== undefined,
    firstWaiting: at2(waiting),
    firstHeld: at2(heldAny),
    firstReview: at2(firstReviewItem),
    firstReturned: at2(returned),
    firstStuck: at2(stuck),
    firstWaited: at2(waited),
    phonePaired: app.phoneOffer === undefined ? undefined : app.phoneOffer.paired,
    canPair: app.session.canManageDevices && !app.phone,
    notices: app.phoneOffer !== undefined && !app.phoneOffer.paired && app.phoneOffer.notices,
    proposal,
    canCreateBoards: app.session.canConfigure && !app.phone,
    editing:
      typeof document !== 'undefined' &&
      document.querySelector('[data-guide="try"][data-edited]') !== null,
    inEditor: app.route.view === 'studio' && app.route.page.kind === 'board',
    trayClosed: window.trayClosed,
    desktopApp: window.desktopApp,
    lanesNews: storedLook() === 'together' && !lanesPressed(),
  };
}
