import type { ChecksSettings } from '../../src/app/checks-settings.ts';
import type { ComputerView } from '../../src/app/computer-view.ts';
import type { ItemPicture } from '../../src/app/diagram-looks.ts';
import type { MergeOnly } from '../../src/app/merge-only.ts';
import type { Overlap } from '../../src/app/overlap.ts';
import type { PhoneOffer } from '../../src/app/phone-offer.ts';
import type { ReportData } from '../../src/app/report-data.ts';
import type { ReviewView } from '../../src/app/review-due.ts';
import type { RuleUndo, RuleWrite, rulesView } from '../../src/app/rules.ts';
import type { Comment as LogComment } from '../../src/app/rules-log.ts';
import type { ItemRules } from '../../src/app/task-rules.ts';
import type { TopicActResult } from '../../src/app/topics.ts';
import type { Mode } from '../../src/app/turns-judge.ts';
import type { LocalBehind } from '../../src/cli/local-behind.ts';
import type { MergedOutside } from '../../src/cli/merged-outside.ts';
import type {
  AgentsLimit,
  AssistantAccounts,
  AssistantLink,
  HarnessCheck,
  HarnessFound,
  HarnessId,
  LinkFailure,
  LinkMode,
  Permission,
} from '../../src/core/assistant-link.ts';
import { withoutUndone } from '../../src/core/board/history.ts';
import type { PerformanceView } from '../../src/core/board/performance.ts';
import type { Copy } from '../../src/core/copies.ts';
import type { DiagramChange, DiagramDoc } from '../../src/core/diagram.ts';
import type { KeptHand } from '../../src/core/diagram-hand.ts';
import type { Liking, LookChanges, Looks } from '../../src/core/diagram-look.ts';
import type { DiskView, FreeAfter } from '../../src/core/disk.ts';
import type { GuideClaim, GuideId, GuideView } from '../../src/core/guide.ts';
import type { HandInItem, Progress, Verdict } from '../../src/core/hand-in.ts';
import type { Reason } from '../../src/core/landing-reason.ts';
import type { MarksInput } from '../../src/core/marks.ts';
import type { NotifyPrefs } from '../../src/core/notify/planner.ts';
import type {
  InvitationResult,
  MyReports,
  ReportContent,
  ReportDraft,
  ReportNews,
  ReportsState,
  SendResult,
} from '../../src/core/reports.ts';
import type { RuleList } from '../../src/core/rules.ts';
import { SURFACE_HEADER } from '../../src/core/surface.ts';
import type { NoteCode } from '../../src/core/topics.ts';
import type { DiffFilesOff } from '../../src/server/diff-files.ts';
import type { DiffOffTip } from '../../src/server/diff-tip.ts';
import type { Drift } from '../../src/server/drift.ts';
import type { RoundSame } from '../../src/server/round-same.ts';
import type { FeedEvent } from './activity.ts';
import type { BandejaEntry, BandejaView } from './bandeja.ts';
import { apiUrl, currentProjectId, projectIdOf } from './base.ts';
import type { WrittenBrief } from './brief.ts';
import type {
  AssistantView,
  ConversationView,
  Message,
  MessageContext,
  MessageKind,
} from './conversation.ts';
import { type Language, t } from './i18n/i18n.ts';
import { wipeKept } from './kept-device.ts';
import { harnessFailure } from './link-words.ts';
import type { NotifyView } from './notify/offer.ts';
import { noteRead, readOf } from './offline/sync-state.ts';
import type { Pending } from './pending.ts';
import { type Agent, parseAgents } from './presence.ts';
import { markProjectGone } from './projects/gone.ts';
import type { LinkRequest } from './relations.ts';
import { serverMessage, unreachable } from './remote.ts';
import { noteServerDate } from './server-clock.ts';
import { leaveStaleProject, NO_PROJECT } from './stale-project.ts';
import type { TopicList, TopicRead } from './topics.ts';
import type {
  BrowserSession,
  ClosedOthers,
  CollectionView,
  Evidence,
  EvidenceRole,
  GitHookInstall,
  Item,
  ItemView,
  LanView,
  Paired,
  PairingPeek,
  PhoneStatus,
  PresetView,
  ProjectOverview,
  ProjectSettings,
  ProjectView,
  ServerVersion,
  Session,
  TailscaleGuide,
  TestPush,
  TransportKind,
} from './types.ts';
import { type AgentDetail, parseAgentDetail } from './views/agent/agent-sheet.ts';

const SESSION_PATH = '/api/session';

async function get(path: string, signal: AbortSignal): Promise<Response> {
  // Every read says whether the PC answered it (the offline line, sync-state.ts).
  const response = await fetch(apiUrl(path), {
    signal,
    headers: { accept: 'application/json' },
  }).catch((error: unknown) => {
    if (!signal.aborted) noteRead({ kind: 'failed' });
    throw error;
  });
  // The refusal is classified before the read is noted: a refused read records only that, never a
  // fresh answer that would lift the signed-out page for an instant (it remounts the app).
  let code: unknown;
  if (response.status === 401 || response.status === 404 || response.status === 410) {
    const body: unknown = await response
      .clone()
      .json()
      .catch(() => undefined);
    code = (body as { error?: { code?: unknown } } | undefined)?.error?.code;
  }
  // This computer's browser without the sign-in cookie, or whose sign-in ran out: the server reads
  // to no one else. The app says so, with the way back in (SignedOut), instead of showing an empty
  // project (P8-F4).
  if (code === 'unauthorized') {
    noteRead({ kind: 'refused' });
    throw new Error(t('error.readSignIn'));
  }
  // The PC serves no such project (it was removed, or the server was set up again) while this page,
  // or the app installed on it, still remembers it: leave for the project the PC does serve.
  // The person deleted it: the page says so (projects/gone.ts), it never reads on as if it stood.
  if (code === 'project_deleted') {
    markProjectGone({ id: currentProjectId() ?? '' });
    throw new Error(t('error.getFailed', { path, status: response.status }));
  }
  if (code === NO_PROJECT) {
    void leaveStaleProject();
    throw new Error(t('error.getFailed', { path, status: response.status }));
  }
  const read = readOf(response.headers);
  if (read.kind === 'fresh') noteServerDate(response.headers.get('date'));
  // The session's own read is the PC's answer to anyone: it says it is there, not that this
  // browser is signed in.
  noteRead(read.kind === 'fresh' && path === SESSION_PATH ? { kind: 'fresh', open: true } : read);
  // A device on the LAN whose token was revoked (or never paired) goes back to the pairing screen,
  // and keeps nothing of what it had not sent.
  if (code === 'unpaired') {
    await wipeKept();
    window.location.assign('/pair');
  }
  if (!response.ok && response.status !== 404) {
    throw new Error(t('error.getFailed', { path, status: response.status }));
  }
  return response;
}

// How each model performs (Rendimiento), on one board or all of them, over a period; `all`: every
// project this server serves, read together (a board filter has no meaning there).
export async function fetchPerformance(
  query: { board?: string | undefined; since: string; all?: boolean },
  signal: AbortSignal,
): Promise<PerformanceView> {
  const params = new URLSearchParams({ since: query.since });
  if (query.all) params.set('projects', 'all');
  else if (query.board) params.set('board', query.board);
  return (await get(`/api/performance?${params}`, signal)).json();
}

export async function fetchItems(signal: AbortSignal): Promise<Item[]> {
  return (await get('/api/items', signal)).json();
}

// No such item reads null: the server answers null for it (never a 404 the console would show).
export async function fetchItem(id: string, signal: AbortSignal): Promise<ItemView | null> {
  const response = await get(`/api/items/${encodeURIComponent(id)}?missing=null`, signal);
  if (response.status === 404) return null;
  const item = (await response.json()) as ItemView | null;
  if (!item) return null;
  return { ...item, events: withoutUndone(item.events) };
}

// A brief for the items, in the order given; limits and success left out take the brief's defaults.
export function writeBrief(request: {
  ids: readonly string[];
  limits?: readonly string[];
  success?: readonly string[];
}): Promise<WrittenBrief> {
  return post<WrittenBrief>('/api/brief', request);
}

// The project's event log across items: the newest `latest` events, or those after the `since` cursor.
export async function fetchEvents(
  query: { latest: number } | { since: number },
  signal: AbortSignal,
): Promise<FeedEvent[]> {
  const search = 'latest' in query ? `latest=${query.latest}` : `since=${query.since}`;
  return (await get(`/api/events?${search}`, signal)).json();
}

