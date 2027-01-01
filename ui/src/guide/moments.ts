import type { ComputerView } from '../../../src/app/computer-view.ts';
import { sendsBack } from '../../../src/core/board/history.ts';
import { GUIDE_MOMENTS, type GuideGroup, type GuideId, groupOf } from '../../../src/core/guide.ts';
import { PROGRESS, progressIn } from '../../../src/core/progress.ts';
import { isStuck, waitsForPerson } from '../../../src/core/waiting.ts';
import { type RankOf, rankLookup } from '../activity.ts';
import type { App } from '../app/context.tsx';
import type { BoardSummary } from '../board-studio/api.ts';
import { turnSince } from '../derive/when.ts';
import { autoLanguageTag } from '../i18n/i18n.ts';
import { agentsHere, assistantHere } from '../listening.ts';
import { waitingIn } from '../projects.ts';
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
  // ... and Otea knows the agent left (its session ended), as the row says it.
  quietGone: boolean;
  // The item open on this page has waited for them for WAIT_DAYS days or more.
  waitedHere: boolean;
  // Something waits for their decision in Te toca (an item on their turn).
  waits: boolean;
  // Otea's offer to do the routine of each change waits for their answer, on a desk that may give it.
  paperworkOffered: boolean;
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
  // The open item has more than one round, for who knew rounds before they had their line: a
  // computer in use when the guide first looked, its moment of the second round already behind, or
  // one that was told that moment in an earlier version (this one records the line's news with it).
  roundsNews: boolean;
  // The assistant is connected by hand, the person never chose how, and this computer holds an
  // agent Otea could open for them (`directCandidate`, and the harnesses read).
  directOffer: boolean;
  // Otea's data passed a gigabyte, on the desk that may change the setting.
  dataBig: boolean;
  // The browser's tag Otea took its language from on this device, while there is something to tell.
  languageTag: string | undefined;
  // The first moment is past: its box was seen, or an assistant is here and it cannot come.
  startDone: boolean;
  // The signed-in desk, which has the turns' switch in Configuración.
  turnsSwitch: boolean;
  // The turns are off and agents are at work in two projects of this computer or more, as the
  // projects' list says it (`status: 'working'`).
  turnsWanted: boolean;
  // The turns are on: the menu has its meter.
  meterHere: boolean;
  // ... and it reads, with what the agents use told apart from the rest.
  meterReads: boolean;
  // This computer has an invitation to send reports: the button is there.
  invited: boolean;
  // There is more than one project, so the list of every project's Te toca has its entry.
  severalProjects: boolean;
  // Two projects or more have something that waits for them, as the projects' list says it.
  twoWaiting: boolean;
  // The item open has a progress note an agent left; and the first one that has.
  noteHere: boolean;
  firstNoted: { id: string; board: string } | undefined;
  // A rule was saved or proposed here; and one is listed, which the page of rules shows.
  ruled: boolean;
  ruleListed: boolean;
  // Otea began a new session by itself and the way back is still offered, on the line that says so.
  renewed: boolean;
  // An account of Claude Code was added on this computer.
  accounts: boolean;
};

export type Where = { here: true } | { route: ViewRoute & { item?: string } } | null;

