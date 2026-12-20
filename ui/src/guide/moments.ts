import { GUIDE_MOMENTS, type GuideGroup, type GuideId } from '../../../src/core/guide.ts';
import { waitsForPerson } from '../../../src/core/waiting.ts';
import type { App } from '../app/context.tsx';
import { assistantHere } from '../listening.ts';
import type { Route, ViewRoute } from '../selection.ts';

// The on-screen guide's moments as the desk tells them (G1): for each, when it is due, what it lights
// and where it goes. A new moment is one entry here (and its words in the catalogs, its place in
// src/core/guide.ts and what the history says of it in src/app/guide-known.ts); nothing else moves.
//
// `due` reads only what the desk already has (the app's own state), never a count of its own: a moment
// is due when its thing is in play. It is told only when what it lights is also on the screen (the
// engine finds each name in `lights` as a `data-guide` on the real element), so a moment whose thing is
// not in sight waits, and goes away unseen if the thing leaves.

export type GuideFacts = {
  phone: boolean;
  route: Route;
  // The assistant has been read and the project has none.
  noAssistant: boolean;
  // An assistant is connected (listening or not): the conversation and the agents have a meaning.
  assistantHere: boolean;
  ownBoards: boolean;
  // The first board of their own, by name, to go to.
  firstBoard: string | undefined;
  // The item open on this page, when an agent holds it now.
  heldHere: boolean;
  // The item open on this page waits for their review.
  reviewHere: boolean;
  // Something waits for their decision in Te toca (an item on their turn).
  waits: boolean;
  // The first item that waits for them, and the first that an agent holds, to go to.
  firstWaiting: { id: string; board: string } | undefined;
  firstHeld: { id: string; board: string } | undefined;
  firstReview: { id: string; board: string } | undefined;
  // A phone is paired (true), none is (false), or it has not been read.
  phonePaired: boolean | undefined;
  canPair: boolean;
  // What a phone could be told (src/app/phone-offer.ts): whether this computer can send it notices.
  notices: boolean;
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
    due: (f) => f.ownBoards && view(f.route, 'board'),
    where: (f) =>
      f.firstBoard === undefined ? null : { route: { view: 'board', board: f.firstBoard } },
    asks: true,
  },
  {
    id: 'task',
    group: 'first',
    lights: { desk: ['leave-note'], phone: ['leave-note'] },
    due: (f) => f.heldHere,
    where: (f) =>
      f.firstHeld === undefined
        ? null
        : { route: { view: 'board', board: f.firstHeld.board, item: f.firstHeld.id } },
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
    where: (f) =>
      f.firstReview === undefined
        ? null
        : { route: { view: 'board', board: f.firstReview.board, item: f.firstReview.id } },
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

// What the desk knows of the moments, from the app's own state.
export function factsOf(app: App): GuideFacts {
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
  const at = (i: App['all'][number] | undefined) =>
    i === undefined ? undefined : { id: i.id, board: i.collection };
  return {
    phone: app.phone,
    route: app.route,
    noAssistant: app.assistant === null,
    assistantHere: assistantHere(app.assistant) !== undefined,
    ownBoards: app.ownBoards === true,
    firstBoard: app.ownBoards === true ? app.collections[0]?.name : undefined,
    heldHere: open !== undefined && held(open) && open.turn === 'agent' && app.ownBoards === true,
    reviewHere: open !== undefined && reviews.some(({ ref }) => ref === open.id),
    waits: waiting !== undefined,
    firstWaiting: at(waiting),
    firstHeld: at(heldAny),
    firstReview: at(firstReviewItem),
    phonePaired: app.phoneOffer === undefined ? undefined : app.phoneOffer.paired,
    canPair: app.session.canManageDevices && !app.phone,
    notices: app.phoneOffer !== undefined && !app.phoneOffer.paired && app.phoneOffer.notices,
  };
}