// Served only to a signed-in browser, as a download unless it is an image, a video or plain text.
export function evidenceFileUrl(id: number): string {
  return apiUrl(`/api/evidence/${id}/file`);
}

export async function fetchSession(signal: AbortSignal): Promise<Session> {
  return (await get(SESSION_PATH, signal)).json();
}

// The Otea the server runs, and the system it runs on: what Settings and Preferences show, and
// the report a person copies from them. Read as any other call, so only a signed-in page gets it.
export async function fetchServerVersion(signal: AbortSignal): Promise<ServerVersion> {
  const response = await get('/api/version', signal);
  const body = (await response.json().catch(() => undefined)) as Partial<ServerVersion> | undefined;
  // A server from before this call answers 404: it has no version to show, never a made-up one.
  if (!response.ok || typeof body?.version !== 'string' || typeof body.platform !== 'string')
    throw new Error('no version');
  return { version: body.version, platform: body.platform };
}

export async function fetchCollections(signal: AbortSignal): Promise<CollectionView[]> {
  return (await get('/api/collections', signal)).json();
}

export async function fetchProject(signal: AbortSignal): Promise<ProjectView> {
  return (await get('/api/project', signal)).json();
}

// The agents seen in this project, or null when the server has no presence to tell (it answers
// 404): the topbar then shows no agents pill at all.
export async function fetchAgents(signal: AbortSignal): Promise<Agent[] | null> {
  const response = await get('/api/agents', signal);
  return response.status === 404 ? null : parseAgents(await response.json());
}

// One agent's sheet: every profile it declared and the steps it may take; null when Otea does not
// know it.
export async function fetchAgent(name: string, signal: AbortSignal): Promise<AgentDetail | null> {
  const response = await get(`/api/agents/${encodeURIComponent(name)}`, signal);
  return response.status === 404 ? null : parseAgentDetail(await response.json());
}

export async function fetchPresets(signal: AbortSignal): Promise<PresetView[]> {
  return (await get('/api/presets', signal)).json();
}

// A write the PC did not hear: no answer, or the door's own with nothing behind it (Tailscale serve
// answers 502 while Otea is not running). A capture keeps it in the queue instead of losing it.
export class Unheard extends Error {
  override readonly name = 'Unheard';
}

// A write the server refused, in the desk's words, with the kind of refusal when it names one.
export class Refused extends Error {
  readonly kind: string | undefined;
  readonly code: string | undefined;
  constructor(message: string, kind: string | undefined, code?: string) {
    super(message);
    this.kind = kind;
    this.code = code;
  }
}

// The key of a send was taken already: what went under it arrived, though no answer was heard.
export const alreadyIn = (error: unknown): boolean =>
  error instanceof Refused && error.code === 'already_exists';

// The refusals of a move made on something older than what there is.
const OLDER = new Set(['handed_again', 'moved_since']);
// Those whose own words say what happened: the move was fine, what it was made on is not there now.
const SAID_AS_IS = new Set([...OLDER, 'changed_file']);

export const ofAnOlderRead = (error: unknown): boolean =>
  error instanceof Refused && OLDER.has(error.kind ?? '');

// What a move that failed says: that Otea could not be reached when it could not (a cut
// connection) or that what it was made on is not there now, never «see what is missing» for a move
// that was fine (D-84b477, D-004994).
export function refusalOf(error: unknown, refused: string): string {
  if (error instanceof Unheard) return error.message;
  if (error instanceof Refused && SAID_AS_IS.has(error.kind ?? '')) return error.message;
  return refused;
}

// The harness could not be run: the page says it by the kind of failure and the agent's name.
export class HarnessFailed extends Error {
  readonly failure: Omit<LinkFailure, 'at'>;

  constructor(failure: Omit<LinkFailure, 'at'>, message: string) {
    super(message);
    this.failure = failure;
  }
}

// A form sets its own content type (with the boundary); JSON says it.
async function post<T>(
  path: string,
  payload: unknown,
  extra: Record<string, string> = {},
  method: 'POST' | 'PUT' | 'DELETE' = 'POST',
): Promise<T> {
  const form = payload instanceof FormData;
  const response = await fetch(apiUrl(path), {
    method,
    // Every write says it comes from the page (core/surface.ts), so the history can tell it from a
    // direct call made with the same session.
    headers: form
      ? { accept: 'application/json', [SURFACE_HEADER]: '1', ...extra }
      : {
          accept: 'application/json',
          'content-type': 'application/json',
          [SURFACE_HEADER]: '1',
          ...extra,
        },
    body: form ? payload : JSON.stringify(payload),
  }).catch(() => {
    throw new Unheard(unreachable());
  });
  const body: unknown = await response.json().catch(() => undefined);
  if (response.ok) return body as T;
  // A write on another project's path says nothing of the project this page is on.
  if (
    (body as { error?: { code?: unknown } } | undefined)?.error?.code === 'project_deleted' &&
    projectIdOf(path) === undefined
  ) {
    markProjectGone({ id: currentProjectId() ?? '' });
  }
  if ([502, 503, 504].includes(response.status)) throw new Unheard(unreachable());
  const failure = harnessFailure(body);
  if (failure) throw new HarnessFailed(failure, serverMessage(body, response.status));
  const refusal = (body as { error?: { code?: string; details?: { kind?: string } } } | undefined)
    ?.error;
  throw new Refused(serverMessage(body, response.status), refusal?.details?.kind, refusal?.code);
}

// The option picked with an approval, on a board item that carries options, and why.
export type MoveChoiceInput = { option: string; comment?: string };

// What an approval made from the review looked at, taken by the page's own move for it (the next
// one of that item to that place, within a moment), so the server refuses it when something else
// was handed in since.
const looked = new Map<string, { to: string; handoff: string; until: number }>();
export function expectHandIn(id: string, to: string, handoff: string): void {
  looked.set(id, { to, handoff, until: Date.now() + 3000 });
}

// The hand-off each open item page shows: every move made of that item while it is open says it,
// so a page that has not heard of a newer one approves and sends back nothing.
const onScreen = new Map<string, string>();
export function showsHandIn(id: string, handoff: string | undefined): () => void {
  if (handoff === undefined) return () => undefined;
  onScreen.set(id, handoff);
  return () => {
    if (onScreen.get(id) === handoff) onScreen.delete(id);
  };
}

// The changed files each notice on screen names (views/detail/ReviewNotices.tsx).
const told = new Set<{ id: string; files: readonly number[] }>();
export function showsChanged(id: string, files: readonly number[]): () => void {
  const one = { id, files };
  told.add(one);
  return () => {
    told.delete(one);
  };
}

export async function moveItem(
  id: string,
  to: string,
  reason: string,
  choice?: MoveChoiceInput,
  // The hand-off the person pressed on, from a surface that says it with the move itself.
  shown?: string,
): Promise<void> {
  const seen = looked.get(id);
  const mine = seen && seen.to === to ? seen : undefined;
  if (mine) looked.delete(id);
  const handoff = shown ?? (mine && Date.now() < mine.until ? mine.handoff : onScreen.get(id));
  const changed = [...told].filter((each) => each.id === id).flatMap((each) => each.files);
  await post(`/api/items/${encodeURIComponent(id)}/move`, {
    ...(handoff === undefined ? {} : { handoff }),
    ...(changed.length === 0 ? {} : { shownChanged: [...new Set(changed)] }),
    to,
    ...(reason === '' ? {} : { reason }),
    ...(choice ? { choice } : {}),
  });
}

// What «Try again» got (the server's `LandResult`): landed, a merge of nothing, or why not.
export type LandAnswer =
  | { kind: 'landed'; commit: string; base: string }
  | { kind: 'nothing'; base: string }
  | { kind: 'stopped' | 'bounced' | 'busy' | 'not_mine'; reason: Reason };

// Tries again to land an approved item Otea could not land, as `otea land` does. Never queued: it is
// answered now, with what happened, or it says Otea could not be reached.
export async function landItem(id: string): Promise<LandAnswer> {
  return post<LandAnswer>(`/api/items/${encodeURIComponent(id)}/land`, {});
}

// Fills fields of an item as the person (the own step's "Rellenar"), keyed by part id.
export async function updateItemFields(id: string, fields: Record<string, string>): Promise<void> {
  await post(`/api/items/${encodeURIComponent(id)}/update`, { fields });
}

// Takes back your last move, while its toast is up: the item returns to `from`, the state it left.
export async function undoMove(id: string, from: string): Promise<void> {
  await post(`/api/items/${encodeURIComponent(id)}/undo`, { from });
}