export type Moment = {
  id: GuideId;
  group: GuideGroup;
  desk?: true;
  // Lights one of the things it names, not every one in sight: the open card, else the latest.
  one?: true;
  // Lit too where it stands in the same row, and left out where the box then fits nowhere clear.
  also?: string;
  // Only for who has an invitation to send reports: nobody else is told it or finds it on the page.
  invited?: true;
  // The `data-guide` names it lights, on a computer and on a phone.
  lights: { desk: readonly string[]; phone: readonly string[] };
  // What «Mostrarme dónde» lights, where that is not what lights when it is told by itself.
  shows?: { desk: readonly string[]; phone: readonly string[] };
  // What it lights is a drawing the guide makes itself, with its box (the system's tray, which is
  // not on the page): it is due from what is known, and nothing of the page has to carry it.
  drawn?: true;
  // Whether it can be due at all on this page and device: a cheap look at where the person is, so
  // that nothing is worked out for a moment that cannot come here. Absent: it can anywhere.
  canBe?(p: DuePlace): boolean;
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

// Where the person is and what this device is: all that is read to know whether a moment can come
// here at all, before any of its facts are worked out.
export type DuePlace = {
  route: Route;
  phone: boolean;
  // The desktop app's window (a bridge says so).
  desktopApp: boolean;
  // This computer had projects in use when the guide first looked.
  updated: boolean;
  invited?: boolean;
};

const onView =
  (...names: string[]) =>
  (p: DuePlace) =>
    names.includes(p.route.view);
// An item is open on the page.
const withItem = (p: DuePlace) => p.route.item !== undefined;
// The editor of a board is open (Studio's board page).
const inEditorPage = (p: DuePlace) => p.route.view === 'studio' && p.route.page.kind === 'board';
// The editor of their first board, for the page of the guide to go to.
const toEditor = (f: GuideFacts): Where =>
  f.firstBoard === undefined || !f.canCreateBoards
    ? null
    : { route: { view: 'studio', page: { kind: 'board', board: f.firstBoard.id } } };

// The lanes' news is each device's own: for who used Otea before the lanes (this computer had
// projects in use when the guide first looked, so `updated`), on a device that kept the lanes
// together and never pressed the button. A new person's lanes start apart, and a second device of
// theirs that settles to together never had them «as they were».
export const lanesNewsHere = (updated: boolean): boolean =>
  updated && storedLook() === 'together' && !lanesPressed();

export const MOMENTS: readonly Moment[] = [
  {
    id: 'start',
    group: 'start',
    // On a phone the card is as tall as the room there is: what says how to connect is lit.
    lights: { desk: ['start'], phone: ['start-how'] },
    canBe: onView('hablar'),
    due: (f) => f.noAssistant && view(f.route, 'hablar'),
    where: (f) => (f.noAssistant ? { route: { view: 'hablar' } } : null),
    asks: false,
  },
  {
    id: 'talk',
    group: 'start',
    lights: { desk: ['talk-thread', 'talk-box'], phone: ['talk-box'] },
    canBe: onView('hablar'),
    due: (f) => f.assistantHere && view(f.route, 'hablar'),
    where: (f) => (f.assistantHere ? { route: { view: 'hablar' } } : null),
    next: 'agents',
    asks: true,
  },
  {
    id: 'language',
    group: 'start',
    // Preferences, where it is changed: the rail's foot, or the phone's Panel, which holds it.
    lights: { desk: ['prefs'], phone: ['prefs'] },
    canBe: () => autoLanguageTag() !== undefined,
    // Only after the start: its box comes first where there is no assistant yet.
    due: (f) => f.languageTag !== undefined && f.startDone,
    where: () => ({ here: true }),
    asks: false,
  },
  {
    id: 'agents',
    group: 'start',
    lights: { desk: ['agents'], phone: ['agents'] },
    // The start, the conversation and this one came in a minute: it follows the conversation's box
    // with «Seguir» (the person goes on by choice), and else waits for the first board published,
    // when connecting an agent is the next thing and so is useful.
    due: (f) => f.assistantHere && f.ownBoards,
    where: (f) => (f.assistantHere ? { here: true } : null),
    asks: true,
  },
  {
    id: 'board',
    group: 'first',
    lights: { desk: ['board-steps'], phone: ['board-steps'] },
    canBe: onView('board'),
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
    canBe: withItem,
    due: (f) => f.heldHere,
    where: (f) => (f.firstHeld === undefined ? null : at(f.firstHeld.id, f.firstHeld.board)),
    asks: true,
  },
  {
    id: 'toca',
    group: 'first',
    lights: { desk: ['toca-row'], phone: ['toca-row'] },
    canBe: (p) => p.route.view === 'toca' && p.route.item === undefined,
    due: (f) => f.waits && view(f.route, 'toca') && f.route.item === undefined,
    where: (f) => (f.firstWaiting === undefined ? null : { route: { view: 'toca' } }),
    asks: true,
  },
  {
    id: 'review',
    group: 'first',
    lights: { desk: ['review-acts'], phone: ['review-dock'] },
    canBe: withItem,
    due: (f) => f.reviewHere,
    where: (f) => (f.firstReview === undefined ? null : at(f.firstReview.id, f.firstReview.board)),
    asks: true,
  },
  {
    id: 'paperwork',
    group: 'later',
    desk: true,
    // The offer's own row in Te toca, with its two answers.
    lights: { desk: ['paperwork'], phone: [] },
    canBe: (p) => p.route.view === 'toca' && p.route.item === undefined,
    due: (f) => f.paperworkOffered && view(f.route, 'toca') && f.route.item === undefined,
    where: (f) => (f.paperworkOffered ? { route: { view: 'toca' } } : null),
    asks: true,
  },
  {
    id: 'round2',
    group: 'later',
    lights: { desk: ['compare'], phone: ['compare'] },
    canBe: withItem,
    due: (f) => f.returnedHere,
    where: (f) =>
      f.firstReturned === undefined ? null : at(f.firstReturned.id, f.firstReturned.board),
    asks: true,
  },
  {
    id: 'quiet',
    group: 'later',
    lights: { desk: ['stuck-acts'], phone: ['stuck-acts'] },
    canBe: withItem,
    due: (f) => f.quietHere,
    where: (f) => (f.firstStuck === undefined ? null : at(f.firstStuck.id, f.firstStuck.board)),
    asks: true,
  },
  {
    id: 'waiting',
    group: 'later',
    desk: true,
    lights: { desk: ['wait-on'], phone: [] },
    canBe: withItem,
    due: (f) => f.waitedHere,
    where: (f) => (f.firstWaited === undefined ? null : at(f.firstWaited.id, f.firstWaited.board)),
    asks: true,
  },
  {
    id: 'nofit',
    group: 'later',
    desk: true,
    // The thing that waits: the assistant's draft, in its row of Te toca or of Studio's list. It is told
    // only when one is on screen; the button that makes a board by hand is not what is waiting.
    lights: { desk: ['draft'], phone: [] },
    due: (f) => f.proposal && f.canCreateBoards,
    where: (f) =>
      f.proposal && f.canCreateBoards
        ? { route: { view: 'studio', page: { kind: 'boards' } } }
        : null,
    asks: true,
  },
  {
    id: 'tray',
    group: 'later',
    desk: true,
    // Not a thing of the page: the guide draws the system's tray for it, with its box (GuideHost).
    lights: { desk: ['tray'], phone: [] },
    drawn: true,
    canBe: (p) => p.desktopApp,
    due: (f) => f.trayClosed,
    where: (f) => (f.desktopApp ? { here: true } : null),
    asks: true,
  },
  {
    id: 'space',
    group: 'later',
    desk: true,
    // The way to the setting: the project's menu at the foot of the rail.
    lights: { desk: ['project-menu'], phone: [] },
    due: (f) => f.dataBig,
    where: (f) => (f.dataBig ? { here: true } : null),
    asks: true,
  },
  // The editor's first visit: four boxes that follow one another with «Seguir» (the route, what a step
  // asks, what the agent reads, Probar and Publicar). Each is due in the editor, told when what it lights
  // is in sight (a step's card is open for the second), and all are the computer's.
  {
    id: 'editor-route',
    group: 'later',
    desk: true,
    lights: { desk: ['editor-route'], phone: [] },
    canBe: inEditorPage,
    due: (f) => f.inEditor,
    where: toEditor,
    next: 'editor-card',
    asks: true,
  },
  {
    id: 'editor-card',
    group: 'later',
    desk: true,
    lights: { desk: ['editor-who', 'editor-hand'], phone: [] },
    canBe: inEditorPage,
    due: (f) => f.inEditor,
    where: toEditor,
    next: 'editor-reads',
    asks: true,
  },
  {
    id: 'editor-reads',
    group: 'later',
    desk: true,
    lights: { desk: ['editor-reads'], phone: [] },
    canBe: inEditorPage,
    due: (f) => f.inEditor,
    where: toEditor,
    next: 'editor',
    asks: true,
  },
  {
    id: 'editor',
    group: 'later',
    desk: true,
    lights: { desk: ['try', 'publish'], phone: [] },
    canBe: inEditorPage,
    // The board has changes not published (a new one included): that is the time to try it.
    due: (f) => f.inEditor && f.editing,
    where: toEditor,
    asks: true,
  },
  {
    id: 'lanes',
    group: 'news',
    lights: { desk: ['lanes-switch'], phone: ['lanes-switch'] },
    canBe: (p) => p.route.view === 'hablar' && lanesNewsHere(p.updated),
    due: (f) => f.lanesNews && view(f.route, 'hablar'),
    where: () => ({ route: { view: 'hablar' } }),
    asks: true,
  },
  {
    id: 'direct',
    group: 'news',
    desk: true,
    // The assistant's own place in the sidebar, where its state shows.
    lights: { desk: ['assistant-row'], phone: [] },
    due: (f) => f.directOffer,
    where: (f) => (f.directOffer ? { here: true } : null),
    asks: true,
  },
  {
    id: 'turns',
    group: 'news',
    desk: true,
    // By itself it lights the way to Configuración, wherever the person is; shown on request it
    // goes there and lights the switch.
    lights: { desk: ['project-menu'], phone: [] },
    shows: { desk: ['turns-switch'], phone: [] },
    due: (f) => f.turnsSwitch && f.turnsWanted && !view(f.route, 'settings'),
    where: (f) => (f.turnsSwitch ? { route: { view: 'settings' } } : null),
    asks: true,
  },
  {
    id: 'meter',
    group: 'news',
    desk: true,
    // The menu's line; on a phone it is a row of the Panel's sheet, over which nothing is told.
    lights: { desk: ['meter'], phone: [] },
    due: (f) => f.meterReads,
    where: (f) => (f.meterHere ? { here: true } : null),
    asks: true,
  },
  {
    id: 'report',
    group: 'news',
    invited: true,
    // The rail's button. On a phone it is a row of the Panel's sheet, over which nothing is told:
    // the Panel button, which holds it.
    lights: { desk: ['report'], phone: ['prefs'] },
    // Only after the start, as the language's: that box comes first where there is no assistant.
    due: (f) => f.invited && f.startDone,
    where: (f) => (f.invited ? { here: true } : null),
    // The assistant is told nothing of reports, so it is not asked about them.
    asks: false,
  },
  {
    id: 'everywhere',
    group: 'news',
    // The switch at the top of Te toca, so it is told there and nowhere else.
    lights: { desk: ['everywhere'], phone: ['everywhere'] },
    canBe: (p) => p.route.view === 'toca',
    due: (f) => f.twoWaiting && view(f.route, 'toca'),
    where: (f) => (f.severalProjects ? { route: { view: 'toca' } } : null),
    asks: true,
  },
  {
    id: 'progress',
    group: 'news',
    lights: { desk: ['progress'], phone: ['progress'] },
    canBe: withItem,
    due: (f) => f.noteHere,
    where: (f) => (f.firstNoted === undefined ? null : at(f.firstNoted.id, f.firstNoted.board)),
    asks: true,
  },
  {
    id: 'rounds',
    group: 'news',
    lights: { desk: ['round-bar'], phone: ['round-bar'] },
    canBe: withItem,
    due: (f) => f.roundsNews,
    where: (f) =>
      f.firstReturned === undefined ? null : at(f.firstReturned.id, f.firstReturned.board),
    asks: true,
  },
  {
    id: 'rules',
    group: 'news',
    // Their first rule, or the card that proposes one: in the conversation or on the page.
    lights: { desk: ['rules'], phone: ['rules'] },
    // The card's options, lit with its question while the box can stand clear of both.
    also: 'rules-options',
    canBe: onView('hablar', 'rules'),
    due: (f) => f.ruled && view(f.route, 'hablar', 'rules'),
    // «Mostrarme dónde» lights the tab of the assistant view.
    shows: { desk: ['rules-tab'], phone: ['rules-tab'] },
    where: (f) => (f.ruleListed ? { route: { view: 'hablar' } } : null),
    // A long thread holds many marks: one card or line is lit, never all of them.
    one: true,
    asks: true,
  },
  {
    id: 'renewed',
    group: 'news',
    // The line in the conversation, with its way back.
    lights: { desk: ['renewed'], phone: ['renewed'] },
    canBe: onView('hablar'),
    due: (f) => f.renewed && view(f.route, 'hablar'),
    where: (f) => (f.renewed ? { route: { view: 'hablar' } } : null),
    one: true,
    asks: true,
  },
  {
    id: 'accounts',
    group: 'news',
    desk: true,
    // The list in Settings › Assistant, where the assistant's is chosen.
    lights: { desk: ['accounts'], phone: ['accounts'] },
    canBe: onView('settings'),
    due: (f) => f.accounts && view(f.route, 'settings'),
    where: (f) => (f.accounts ? { route: { view: 'settings' } } : null),
    asks: true,
  },
];

// Whether two projects or more have an agent at work right now.
const severalAtWork = (projects: App['projects']): boolean =>
  (projects ?? []).filter((p) => p.agents?.some((a) => a.status === 'working')).length >= 2;

// The meter says whose the use is: without that there is no blue to explain.
const tellsApart = (computer: ComputerView | undefined): boolean =>
  computer?.state === 'on' &&
  computer.now !== null &&
  [computer.now.cpu, computer.now.ram].some((share) => share != null && share.agents !== null);

// Whether this person could be offered the direct way: the signed-in desk, an assistant of theirs
// connected by hand, a choice they never made, and no other Otea holding it. The last part, an agent
// on this computer that Otea can open, is read from the server (guide/use-direct.ts).
export const directCandidate = (app: App): boolean =>
  !app.phone &&
  app.session.canConfigure &&
  app.assistant != null &&
  app.assistantLink?.mode === 'manual' &&
  !app.assistantLink.chosen &&
  !app.assistantLink.elsewhere;

// The moments of the list, each with its entry here (the list of the core is the one that says which
// exist; a moment with no entry here would be told by no desk).
export function momentOf(id: GuideId): Moment {
  const found = MOMENTS.find((m) => m.id === id);
  if (!found) throw new Error(`the guide has no moment ${id}`);
  return found;
}

export const GROUPS: readonly GuideGroup[] = ['start', 'first', 'later', 'news'];

export const listed = (phone: boolean, invited = false) =>
  GUIDE_MOMENTS.filter((m) => !(phone && 'desk' in m))
    .map((m) => momentOf(m.id))
    .filter((m) => invited || !m.invited);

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
  // An agent Otea could open is on this computer (only read for a candidate).
  openable = false,
  // The computer's turns as the menu's line last read them.
  computer?: ComputerView,
  // This computer has an invitation to send reports (report/ReportEntry.tsx, the button's reading).
  invited = false,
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
  // What they sent back, and it came back: their own move out of a review, to be done again, with
  // their words or comments. A second round also comes from the doer taking its own item back or
  // a closed item opened again, and then the person sent nothing.
  const rankOf = rankLookup(app.all, app.collections);
  const cameBack = (i: App['all'][number]) =>
    waitsForPerson(i, app.now) &&
    roundOf(i, app.feed) >= 2 &&
    sentBackByPerson(app.feed, i.id, rankOf);
  const returned = app.all.find(cameBack);
  const stuck = app.all.find((i) => isStuck(i, app.now));
  // The progress note as its page reads it, from the events the feed already holds.
  const noted = (id: string) => progressIn(app.feed.filter((e) => e.itemId === id)) !== undefined;
  const firstNote = app.all.find(
    (i) => app.feed.some((e) => e.itemId === i.id && e.type === PROGRESS) && noted(i.id),
  );
  // How long it has waited for them: since it came to their turn, never since the first thing of
  // Otea's that names it (an agent's old report about it is no wait of theirs).
  const waitedDays = (i: App['all'][number]) =>
    i.turn === 'human' && !i.waitingOn && !i.asks && app.now - turnSince(i) >= WAIT_DAYS * DAY_MS;
  const waited = app.all.find(waitedDays);
  const at2 = (i: App['all'][number] | undefined) =>
    i === undefined ? undefined : { id: i.id, board: i.collection };
  const own = ownPublished(boards);
  const ownNames = new Set(own.map((b) => b.collection));
  // Their assistant drafted another board (a Pedido an agent made) and it waits for them to read.
  const proposal = own.length > 0 && assistantDrafts(boards, app.all, app.assistant).length > 0;
  const first = own[0];
  const inEditor = app.route.view === 'studio' && app.route.page.kind === 'board';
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
    returnedHere: open !== undefined && cameBack(open),
    quietHere: open !== undefined && isStuck(open, app.now),
    quietGone:
      open !== undefined &&
      isStuck(open, app.now) &&
      (open.expiredLease?.gone === true || open.expiredLease?.session === 'closed'),
    waitedHere: open !== undefined && waitedDays(open),
    waits: waiting !== undefined,
    // The one entry of the offer (app/paperwork.ts PAPERWORK_REF), never a checks proposal; who may
    // answer is the row's own rule (components/PaperworkProposal.tsx).
    paperworkOffered:
      app.session.canWrite &&
      !app.phone &&
      (app.pending?.entries ?? []).some((e) => e.kind === 'proposal' && e.ref === 'paperwork'),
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
    // Read from the page, and only in the editor, which is the only place it can be said.
    editing:
      inEditor &&
      typeof document !== 'undefined' &&
      document.querySelector('[data-guide="try"][data-edited]') !== null,
    inEditor,
    trayClosed: window.trayClosed,
    desktopApp: window.desktopApp,
    lanesNews: lanesNewsHere(app.guide?.updated === true),
    roundsNews:
      (app.guide?.seen.some(
        ({ id, how }) => id === 'round2' && (how === 'told' || app.guide?.updated === true),
      ) ??
        false) &&
      open !== undefined &&
      roundOf(open, app.feed) > 1,
    directOffer: openable && directCandidate(app),
    dataBig: app.guide?.big === true && app.session.canConfigure && !app.phone,
    languageTag: autoLanguageTag(),
    startDone:
      assistantHere(app.assistant) !== undefined ||
      app.guide?.seen.some(({ id }) => id === 'start') === true,
    turnsSwitch: app.session.canConfigure && !app.phone,
    turnsWanted: computer?.state === 'off' && severalAtWork(app.projects),
    meterHere: computer?.state === 'on',
    meterReads: tellsApart(computer),
    invited,
    severalProjects: (app.projects?.length ?? 0) > 1,
    twoWaiting: (app.projects ?? []).filter((p) => waitingIn(p) > 0).length >= 2,
    ruled: app.guide?.ruled === true,
    ruleListed: app.guide?.ruleListed === true,
    // One it began while the person has it on: switched off, it says nothing of what no longer happens.
    renewed:
      app.assistantLink?.mode === 'direct' &&
      app.assistantLink.renewed === true &&
      app.assistantLink.renew === true,
    accounts: app.guide?.accounts === true && app.session.canConfigure && !app.phone,
    noteHere: open !== undefined && noted(open.id),
    firstNoted: at2(firstNote),
  };
}