// A stuck item (Atasco): back in the queue of its step for any agent (Retomar), or left for the
// agent picked (Reasignar); Deshacer gives the lease that ran out back, while the toast is up.
export async function restartItem(id: string): Promise<void> {
  await post(`/api/items/${encodeURIComponent(id)}/restart`, {});
}

export async function reassignItem(id: string, agent: string): Promise<void> {
  await post(`/api/items/${encodeURIComponent(id)}/reassign`, { agent });
}

// An item an agent set aside for later: the person takes it up again (Retomar), so next and wait
// offer it to every agent once more, the one that set it aside too.
export async function resumeItem(id: string): Promise<void> {
  await post(`/api/items/${encodeURIComponent(id)}/resume`, {});
}

// An item that waits for you, marked as waiting on someone else (a teammate, in your words), and
// taken back to your turn (D-2e8543).
export async function markWaitingOn(id: string, who: string): Promise<void> {
  await post(`/api/items/${encodeURIComponent(id)}/waiting-on`, { who });
}

export async function clearWaitingOn(id: string): Promise<void> {
  await post(`/api/items/${encodeURIComponent(id)}/waiting-on/clear`, {});
}

// A discard the person takes back (Reabrir): the item returns to the state it left.
export async function reopenDropped(id: string, project?: string): Promise<void> {
  await post(`${scoped(project)}/api/items/${encodeURIComponent(id)}/reopen-dropped`, {});
}

// Another project's API, for what is answered from Te toca of every project: the write goes to the
// project that asked, never to the one this page is on.
const scoped = (project: string | undefined): string =>
  project === undefined || project === currentProjectId()
    ? ''
    : `/p/${encodeURIComponent(project)}`;

// The person's order of the work (app/priority.ts): «Fijar el orden» from a board's matrix (the
// items in order; the board's earlier order goes), and «Poner arriba» / «Quitar de arriba».
export async function setOrder(collection: string, ids: readonly string[]): Promise<void> {
  await post('/api/order', { collection, ids });
}

export async function pinItems(ids: readonly string[], pinned: boolean): Promise<void> {
  await post('/api/pin', { ids, pinned });
}

// Where a note is on: a piece of evidence of the item by its id, and in it the moment of a
// recording, a line of a text, a node of a diagram, or a point or zone of an image (in percent).
export type NoteAnchorInput = {
  evidence: number;
  seconds?: number;
  line?: number;
  quote?: string;
  node?: string;
  page?: number;
  x?: number;
  y?: number;
  w?: number;
  h?: number;
  // Where in the file as one typed place (src/core/note-place.ts), and the round it was drawn on.
  place?: unknown;
  round?: number;
};

// A note to the agent doing the item's step: it moves nothing; `anchor` is a piece of evidence of
// the item, by its id, and for a recording the moment seen.
export async function postNote(id: string, text: string, anchor?: NoteAnchorInput): Promise<void> {
  await post(`/api/items/${encodeURIComponent(id)}/notes`, anchor ? { text, anchor } : { text });
}

// The hand-in of the newest round as the server reads it (src/app/hand-in.ts).
export type HandInView = {
  item: string;
  // Which hand-off was read: its step and event.
  handoff: string;
  round: number;
  earlier?: number;
  rounds: number[];
  items: HandInItem[];
  // What a note written now would be (src/app/hand-in.ts); absent where none goes.
  notes?: 'review' | 'work';
  progress: Progress;
};

export async function fetchHandIn(id: string, signal: AbortSignal): Promise<HandInView> {
  return (await get(`/api/items/${encodeURIComponent(id)}/hand-in`, signal)).json();
}

// A diagram of the item as the server reads it, with what changed since the round before
// (src/app/diagrams.ts), and where the person put its boxes (src/app/diagram-layout.ts).
export type DiagramView = {
  file: string;
  evidence: number;
  why?: string;
  since?: number;
  was?: DiagramDoc;
  changes?: DiagramChange[];
  uncompared?: { since: number; why: string };
  // The evidence number of each picture its boxes name, now and in the round before.
  pictures?: Record<string, number>;
  wasPictures?: Record<string, number>;
};
export type DiagramPositions = Record<string, { x: number; y: number }>;

export async function fetchDiagram(
  id: string,
  file: string,
  signal: AbortSignal,
): Promise<DiagramView> {
  const query = `?file=${encodeURIComponent(file)}`;
  return (await get(`/api/items/${encodeURIComponent(id)}/diagram${query}`, signal)).json();
}

// The places of the boxes and the arrows shaped by hand, each with the ends it was made for.
export type DiagramLayout = { positions: DiagramPositions; paths: Record<string, KeptHand> };

export async function fetchDiagramLayout(
  id: string,
  file: string,
  signal: AbortSignal,
): Promise<DiagramLayout> {
  const query = `?file=${encodeURIComponent(file)}`;
  const path = `/api/items/${encodeURIComponent(id)}/diagram-layout${query}`;
  const { positions, paths } = await (await get(path, signal)).json();
  return { positions: positions ?? {}, paths: paths ?? {} };
}

// null puts a box back where the drawing places it, and takes an arrow's shape back. Of the arrows
// only those sent change. Answers the arrows whose shape was not kept; the rest was.
export async function postDiagramLayout(
  id: string,
  file: string,
  positions: Record<string, { x: number; y: number } | null>,
  paths?: Record<string, KeptHand | null>,
): Promise<string[]> {
  const { refused } = await post<{ refused?: string[] }>(
    `/api/items/${encodeURIComponent(id)}/diagram-layout`,
    { file, positions, ...(paths ? { paths } : {}) },
  );
  return refused ?? [];
}

// How the person chose the boxes and arrows of a diagram to look, kept beside their places.
export async function fetchDiagramLooks(
  id: string,
  file: string,
  signal: AbortSignal,
): Promise<Looks> {
  const query = `?file=${encodeURIComponent(file)}`;
  const path = `/api/items/${encodeURIComponent(id)}/diagram-looks${query}`;
  return (await (await get(path, signal)).json()).looks;
}

export async function postDiagramLooks(
  id: string,
  file: string,
  changes: LookChanges,
): Promise<void> {
  await post(`/api/items/${encodeURIComponent(id)}/diagram-looks`, { file, ...changes });
}

// The pictures of an item a box of its diagrams may wear (src/app/diagram-looks.ts).
export async function fetchDiagramPictures(
  id: string,
  signal: AbortSignal,
): Promise<ItemPicture[]> {
  const path = `/api/items/${encodeURIComponent(id)}/diagram-pictures`;
  return (await (await get(path, signal)).json()).pictures;
}

// Where the person likes their diagrams to start, for this computer; null forgets it.
export async function postDiagramStyle(style: Liking | null): Promise<void> {
  await post('/api/diagram-style', { liking: style });
}

// What the person judged of a file in the review, kept on the server for the desk and the phone:
// answered with the hand-in as it stands after it.
export const REVIEW_MARKED = 'otea:review-marked';
export async function postReviewMark(
  id: string,
  mark: { evidence: number; round: number; seen?: boolean; verdict?: Verdict | null },
): Promise<HandInView> {
  const answer = await post(`/api/items/${encodeURIComponent(id)}/review-marks`, mark);
  // What else counts what is left to see reads it again (the item's bar).
  window.dispatchEvent(new Event(REVIEW_MARKED));
  return answer as HandInView;
}

// The review's send-back as one request: its notes, the verdicts and the move, or nothing. Sent
// again under the same key it answers what the first send did.
export async function postSendBack(
  id: string,
  body: {
    round: number;
    // Each with the id it is kept under here, so that the computer takes it once.
    notes: { text: string; anchor?: NoteAnchorInput; id?: string }[];
    verdicts: { evidence: number; verdict?: Verdict | null; seen?: boolean }[];
    // The way back picked, where the page offers several.
    to?: string;
    // The hand-off the review read.
    handoff?: string;
  },
  key: string,
): Promise<{ item: { state: string } }> {
  return post(`/api/items/${encodeURIComponent(id)}/send-back`, body, { 'idempotency-key': key });
}

// A review comment of the review still open, changed or taken back before it goes (P5-3).
export async function editNote(id: string, note: number, text: string): Promise<void> {
  await post(`/api/items/${encodeURIComponent(id)}/notes/${note}/edit`, { text });
}

export async function withdrawNote(id: string, note: number): Promise<void> {
  await post(`/api/items/${encodeURIComponent(id)}/notes/${note}/withdraw`, {});
}

// A change proposed on a diagram and still to go, asked for differently: the same note.
export async function changeProposal(id: string, note: number, place: unknown): Promise<void> {
  await post(`/api/items/${encodeURIComponent(id)}/notes/${note}/change`, { place });
}

// The files of an item the person opened in the reader, on any device, by evidence id.
export async function fetchOpened(id: string, signal: AbortSignal): Promise<number[]> {
  const body = (await (
    await get(`/api/items/${encodeURIComponent(id)}/opened`, signal)
  ).json()) as {
    evidence: number[];
  };
  return body.evidence;
}

// What a clone without Otea's hook pushed to the branch of an item in review since its handoff
// (src/server/drift.ts): null when nothing moved, or when the PC cannot tell.
export async function fetchDrift(id: string, signal: AbortSignal): Promise<Drift | null> {
  const body = (await (await get(`/api/items/${encodeURIComponent(id)}/drift`, signal)).json()) as {
    drift: Drift | null;
  };
  return body.drift;
}

// Whether git shows the branch of an item in its land step in the base already, merged outside
// Otea (src/cli/merged-outside.ts, P1-R3-9): null otherwise.
export async function fetchMergedOutside(
  id: string,
  signal: AbortSignal,
): Promise<MergedOutside | null> {
  const url = `/api/items/${encodeURIComponent(id)}/merged-outside`;
  const body = (await (await get(url, signal)).json()) as { merged: MergedOutside | null };
  return body.merged;
}

// Whether what a Done item landed is on the remote's base while the person's local one is behind
// (src/cli/local-behind.ts): null otherwise.
export async function fetchLocalBehind(
  id: string,
  signal: AbortSignal,
): Promise<LocalBehind | null> {
  const url = `/api/items/${encodeURIComponent(id)}/local-behind`;
  const body = (await (await get(url, signal)).json()) as { behind: LocalBehind | null };
  return body.behind;
}

// Whether the attached diff of an item in review comes from another tip than the one handed off
// (src/server/diff-tip.ts, P1-R3-1): null when it matches, or when the PC cannot tell.
export async function fetchDiffOffTip(id: string, signal: AbortSignal): Promise<DiffOffTip | null> {
  const url = `/api/items/${encodeURIComponent(id)}/diff-tip`;
  const body = (await (await get(url, signal)).json()) as { off: DiffOffTip | null };
  return body.off;
}

// Whether the files the attached diff names are not the files the work handed off changes
// (src/server/diff-files.ts, P1-F2): null when they match, or when the PC cannot tell.
export async function fetchDiffFiles(
  id: string,
  signal: AbortSignal,
): Promise<DiffFilesOff | null> {
  const url = `/api/items/${encodeURIComponent(id)}/diff-files`;
  const body = (await (await get(url, signal)).json()) as { mismatch: DiffFilesOff | null };
  return body.mismatch;
}

// Whether the round handed off holds the same files as the round it answers
// (src/server/round-same.ts, P5-F2): null when it does not.
export async function fetchRoundSame(id: string, signal: AbortSignal): Promise<RoundSame | null> {
  const url = `/api/items/${encodeURIComponent(id)}/round-same`;
  const body = (await (await get(url, signal)).json()) as { same: RoundSame | null };
  return body.same;
}

// The other open items whose pushed branches change the files this one does
// (src/app/overlap.ts): none when no branch is shared.
export async function fetchOverlaps(id: string, signal: AbortSignal): Promise<Overlap[]> {
  const url = `/api/items/${encodeURIComponent(id)}/overlaps`;
  const body = (await (await get(url, signal)).json()) as { overlaps: Overlap[] };
  return body.overlaps;
}

// The round that only merges main into the work the person approved, with what the merge changed
// by hand (src/app/merge-only.ts): null for any other round.
export async function fetchMergeOnly(id: string, signal: AbortSignal): Promise<MergeOnly | null> {
  const url = `/api/items/${encodeURIComponent(id)}/merge-only`;
  const body = (await (await get(url, signal)).json()) as { merge: MergeOnly | null };
  return body.merge;
}

export async function postOpened(id: string, evidence: number): Promise<void> {
  await post(`/api/items/${encodeURIComponent(id)}/opened`, { evidence });
}

// What you answer an agent's question with: your words, one of its options (by number, from 1), or
// the decision left to the agent, and the number of the question you were shown: an answer to one
// that has since changed is refused.
// `note`: with the first option of a card that sends an item back, the person's edit of its note.
export type AnswerWords =
  { text: string } | { option: number; note?: string; explain?: string } | { delegate: true };
export type AnswerGiven = { question: number } & AnswerWords;

// Your answer to an agent's question (otea ask): the turn goes back to the agent, in the same round.
export async function postAnswer(id: string, given: AnswerGiven, project?: string): Promise<void> {
  await post(`${scoped(project)}/api/items/${encodeURIComponent(id)}/answer`, given);
}

// You take back the tap you just gave on an option of an agent's question (Deshacer): it asks again.
export async function postUnanswer(id: string, project?: string): Promise<void> {
  await post(`${scoped(project)}/api/items/${encodeURIComponent(id)}/unanswer`, {});
}

// You let the item go on without a file its step asks for: its handoff stops asking for it.
export async function postWaive(id: string, part: string, reason: string): Promise<void> {
  await post(`/api/items/${encodeURIComponent(id)}/waive`, {
    part,
    ...(reason.trim() ? { reason: reason.trim() } : {}),
  });
}

export async function undoRelease(id: string): Promise<void> {
  await post(`/api/items/${encodeURIComponent(id)}/undo`, { release: true });
}

// module: the part (evidence module) it goes to, when the type has several that take it.
// marks: what the person marked on a picture (src/core/marks.ts).
export type NewFile = {
  file: File;
  role: EvidenceRole;
  module?: string;
  marks?: MarksInput | null;
};

// The marks of a send, one for each file in order, only when some file has them.
const marksPart = (marks: readonly (MarksInput | null)[] = []) =>
  marks.some(Boolean) ? { marks } : {};

// parent: the item the new one is created under, as its child. files: attached as evidence in the
// same write, sent as a form (the item's JSON in its "item" part, each file in a "file" part).
// clientKey: the create's Idempotency-Key, so sending it again never makes a second item.
export function createItem(
  collection: string,
  type: string,
  fields: Record<string, string>,
  parent?: string,
  files: readonly NewFile[] = [],
  clientKey?: string,
): Promise<Item> {
  const payload = { collection, type, fields, ...(parent === undefined ? {} : { parent }) };
  const key: Record<string, string> =
    clientKey === undefined ? {} : { 'idempotency-key': clientKey };
  if (files.length === 0) return post<Item>('/api/items', payload, key);
  const form = new FormData();
  form.append(
    'item',
    JSON.stringify({
      ...payload,
      evidence: files.map(({ role, module, marks }) => ({
        role,
        ...(module === undefined ? {} : { module }),
        ...(marks ? { marks } : {}),
      })),
    }),
  );
  for (const { file } of files) form.append('file', file, file.name);
  return post<Item>('/api/items', form, key);
}

// Files the person adds to an item that exists (ONB-18), sent as a form: each file in a "file"
// part. On a board they go where the person's files go, outside the parts the agents hand.
// Answers what the item holds for each file sent, and in which part.
export async function attachFiles(id: string, files: readonly File[]): Promise<Evidence[]> {
  const form = new FormData();
  for (const file of files) form.append('file', file, file.name);
  return await post(`/api/items/${encodeURIComponent(id)}/evidence`, form);
}

// Takes off a file the person had attached; the history keeps it.
export async function removeFile(id: string, evidence: number): Promise<void> {
  await post(`/api/items/${encodeURIComponent(id)}/evidence/${evidence}/remove`, {});
}

// What the person marks now on a picture they had attached, or null to take it all off, over the
// `version` of its marks they saw: refused when another came in between.
export async function markStored(
  id: string,
  evidence: number,
  marks: MarksInput | null,
  version: number,
): Promise<Evidence> {
  const path = `/api/items/${encodeURIComponent(id)}/evidence/${evidence}/marks`;
  return await post(path, { marks, version });
}

export async function linkItems({ id, kind, other }: LinkRequest): Promise<void> {
  await post(`/api/items/${encodeURIComponent(id)}/link`, { kind, other });
}

export async function unlinkItems({ id, kind, other }: LinkRequest): Promise<void> {
  await post(`/api/items/${encodeURIComponent(id)}/unlink`, { kind, other });
}

const lanQuery = (address: string | undefined) =>
  address === undefined ? '' : `?address=${encodeURIComponent(address)}`;