// Whether a moment can be due at all on this page and device. Nothing of the guide is worked out for
// one that cannot (the desk's cost), and a moment the guide draws itself needs no element.
export const canBeDue = (m: Moment, p: DuePlace): boolean =>
  !(p.phone && m.desk) && !(m.invited && !p.invited) && (m.canBe?.(p) ?? true);

// The drafts their assistant made (a Pedido it made, handed in as a board nobody has published):
// each waits for them to read, in its row of Studio's list or of Te toca.
export function assistantDrafts(
  boards: readonly BoardSummary[],
  items: readonly App['all'][number][],
  assistant: App['assistant'],
): BoardSummary[] {
  if (assistant == null) return [];
  return boards.filter(
    (b) =>
      !b.builtin &&
      b.liveVersion === null &&
      b.status === 'draft' &&
      b.requestItem !== null &&
      // The assistant's own: the Pedido of the draft was made under its name.
      items.find((i) => i.id === b.requestItem)?.createdBy.name === assistant.name,
  );
}

// Whether the person sent this item back: a move of theirs out of a review into a step to be done
// again, with their words or their comments (src/app/guide-known.ts reads the same of the records).
export function sentBackByPerson(feed: App['feed'], id: string, rankOf: RankOf): boolean {
  return feed.some(
    (e) =>
      e.itemId === id &&
      e.type === 'transitioned' &&
      e.actor.kind === 'human' &&
      sendsBack(e.data, (state) => rankOf(id, state)),
  );
}