// LAN access and the paired devices, for this computer's signed-in browser; address picks the
// network the QR code points at.
export async function fetchLan(signal: AbortSignal, address?: string): Promise<LanView> {
  return (await get(`/api/lan${lanQuery(address)}`, signal)).json();
}

export function newPairingCode(address?: string): Promise<LanView> {
  return post<LanView>(`/api/lan/code${lanQuery(address)}`, {});
}

// What the pairing dialog opens on: a new code, unless the current one was issued or read by a
// phone a moment ago (another tab, otea serve, a phone pairing now).
export function freshPairingCode(address?: string): Promise<LanView> {
  return post<LanView>(`/api/lan/code/fresh${lanQuery(address)}`, {});
}

// The phone transport, its URL and whether Otea answers there (this computer's browser only).
export async function fetchPhone(signal: AbortSignal): Promise<PhoneStatus> {
  return (await get('/api/phone', signal)).json();
}

// Opens the local network to phones while otea serve runs, and keeps it open for the next one;
// closing it stops listening there (this computer's browser only).
export function openLan(): Promise<PhoneStatus> {
  return post<PhoneStatus>('/api/lan/open', {});
}

export function closeLan(): Promise<PhoneStatus> {
  return post<PhoneStatus>('/api/lan/close', {});
}

// Chooses the phone transport; Tailscale is set up on this computer first and kept once ready.
export function choosePhoneTransport(transport: TransportKind): Promise<PhoneStatus> {
  return post<PhoneStatus>('/api/phone', { transport });
}

// The guided path to Tailscale: each step, done or still to do. It changes nothing.
export async function fetchTailscaleGuide(signal: AbortSignal): Promise<TailscaleGuide> {
  return (await get('/api/phone/tailscale', signal)).json();
}

// Runs the command the guide showed, word for word, once the person confirmed it.
export function serveOverTailscale(command: string): Promise<PhoneStatus> {
  return post<PhoneStatus>('/api/phone/tailscale/serve', { command });
}

// Preferencias › Avisos: this device's push subscription and what it is told, or the desktop
// app's notices (notify/).
export async function fetchNotify(signal: AbortSignal): Promise<NotifyView> {
  return (await get('/api/notify', signal)).json();
}

export function postSubscription(
  subscription: { endpoint: string; keys: { p256dh: string; auth: string } },
  lang: Language,
): Promise<NotifyView> {
  return post<NotifyView>('/api/notify/subscribe', { ...subscription, lang });
}

export function postUnsubscribe(): Promise<NotifyView> {
  return post<NotifyView>('/api/notify/unsubscribe', {});
}

// This browser no longer holds the subscription the server pushes to (TS-3).
export function postLost(): Promise<NotifyView> {
  return post<NotifyView>('/api/notify/lost', {});
}

// The language the person uses, for what Otea makes without a desk (language-sync.ts).
export function postLanguage(lang: Language, onlyIfUnset: boolean): Promise<unknown> {
  return post('/api/language', { lang, onlyIfUnset });
}

export function postNotifyPrefs(prefs: NotifyPrefs, lang: Language): Promise<NotifyView> {
  return post<NotifyView>('/api/notify/prefs', { prefs, lang });
}

// One push now to this phone (Preferencias › Avisos), or to a paired device (the desk's list).
export function postTestPush(): Promise<TestPush> {
  return post<TestPush>('/api/notify/test', {});
}

export function postDeviceTestPush(id: string): Promise<TestPush> {
  return post<TestPush>(`/api/devices/${encodeURIComponent(id)}/test-push`, {});
}

export async function revokeDevice(id: string): Promise<void> {
  await post(`/api/devices/${encodeURIComponent(id)}/revoke`, {});
}

// The browsers signed in on this computer (the signed-in desk only).
export async function fetchBrowsers(signal: AbortSignal): Promise<BrowserSession[]> {
  return (await get('/api/browsers', signal)).json();
}

export async function closeBrowser(id: string): Promise<void> {
  await post(`/api/browsers/${encodeURIComponent(id)}/close`, {});
}

export async function closeOtherBrowsers(): Promise<ClosedOthers> {
  return post('/api/browsers/close-others', {});
}

// A refused pairing keeps the server's code (invalid_code, code_expired, too_many_attempts…),
// so the phone can word it in its own language.
export class PairingRefused extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

async function pairingCall<T>(path: string, payload: unknown): Promise<T> {
  const response = await fetch(apiUrl(path), {
    method: 'POST',
    headers: { accept: 'application/json', 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  }).catch(() => {
    throw new PairingRefused('unreachable', unreachable());
  });
  const body: unknown = await response.json().catch(() => undefined);
  if (response.ok) return body as T;
  const error = (body as { error?: { code?: unknown; message?: unknown } } | undefined)?.error;
  throw new PairingRefused(
    typeof error?.code === 'string' ? error.code : 'unexpected',
    typeof error?.message === 'string'
      ? error.message
      : t('error.requestFailed', { status: response.status }),
  );
}

export function peekPairing(code: string): Promise<PairingPeek> {
  return pairingCall('/api/pair/peek', { code });
}

export function pairDevice(code: string, name: string): Promise<Paired> {
  return pairingCall('/api/pair', { code, name });
}

export async function fetchProjects(signal: AbortSignal): Promise<ProjectOverview[]> {
  return (await get('/api/projects', signal)).json();
}

// What to paste into an agent's chat, in the project's language: without a kind, the project's
// moment (the first contact while it has no board of its own, then one more agent joining).
// `first`: a join prompt for a project's first agent, which connects since nobody else works there.
export type AgentPromptView = {
  kind: 'join' | 'design' | 'assistant' | 'worker' | 'refiner';
  prompt: string;
  first?: boolean;
  // For the plain words beside the prompt (core/agent-prompts.ts connectFacts): whether the work is
  // code, and the boards the agent will work, named as the agent reads them.
  code?: boolean;
  boards?: { name: string; steps: string[] }[];
};

export async function fetchAgentPrompt(
  kind: AgentPromptView['kind'] | undefined,
  signal: AbortSignal,
): Promise<AgentPromptView> {
  const query = new URLSearchParams(kind ? { kind } : {});
  return (await get(`/api/agent-prompt?${query}`, signal)).json();
}

// The canonical text of a role (the assistant, a refiner, or a worker of one board, under a name
// when it has one): what a desk button copies, the same text `otea prompt --role` prints.
export async function fetchRolePrompt(
  role: 'assistant' | 'worker' | 'refiner',
  options: { board?: string; name?: string },
  signal: AbortSignal,
): Promise<AgentPromptView> {
  const query = new URLSearchParams({ role });
  if (options.board) query.set('board', options.board);
  if (options.name) query.set('as', options.name);
  return (await get(`/api/agent-prompt?${query}`, signal)).json();
}

export async function fetchProjectSettings(signal: AbortSignal): Promise<ProjectSettings> {
  return (await get('/api/project/settings', signal)).json();
}

// Who does the paperwork and whether its note is due: never the whole settings, which run git.
export async function fetchPaperwork(
  signal: AbortSignal,
): Promise<Omit<ProjectSettings['paperwork'], 'remoteAdded'>> {
  return (await get('/api/project/paperwork', signal)).json();
}

// The remotes added after Otea first saw a repository (git is asked for each checkout).
export async function fetchRemoteAdded(
  signal: AbortSignal,
): Promise<ProjectSettings['paperwork']['remoteAdded']> {
  const body = (await (await get('/api/project/paperwork/remote-added', signal)).json()) as {
    remoteAdded?: ProjectSettings['paperwork']['remoteAdded'];
  };
  // (an answer that names none, a 404 included, is none)
  return body.remoteAdded ?? [];
}

// Disk space (src/app/disk.ts): what the project takes, what each time would free, and the choice.
export async function fetchDiskSpace(signal: AbortSignal): Promise<DiskView> {
  return (await get('/api/project/space', signal)).json();
}

export async function postFreeAfter(after: FreeAfter): Promise<DiskView> {
  return post('/api/project/space', { after });
}

// Files back from the trash: an item's, or one of its files (by its evidence id).
export async function postRestore(
  what: { item: string } | { evidence: number },
): Promise<{ restored: { files: number; held: number } }> {
  return post('/api/project/space/restore', what);
}

// The working copies of the agents (src/app/copies.ts): how many, what they are, what each takes,
// and the person's delete of one.
export async function fetchCopyCount(signal: AbortSignal): Promise<number> {
  const body = (await (await get('/api/project/copies/count', signal)).json()) as {
    count?: number;
  };
  return body.count ?? 0;
}

export async function fetchCopies(signal: AbortSignal): Promise<Copy[]> {
  return ((await (await get('/api/project/copies', signal)).json()) as { copies: Copy[] }).copies;
}

export async function fetchCopy(key: string, signal: AbortSignal): Promise<Copy> {
  const response = await get(`/api/project/copies/one?key=${encodeURIComponent(key)}`, signal);
  return ((await response.json()) as { copy: Copy }).copy;
}

export async function fetchCopySize(key: string, signal: AbortSignal): Promise<number> {
  const response = await get(`/api/project/copies/size?key=${encodeURIComponent(key)}`, signal);
  return ((await response.json()) as { bytes: number }).bytes;
}

export async function postDeleteCopy(key: string, stamp: string): Promise<void> {
  await post('/api/project/copies/delete', { key, stamp });
}

// Otea's pre-push hook in every repo of the project that has none (Publicar's offer, P2S-R3-1).
export async function installGitHook(): Promise<GitHookInstall> {
  return post<GitHookInstall>('/api/project/git-hook', {});
}

export async function addProjectPath(path: string): Promise<void> {
  await post('/api/project/paths', { path });
}

export async function relinkProjectPath(from: string, to: string, force: boolean): Promise<void> {
  await post('/api/project/paths/relink', { from, to, force });
}

export async function forgetProjectPath(path: string): Promise<void> {
  await post('/api/project/paths/forget', { path });
}

// The conversation with the project's assistant (Hablar): the newest page of messages, the page
// before `before`, or what came after `since`; the assistant's state beside them.
export async function fetchConversation(
  query: {
    before?: number;
    since?: number;
    limit?: number;
    // Words a turn mentions, all of them, wherever they stand in it (the search of the phone and Hablar).
    search?: string;
  } = {},
  signal: AbortSignal,
): Promise<ConversationView> {
  const params = new URLSearchParams();
  for (const [name, value] of Object.entries(query)) params.set(name, String(value));
  const qs = params.toString();
  return (await get(`/api/conversation${qs === '' ? '' : `?${qs}`}`, signal)).json();
}

// The project's assistant as the desk tells it: listening, connected or offline since when; null
// while the project has none. `firstOpen`: the project has no board of its own and no assistant, so
// the desk opens on the assistant view (app/first-open.ts); absent counts as no.
// `ownBoards`: it has a published board of its own (src/app/boards.ts `hasOwnBoards`): the one
// reading of «no boards yet» that the empty project page follows too.
export type AssistantRead = {
  assistant: AssistantView | null;
  firstOpen: boolean;
  ownBoards: boolean;
  // What decides whether the desk may tell the person there is a phone (src/app/phone-offer.ts):
  // none of it until the server says it.
  phone: PhoneOffer | undefined;
  // How the assistant is connected and what its harness says (src/core/assistant-link.ts); none from
  // an older server, which knows only the way by hand.
  link: AssistantLink | undefined;
  agents: AgentsLimit | undefined;
  // How the person likes their diagrams, this computer's one answer; none until they say.
  diagramStyle: Liking | undefined;
  // What to add to this device's clock to get the PC's (ms): the PC's `now` minus this device's at
  // the moment the answer arrived. 0 when the server sends none (an older one).
  skew: number;
};

export async function fetchAssistant(signal: AbortSignal): Promise<AssistantRead> {
  const body = (await (await get('/api/assistant', signal)).json()) as {
    assistant: AssistantView | null;
    firstOpen?: boolean;
    ownBoards?: boolean;
    phone?: { paired?: boolean; taken?: boolean; notices?: boolean };
    link?: AssistantLink;
    agents?: AgentsLimit;
    diagramLiking?: Liking;
    now?: string;
  };
  const server = body.now === undefined ? Number.NaN : Date.parse(body.now);
  const { phone } = body;
  const offer: PhoneOffer | undefined =
    phone === undefined
      ? undefined
      : phone.paired === true
        ? { paired: true }
        : { paired: false, taken: phone.taken === true, notices: phone.notices === true };
  return {
    assistant: body.assistant,
    firstOpen: body.firstOpen === true,
    ownBoards: body.ownBoards === true,
    phone: offer,
    link: body.link,
    agents: body.agents,
    diagramStyle: body.diagramLiking,
    skew: Number.isNaN(server) ? 0 : server - Date.now(),
  };
}

// The assistant's connection (src/core/assistant-link.ts lists the routes and who may call each).
export async function fetchHarnesses(signal: AbortSignal): Promise<HarnessFound[]> {
  const read = await get('/api/assistant/harnesses', signal);
  return ((await read.json()) as { harnesses: HarnessFound[] }).harnesses;
}

export const postLink = (link: { mode: LinkMode; harness?: HarnessId; command?: string }) =>
  post<{ link: AssistantLink }>('/api/assistant/link', link);

export const postLinkSet = (set: {
  model?: string;
  effort?: string;
  permission?: Permission;
  renew?: boolean;
}) => post<{ link: AssistantLink }>('/api/assistant/link/set', set);

// `command` is another agent's, to be tried before it is chosen.
export const postLinkCheck = (
  harness: HarnessId,
  kind: HarnessCheck['kind'],
  command?: string | undefined,
) =>
  post<{ check: HarnessCheck }>('/api/assistant/link/check', {
    harness,
    kind,
    ...(command ? { command } : {}),
  });

export const postLinkRetry = () => post<{ link: AssistantLink }>('/api/assistant/link/retry', {});

export const postAssistantStop = (turn?: string) =>
  post<{ stopped: boolean }>('/api/assistant/stop', turn === undefined ? {} : { turn });

export const postLinkAnswer = (ask: string, yes: boolean) =>
  post<{ link: AssistantLink }>(`/api/assistant/asks/${encodeURIComponent(ask)}`, { yes });

// The accounts of Claude Code on this computer: the signed-in desk's alone.
// `signing`: the account being signed in, whose program is asked again.
export async function fetchAccounts(
  signal: AbortSignal,
  signing?: string,
): Promise<AssistantAccounts> {
  const path = `/api/assistant/account${signing ? `?signing=${encodeURIComponent(signing)}` : ''}`;
  return (await (await get(path, signal)).json()) as AssistantAccounts;
}

// `endAgents`: the agents at work the person accepts to end rather than wait for; `all` when Otea
// cannot count them.
export const postAccount = (account: string, endAgents?: number | 'all') =>
  post<AssistantAccounts & { link: AssistantLink }>('/api/assistant/account', {
    account,
    ...(endAgents === undefined ? {} : { endAgents }),
  });

export const postAccountAdd = (name: string) =>
  post<AssistantAccounts>('/api/assistant/accounts', { name });

export const postAccountRemove = (name: string) =>
  post<AssistantAccounts>('/api/assistant/accounts/remove', { name });

// The most agents the assistant may have at work at once; null when the person sets no limit.
export const postAgentsMax = (max: number | null) =>
  post<{ max: number | null }>('/api/project/assistant-agents', { max });

// The language the project's assistant and what Otea writes for it speak (the desk's own screen
// language is another thing), and the person's change of it.
export async function fetchProjectLanguage(signal: AbortSignal): Promise<'en' | 'es'> {
  return ((await (await get('/api/project-language', signal)).json()) as { lang: 'en' | 'es' })
    .lang;
}

export async function postProjectLanguage(lang: 'en' | 'es'): Promise<'en' | 'es'> {
  return (await post<{ lang: 'en' | 'es' }>('/api/project-language', { lang })).lang;
}

// The on-screen guide: what the person has seen and whether it is on, kept for this computer and
// shared by every tab, project and paired phone (src/app/guide-state.ts).
export async function fetchGuide(signal: AbortSignal): Promise<GuideView> {
  return (await get('/api/guide', signal)).json() as Promise<GuideView>;
}

// Holds a moment to show it: true for whoever's claim is recorded first, so two pages open at once
// never both show it. It is not seen until the box was really up (`postGuideSeen`). `after`: this one
// follows the one just told with «Seguir». `asked`: the person asked to be shown where it is.
export async function postGuideClaim(
  id: GuideId,
  how: { after?: GuideId; asked?: boolean } = {},
): Promise<GuideClaim> {
  return post<GuideClaim>('/api/guide/claim', { id, ...how });
}

// The box was really up (long enough to read, or the person acted on it): the moment is seen now.
// `how`: shown because the person asked (`asked`), or already done by the person (`known`, a fact only
// this device holds).
export async function postGuideSeen(
  id: GuideId,
  how: 'told' | 'asked' | 'known' = 'told',
): Promise<GuideView> {
  return post<GuideView>('/api/guide/seen', {
    id,
    ...(how === 'asked' ? { asked: true } : how === 'known' ? { known: true } : {}),
  });
}

// The box went away unseen: the moment comes again.
export async function postGuideRelease(id: GuideId): Promise<GuideView> {
  return post<GuideView>('/api/guide/release', { id });
}

export async function postGuideOn(on: boolean): Promise<GuideView> {
  return post<GuideView>('/api/guide/on', { on });
}

// The guide's page was opened: who opened it is not asked about the guides.
export async function postGuideOpened(): Promise<GuideView> {
  return post<GuideView>('/api/guide/opened', {});
}

// Turns for the computer (src/server/computer-api.ts): each write answers with the view as it
// stands after it.
export async function fetchComputer(signal: AbortSignal): Promise<ComputerView> {
  return (await get('/api/computer', signal)).json() as Promise<ComputerView>;
}

// The switch is the signed-in desk's; the mode and freeing a turn a paired phone's too.
// The turns' own refusals, in the page's language and with none of the database's words.
const TURNS_REFUSALS = {
  turn_held: 'computer.refused.held',
  turns_off: 'computer.refused.off',
  turns_unreadable: 'computer.refused.unreadable',
} as const;

async function postTurns(path: string, payload: unknown): Promise<ComputerView> {
  try {
    return await post<ComputerView>(path, payload);
  } catch (error) {
    if (!(error instanceof Refused) || !(error.code && error.code in TURNS_REFUSALS)) throw error;
    const key = TURNS_REFUSALS[error.code as keyof typeof TURNS_REFUSALS];
    throw new Refused(t(key), error.kind, error.code);
  }
}

export async function postComputerSwitch(on: boolean): Promise<ComputerView> {
  return postTurns('/api/computer/switch', { on });
}

export async function postComputerMode(mode: Mode): Promise<ComputerView> {
  return postTurns('/api/computer/mode', { mode });
}

export async function postComputerFree(turn: number): Promise<ComputerView> {
  return postTurns(`/api/computer/turns/${turn}/free`, {});
}

// The one question to who used Otea before it had guides: `page` holds it while its box is up.
export async function postGuideQuestionClaim(page: string): Promise<GuideClaim> {
  return post<GuideClaim>('/api/guide/ask/claim', { page });
}

export async function postGuideQuestionRelease(page: string): Promise<GuideView> {
  return post<GuideView>('/api/guide/ask/release', { page });
}

// Their answer: on or off, or nothing for a box they closed.
export async function postGuideAnswer(on?: boolean): Promise<GuideView> {
  return post<GuideView>('/api/guide/ask/answer', on === undefined ? {} : { on });
}

export async function postGuideRearm(): Promise<GuideView> {
  return post<GuideView>('/api/guide/rearm', {});
}

// The person frees the assistant's post (a session that holds the name and does not listen): the
// desk's act, which another session then takes by declaring the role.
export async function freeAssistantPost(): Promise<{ freed: string }> {
  return post('/api/assistant/free', {});
}

// What waits for the person, as Otea counts it (src/app/pending.ts): Te toca, the numbers beside
// it and Hablar's «Te espera» strip read this.
export async function fetchPending(signal: AbortSignal): Promise<Pending> {
  return (await get('/api/pending', signal)).json();
}

// What the person says to the assistant: the text and the files, as a form when it has files. The
// Idempotency-Key makes a send that is repeated (a phone that never heard back) one message.
export function postMessage(
  input: {
    text: string;
    files?: readonly File[];
    marks?: readonly (MarksInput | null)[];
    replyTo?: number;
    // What the person was looking at (the panel beside a view): the view, exact ids, never prose.
    context?: MessageContext;
    // The open topic it is written in, and the message it cites (src/server/writes.ts).
    topic?: string;
    cites?: number;
  },
  clientKey: string,
): Promise<Message & { notes?: string[]; noteCodes?: NoteCode[] }> {
  const body = {
    text: input.text,
    ...(input.replyTo === undefined ? {} : { replyTo: input.replyTo }),
    ...(input.topic === undefined ? {} : { topic: input.topic }),
    ...(input.cites === undefined ? {} : { cites: input.cites }),
    ...(input.context === undefined ? {} : { context: input.context }),
  };
  const key = { 'idempotency-key': clientKey };
  const files = input.files ?? [];
  if (files.length === 0) return post<Message>('/api/conversation/messages', body, key);
  const form = new FormData();
  form.append('message', JSON.stringify({ ...body, ...marksPart(input.marks) }));
  for (const file of files) form.append('file', file, file.name);
  return post<Message>('/api/conversation/messages', form, key);
}

// The conversation's topics (src/app/topics.ts): the list with where each stands, searched by name
// and by what was said; one topic with its messages (the latest `limit`); and the person's acts.
export async function fetchTopics(
  search: string,
  signal: AbortSignal,
  looseAll = false,
): Promise<TopicList> {
  const qs =
    search.trim() === ''
      ? ''
      : `?search=${encodeURIComponent(search.trim())}${looseAll ? '&loose=all' : ''}`;
  const body = (await (await get(`/api/conversation/topics${qs}`, signal)).json()) as
    | Partial<TopicList>
    | undefined;
  // A read answered with no list (a PC that does not know topics) is no topics, never a crash.
  return {
    topics: body?.topics ?? [],
    totals: body?.totals ?? { topics: 0, turns: 0, messages: 0, noTopic: 0 },
    hits: body?.hits ?? [],
    loose: body?.loose ?? [],
    looseTotal: body?.looseTotal ?? body?.loose?.length ?? 0,
    sorting: body?.sorting ?? null,
  };
}

export async function fetchTopic(
  id: string,
  limit: number,
  signal: AbortSignal,
  reach?: number,
): Promise<TopicRead> {
  const body = (await (
    await get(
      `/api/conversation/topics/${encodeURIComponent(id)}?limit=${limit}${reach === undefined ? '' : `&reach=${reach}`}`,
      signal,
    )
  ).json()) as Partial<TopicRead> | undefined;
  if (!body?.topic) throw new Error(t('topics.page.gone'));
  return body as TopicRead;
}

// Puts a turn in a topic (`to`, or `name` for a new one), moves it out of `from` only, or stands it
// also in `to`. The answer carries the act to undo.
//
// Each act goes under an Idempotency-Key kept until it lands, so one sent again (a phone that never
// heard back, a second tap) is the same act, never a second one.
const attempts = new Map<string, string>();

async function once<T>(path: string, body: unknown): Promise<T> {
  const sig = `${path}|${JSON.stringify(body)}`;
  const key =
    attempts.get(sig) ??
    globalThis.crypto?.randomUUID?.() ??
    `k${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;
  attempts.set(sig, key);
  const done = await post<T>(path, body, { 'idempotency-key': key });
  attempts.delete(sig);
  return done;
}

export function moveTurnTo(
  message: number,
  body: { to?: string; name?: string; from?: string; also?: boolean },
): Promise<TopicActResult & { reused: boolean }> {
  return once(`/api/conversation/messages/${message}/topic`, body);
}

export function renameTopic(id: string, name: string): Promise<TopicActResult> {
  return once(`/api/conversation/topics/${encodeURIComponent(id)}/name`, { name });
}

export function joinTopic(id: string, into: string): Promise<TopicActResult> {
  return once(`/api/conversation/topics/${encodeURIComponent(id)}/join`, { into });
}

export function undoTopicAct(act: number): Promise<unknown> {
  return once(`/api/conversation/topic-acts/${act}/undo`, {});
}

// The person's one-tap correction of what a turn is: a request or a consultation.
export function correctTurn(message: number, kind: MessageKind): Promise<Message> {
  return post<Message>(`/api/conversation/messages/${message}/kind`, { kind });
}

// The person's tap on a question of the assistant's (a message with options): one of its options
// (by number, from 1), their own words, the decision left to the assistant, or «Ya no hace falta».
// It is their own message in reply to it, which the assistant hears.
export type AssistantAnswer = AnswerWords | { dismiss: true };

export function answerAssistantQuestion(message: number, given: AssistantAnswer): Promise<Message> {
  return post<Message>(`/api/conversation/messages/${message}/answer`, given);
}

// Deshacer after such a tap, while the assistant has not heard it: the question waits again.
export function unanswerAssistantQuestion(message: number): Promise<Message> {
  return post<Message>(`/api/conversation/messages/${message}/unanswer`, {});
}

// The Bandeja: the entries not filed yet, and the latest filed ones.
export async function fetchBandeja(signal: AbortSignal): Promise<BandejaView> {
  return (await get('/api/bandeja', signal)).json();
}

// What the person captures: free text and files, no board form. The Idempotency-Key makes a
// capture that is sent again (a phone that never heard back) one entry.
export function postCapture(
  input: { text: string; files?: readonly File[]; marks?: readonly (MarksInput | null)[] },
  clientKey: string,
): Promise<BandejaEntry> {
  const key = { 'idempotency-key': clientKey };
  const files = input.files ?? [];
  if (files.length === 0) return post<BandejaEntry>('/api/bandeja', { text: input.text }, key);
  const form = new FormData();
  form.append('message', JSON.stringify({ text: input.text, ...marksPart(input.marks) }));
  for (const file of files) form.append('file', file, file.name);
  return post<BandejaEntry>('/api/bandeja', form, key);
}

// The person's answer to a question a refiner asked on an entry: their words, one of its options
// (by number, from 1) or the decision left to the refiner.
export function postBandejaAnswer(id: number, given: AnswerGiven): Promise<BandejaEntry> {
  return post<BandejaEntry>(`/api/bandeja/${id}/answer`, given);
}

// You take back the tap you just gave on an option of a refiner's question on a note.
export function postBandejaUnanswer(id: number): Promise<BandejaEntry> {
  return post<BandejaEntry>(`/api/bandeja/${id}/unanswer`, {});
}

// The person sets an agent's escalation aside (the `signal` number of its row in Te espera).
export function postEscalationDismiss(signal: number): Promise<{ ok: true }> {
  return post<{ ok: true }>(`/api/escalations/${signal}/dismiss`, {});
}

// A note the assistant or its refiner closed, opened again by the person.
export function postBandejaReopen(id: number): Promise<BandejaEntry> {
  return post<BandejaEntry>(`/api/bandeja/${id}/reopen`, {});
}

// A file captured in the Bandeja, served to a signed-in browser.
export function bandejaFileUrl(id: number): string {
  return apiUrl(`/api/bandeja/attachments/${id}`);
}

// A file of the conversation, served to a signed-in browser (an image opens inline, the rest
// downloads).
export function attachmentUrl(id: number): string {
  return apiUrl(`/api/conversation/attachments/${id}`);
}

// What Otea runs when an agent hands in (Settings › Checks): read, written by the person, or a
// proposal accepted as it was seen (its hash) or declined.
export async function fetchChecks(signal: AbortSignal): Promise<ChecksSettings> {
  return (await get('/api/project/checks', signal)).json();
}

export async function saveChecks(repo: string, config: unknown): Promise<unknown> {
  return post('/api/project/checks', { repo, config });
}

export async function acceptChecks(id: number, hash: string): Promise<unknown> {
  return post('/api/project/checks/accept', { id, hash });
}

export async function declineChecks(id: number): Promise<unknown> {
  return post('/api/project/checks/decline', { id });
}

// Who does the project's paperwork (`dismiss`: «not now» to Otea's offer; `told`: the person read the
// note a project made now shows once).
export async function setPaperwork(
  mode: 'otea' | 'agent' | 'dismiss' | 'told',
): Promise<ProjectSettings['paperwork']> {
  return post('/api/project/paperwork', { mode });
}

// «It is the same project»: the person's word that a remote added after Otea first saw a repository is
// that repository (the same act as `otea repos add --name`).
export async function confirmSameProject(checkout: string): Promise<unknown> {
  return post('/api/project/paperwork/same-project', { checkout });
}

export async function setAssistantAgents(
  mode: 'yes' | 'ask' | 'no',
): Promise<{ assistantAgents: 'yes' | 'ask' | 'no' }> {
  return post('/api/project/assistant-agents', { mode });
}

// An invited person's reports (src/core/reports.ts; server/reports-api.ts). The invitation is saved
// and removed on the desk only; the rest is the desk's and a paired phone's.
export async function fetchReports(signal: AbortSignal): Promise<ReportsState> {
  return (await get('/api/reports', signal)).json();
}

export function saveReportsInvitation(code: string): Promise<InvitationResult> {
  return post('/api/reports/invitation', { code });
}

export function removeReportsInvitation(): Promise<ReportsState> {
  return post('/api/reports/invitation/remove', {});
}

// What would go with a report of an error, as it stands now.
export async function fetchReportData(
  query: { view?: string; item?: boolean; width?: number; height?: number },
  signal: AbortSignal,
): Promise<ReportData> {
  const params = new URLSearchParams();
  if (query.view) params.set('view', query.view);
  if (query.item) params.set('item', '1');
  if (query.width) params.set('width', String(query.width));
  if (query.height) params.set('height', String(query.height));
  return (await get(`/api/report-data?${params}`, signal)).json();
}

export async function fetchReportDraft(signal: AbortSignal): Promise<ReportDraft | null> {
  const response = await get('/api/reports/draft', signal);
  return ((await response.json()) as { draft: ReportDraft | null }).draft;
}

export async function saveReportDraft(content: ReportContent): Promise<ReportDraft> {
  return (await post<{ draft: ReportDraft }>('/api/reports/draft', content)).draft;
}

export async function discardReportDraft(key: string): Promise<void> {
  await post('/api/reports/draft/discard', { key });
}

// Sends the kept draft, only if it is still the one with this key.
export function sendReport(key: string): Promise<SendResult> {
  return post('/api/reports/send', { key });
}

export async function fetchMyReports(signal: AbortSignal): Promise<MyReports> {
  return (await get('/api/reports/mine', signal)).json();
}

export async function fetchReportNews(signal: AbortSignal): Promise<ReportNews> {
  return ((await (await get('/api/reports/news', signal)).json()) as { news: ReportNews }).news;
}

// The person saw these: no tab, app or phone tells them again.
export async function tellReportNews(numbers: number[]): Promise<void> {
  await post('/api/reports/news/told', { numbers });
}

// The person's rules (server/rules-api.ts): both lists, the log and what each agent was given.
export type RulesView = ReturnType<typeof rulesView>;
export type RuleView = RulesView['project'][number];
export type RuleSaid = RulesView['said'][number];
export type { ItemRules, LogComment, RuleList, RuleUndo, RuleWrite };
export type RuleWhereInput = { boards?: string[]; topics?: string[] };

// A server with no such read answers 404, which `get` lets through: said as a failed read.
async function getRules<T>(path: string, signal: AbortSignal): Promise<T> {
  const response = await get(path, signal);
  if (!response.ok) throw new Error(t('error.getFailed', { path, status: response.status }));
  return (await response.json()) as T;
}

export function fetchRules(signal: AbortSignal): Promise<RulesView> {
  return getRules('/api/rules', signal);
}

export async function fetchRuleLog(signal: AbortSignal): Promise<LogComment[]> {
  return (await getRules<{ comments: LogComment[] }>('/api/rules/log', signal)).comments;
}

export async function fetchItemRules(id: string, signal: AbortSignal): Promise<ItemRules[]> {
  const response = await get(`/api/items/${encodeURIComponent(id)}/rules`, signal);
  if (response.status === 404) return [];
  return ((await response.json()) as { received: ItemRules[] }).received;
}

export function addRule(input: {
  list: RuleList;
  text: string;
  where: RuleWhereInput;
}): Promise<RuleWrite> {
  return post<RuleWrite>('/api/rules', input);
}

export function editRule(
  ref: string,
  change: {
    text: string;
    where: RuleWhereInput;
    // What it was when the person saw it: the server refuses a change over a newer one.
    was: Pick<RuleView, 'text' | 'where'>;
  },
): Promise<RuleWrite> {
  return post<RuleWrite>(`/api/rules/${ref}`, change, {}, 'PUT');
}

export function removeRule(ref: string): Promise<RuleWrite> {
  return post<RuleWrite>(`/api/rules/${ref}`, {}, {}, 'DELETE');
}

export function moveRule(ref: string): Promise<RuleWrite> {
  return post<RuleWrite>(`/api/rules/${ref}/move`, {});
}

export function undoRule(undo: RuleUndo): Promise<unknown> {
  return post('/api/rules/undo', undo);
}

export function setRuleBatch(batchAt: number): Promise<unknown> {
  return post('/api/rules/settings', { batchAt });
}

export type { ReviewView };

export function fetchRulesReview(signal: AbortSignal): Promise<ReviewView> {
  return getRules('/api/rules/review', signal);
}

export function askRulesReview(): Promise<ReviewView> {
  return post<ReviewView>('/api/rules/review', {});
}
