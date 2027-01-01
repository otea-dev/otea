import type { DatabaseSync } from 'node:sqlite';
import { type Context, Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { compress } from 'hono/compress';
import { getCookie, setCookie } from 'hono/cookie';
import { z } from 'zod';
import { agentDetail } from '../app/agent-detail.ts';
import {
  assistantFacts,
  promptFacts,
  promptFor,
  promptKindOf,
  roleFacts,
} from '../app/agent-prompts.ts';
import { answerFields, answersFor, freeUnreadAnswers } from '../app/answer-unread.ts';
import { landedAhead } from '../app/approval-wait.ts';
import { askingItems, holderAsksOf } from '../app/asking.ts';
import { freeAssistant } from '../app/assistant.ts';
import {
  assistantAgents,
  assistantAgentsMax,
  setAssistantAgents,
  setAssistantAgentsMax,
} from '../app/assistant-agents.ts';
import { directChoice } from '../app/assistant-consent.ts';
import { assistantView } from '../app/assistant-waiting.ts';
import {
  answerBandeja,
  bandejaFileToServe,
  bandejaOfItem,
  captureToBandeja,
  listBandeja,
  reopenBandeja,
  retractBandejaAnswer,
} from '../app/bandeja.ts';
import { hasOwnBoards, syncBoardPresets } from '../app/boards.ts';
import { briefFor } from '../app/brief.ts';
import {
  APP_STAYS_SIGNED_IN,
  closeKeyWindow,
  closeOtherSessions,
  closeSession,
  keyWindowOpen,
  listSessions,
} from '../app/browser-sessions.ts';
import { acceptProposal, declineProposal, setChecks } from '../app/checks.ts';
import { checksSettings } from '../app/checks-settings.ts';
import { listCollectionViews, listShownCollectionViews } from '../app/collections.ts';
import { turnsStamp } from '../app/computer-view.ts';
import {
  attachmentToServe,
  correctKind,
  listConversation,
  messageIdOf,
  postPersonMessage,
  retractAnswer,
  turnsOfItem,
} from '../app/conversation.ts';
import { answerAssistantTap } from '../app/conversation-act.ts';
import { deviceByToken, listDevices, touchDevice } from '../app/devices.ts';
import { layoutOf, moveBoxes } from '../app/diagram-layout.ts';
import { diagramStyle, keepAnsweredStyle, setDiagramStyle } from '../app/diagram-style.ts';
import { diagramForView, withBoxes } from '../app/diagrams.ts';
import { diskLooker, projectBytes } from '../app/disk.ts';
import { dismissOpenEscalation } from '../app/escalate.ts';
import { listEvents } from '../app/events.ts';
import { markChanged } from '../app/evidence.ts';
import { presentMarks } from '../app/evidence-marks.ts';
import { adoptFacts, factsWaiting, stopFacts, sweepFacts } from '../app/facts.ts';
import { clearStaging, sha256Of } from '../app/file-content.ts';
import { firstOpen } from '../app/first-open.ts';
import { protectedBases } from '../app/gates.ts';
import {
  answerGuideQuestion,
  claimGuideQuestion,
  claimMoment,
  confirmMoment,
  guideOpened,
  guideView,
  judgeHistory,
  rearmGuide,
  releaseGuideQuestion,
  releaseMoment,
  setGuideOn,
} from '../app/guide-state.ts';
import { handInOf } from '../app/hand-in.ts';
import { changedUnderReview, handInIds } from '../app/hand-in-rounds.ts';
import { createItemWithEvidence } from '../app/intake.ts';
import {
  createItem,
  getItem,
  type ListItemsFilter,
  listItems,
  moveItem,
  requireItem,
  showItem,
  updateItem,
} from '../app/items.ts';
import { holdForLanding, landByOtea, landDueLater } from '../app/landing.ts';
import { rememberLanguage, storedLanguage } from '../app/language.ts';
import type { Launcher } from '../app/launcher.ts';
import { clockSignature, deskSignature, livenessSignature } from '../app/liveness.ts';
import { memoryMachine } from '../app/machine.ts';
import { mergeOnlyOf } from '../app/merge-only.ts';
import type { Meter } from '../app/meter.ts';
import { boardRoundOf, landWaitOf, liveBoardOf, liveBoards, rowFactsOf } from '../app/next.ts';
import { changeProposal, editNote, notesSummary, notesView, withdrawNote } from '../app/notes.ts';
import { listTargets } from '../app/notify-targets.ts';
import { markOpened, openedFiles } from '../app/opened.ts';
import { overlapsOf, scanned } from '../app/overlap.ts';
import { dismissProposal, paperworkOf, setPaperwork, tellPaperwork } from '../app/paperwork.ts';
import { pendingOf } from '../app/pending.ts';
import { performanceAcross, performanceOf } from '../app/performance.ts';
import {
  adoptTailscale,
  choosePhoneTransport,
  fetchProbe,
  isTransport,
  type Probe,
  phoneSettings,
  phoneStatus,
  RELAY_UNAVAILABLE,
  setLanOpen,
  switchToTailscale,
} from '../app/phone.ts';
import { phoneOffer } from '../app/phone-offer.ts';
import { keepLeasesOfAgentsThere, listAgents, processAlive } from '../app/presence.ts';
import { listPresetViews } from '../app/preset-views.ts';
import { estimatesOfItems, pinItems, priorityOf, setOrder } from '../app/priority.ts';
import { type Env, type Project, projectView } from '../app/project.ts';
import { projectLanguage, sayProjectLanguage } from '../app/project-language.ts';
import { answerQuestion, retractItemAnswer } from '../app/questions.ts';
import { linkItems, unlinkItems } from '../app/relations.ts';
import { reopenDropped } from '../app/reopen-dropped.ts';
import { confirmRemoteAdded, remotesAddedLater } from '../app/repos.ts';
import { reassignItem, restartItem, resumeItem, undoRelease } from '../app/restart.ts';
import { setReviewMark } from '../app/review-marks.ts';
import { answerRuleTap, retractRuleTap, ruleFacts } from '../app/rules.ts';
import { answerClashTap, retractClashTap } from '../app/rules-review.ts';
import { sendBackWithNotes } from '../app/send-back.ts';
import { sortingOf } from '../app/sorting.ts';
import { stepFactsOf } from '../app/step-facts.ts';
import {
  type GuidePairing,
  NO_TAILSCALE,
  readGuide,
  serveCommand,
  type TailscaleCli,
} from '../app/tailscale.ts';
import { sweepWhereAsked } from '../app/tidy.ts';
import {
  joinTopics,
  moveTurn,
  readTopic,
  readTopics,
  renameTopic,
  searchTopics,
  undoTopicAct,
} from '../app/topics.ts';
import { trashed } from '../app/trash.ts';
import type { TurnsSystem } from '../app/turns.ts';
import { systemTurns } from '../app/turns-computer.ts';
import { undoMove } from '../app/undo.ts';
import type { ComputerVoice } from '../app/voice-computer.ts';
import { clearWaitingOn, setWaitingOn } from '../app/waiting-on.ts';
import { waiveEvidence } from '../app/waive.ts';
import { localBehindOf } from '../cli/local-behind.ts';
import { mergedOutside } from '../cli/merged-outside.ts';
import { OTEA_VERSION } from '../cli/version.ts';
import {
  agentPrompt,
  connectFacts,
  isPromptKind,
  isRole,
  PROMPT_KINDS,
  ROLES,
  rolePrompt,
  roleTakesBoard,
} from '../core/agent-prompts.ts';
import { bandejaIdOf, type FromBandeja } from '../core/bandeja.ts';
import { PERIOD_HINT, parsePeriod } from '../core/board/performance.ts';
import { LANGS, type Lang } from '../core/board/template-words.ts';
import {
  type FromMessage,
  isMessageKind,
  MAX_MESSAGE_CHARS,
  MESSAGE_KINDS,
} from '../core/conversation.ts';
import { NOTICE_BYTES } from '../core/disk.ts';
import { OteaError } from '../core/errors.ts';
import { MAX_EVIDENCE_MB } from '../core/evidence.ts';
import type { FirewallView } from '../core/firewall.ts';
import { GUIDE_IDS, type GuideId, type GuideView } from '../core/guide.ts';
import { isAgentName } from '../core/item.ts';
import type { Pending } from '../core/pending.ts';
import { TURNS, type Turn } from '../core/workflow.ts';
import { trustChoice } from '../store/assistant-link.ts';
import { dataVersion, joinTransaction } from '../store/database.ts';
import { hasChosen } from '../store/disk.ts';
import { selectAccounts } from '../store/machine.ts';
import {
  type EventFilter,
  itemOfClientKey,
  selectEvents,
  selectStateEntries,
} from '../store/queries.ts';
import { lastGeneralAct } from '../store/rules.ts';
import { AssistantHost, type HostDeps } from './assistant-host.ts';
import { assistantRoutes } from './assistant-routes.ts';
import { boardsApi } from './boards.ts';
import { type ChangeFeed, createChangeFeed } from './changes.ts';
import { computerApi } from './computer-api.ts';
import { type Cuts, streamCuts } from './cuts.ts';
import { diagramApi } from './diagram-api.ts';
import { diffFilesOff } from './diff-files.ts';
import { diffOffTip } from './diff-tip.ts';
import { diskApi } from './disk-api.ts';
import { branchDrift } from './drift.ts';
import {
  errorBody,
  ForbiddenHost,
  InvalidQuery,
  RejectedRequest,
  toErrorResponse,
} from './errors.ts';
import { serveEvidence, serveStored } from './evidence.ts';
import { faultsApi, keepRouteFault } from './faults-api.ts';
import { itemFilesApi } from './files-api.ts';
import { type Harnesses, NO_HARNESSES } from './harnesses.ts';
import { DEFAULT_PORT, isAllowedHost, isApiPath } from './hosts.ts';
import { openProjects, type ProjectSource } from './hub.ts';
import { AttemptLimiter, type Clock, isLoopback, PairingCodes, plainAddress } from './lan.ts';
import { type LanAccess, type LanNetwork, lanAccess, openLan } from './lan-access.ts';
import { newerDatabaseMessage, newerDatabasePage } from './newer-database.ts';
import { noProjectPage, noProjectText } from './no-project.ts';
import { leaveNoteOnce } from './note-once.ts';
import { createNotifier, type Notifier } from './notifier.ts';
import { notifyApi } from './notify-api.ts';
import type { NpmUpdate } from './npm-update.ts';
import {
  assertCanManageDevices,
  assertPhoneOn,
  type Phone,
  pair,
  pairingView,
  peekPairing,
  qrCode,
  revoke,
  viaOf,
} from './pairing.ts';
import { serveDiffJson, servePreview } from './preview.ts';
import { projectReads } from './project-reads.ts';
import {
  addPath,
  agentsLimitOf,
  forgetPath,
  installGitHooks,
  type LinkOf,
  projectOverviews,
  relinkPath,
} from './projects.ts';
import { projectsApi, removalApi } from './projects-api.ts';
import { generateVapidKeys, type PushSender, type VapidKeys, webPushSender } from './push.ts';
import { digestOf, keepReplay, replaying, replayingTogether, replayOf } from './replays.ts';
import { reportsApi } from './reports-api.ts';
import { roundSame } from './round-same.ts';
import { rulesApi } from './rules-api.ts';
import {
  type Client,
  deviceCookie,
  isOpenApiCall,
  LOCAL,
  mountAuth,
  type OteaEnv,
  type Port,
  type Redeem,
  type Session,
  session,
} from './session.ts';
import { type LiveStreams, liveStreams } from './stream.ts';
import { sendTestPush } from './test-push.ts';
import { type Arrival, type PhoneTransport, proxied, tailscaleTransport } from './transports.ts';
import { BUILT_UI_DIR, mountUi } from './ui.ts';
import { bodiless, type ReceivedForm, receiveForm, withForm } from './uploads.ts';
import { voiceApi } from './voice-api.ts';
import {
  answerRequest,
  assertConfigurable,
  assertSameOrigin,
  assertSignedIn,
  assertWritable,
  assistantAnswerRequest,
  briefRequest,
  bringsForm,
  captureRequest,
  chosenAnswerRequest,
  clientKeyOf,
  createRequest,
  HUMAN_IN_UI,
  keyScopeOf,
  kindRequest,
  layoutRequest,
  linkRequest,
  MAX_CREATE_BYTES,
  MAX_INTAKE_FILES,
  markRequest,
  messageRequest,
  moveRequest,
  noteRequest,
  openedRequest,
  orderRequest,
  ownOrigin,
  pathRequest,
  pinRequest,
  placeRequest,
  reassignRequest,
  relinkRequest,
  sendBackRequest,
  surfaceOf,
  topicRequest,
  undoRequest,
  updateRequest,
  waitingOnRequest,
  waiveRequest,
} from './writes.ts';
import { wantsPage, wrongAddressPage } from './wrong-address.ts';

export type OteaServer = {
  app: Hono<OteaEnv>;
  // What the server keeps for the machine rather than for a project (app/machine.ts).
  machine: DatabaseSync;
  // The notifier of a project served, once it is open.
  notifierOf(id: string): Notifier | undefined;
  // What holds the assistant of a project served, opening the project if it must.
  assistantOf(id: string): AssistantHost | undefined;
  // The routes of a project's API as its router holds them, opening the project if it must; none
  // for a project not served. What write-guards.test.ts walks, so no write route goes unguarded.
  routesOf(id: string): { method: string; path: string }[];
  // Opens every project served now, so each one's notices go out from the start.
  sync(): void;
  // Phone access: the pairing code and the doors a phone comes through (opening the local network
  // opens its own; choosing Tailscale opens its own).
  phone: Phone;
  // The local network's door, opened and closed while the server runs (Settings › Phone, otea
  // phone lan --open, otea serve --lan).
  lan: LanAccess;
  listeningOn(port: number): void;
  close(): void;
};

// How often an open desk's server looks at what a process ending or a window running out changes
// (app/liveness.ts): the assistant's «conectado» is told false within this.
const LIVENESS_EVERY_MS = 2000;

export type ServerOptions = {
  pollIntervalMs?: number;
  // How often liveness is looked at (default LIVENESS_EVERY_MS).
  livenessEveryMs?: number;
  uiDir?: string;
  token?: string;
  // Takes a single-use sign-in link a command printed in place of `token` (see signin-links.ts).
  redeemSignInLink?: Redeem;
  // The home has another key than the last time: the links still waiting go (signin-links.ts).
  onNewKey?: () => void;
  // LAN access open from the start, for a caller that listens on every interface itself: the
  // addresses of this computer a paired device may reach it at, and the names (its mDNS
  // `<hostname>.local`) that resolve to one of them.
  lan?: { addresses: string[]; names?: string[] };
  // How the local network opens while the server runs (otea serve gives the real one; tests give a
  // fake). Without it, and without `lan`, the local network cannot open.
  network?: LanNetwork;
  now?: Clock;
  // Where the registry of the projects is found (OTEA_HOME).
  env?: Env;
  // The machine store (app/machine.ts); a fresh one in memory when none is given.
  machine?: DatabaseSync;
  // This computer's name, as a phone that pairs reads it.
  computer?: string;
  // The tailscale CLI Configuración's Tailscale option runs, and how a phone URL is tried; the
  // real ones only where otea serve runs (tests give fakes).
  tailscale?: TailscaleCli;
  probe?: Probe;
  // Notifications: the server's VAPID keys (otea serve keeps them in the Otea home; a test gets
  // fresh ones), how a push is sent (the real web push, or a fake), and how often the items are looked
  // at again for what a clock alone changes (a lease running out).
  notify?: {
    keys?: VapidKeys;
    sender?: PushSender;
    tickMs?: number;
    minuteOfDay?: (ms: number) => number;
    // Where each push's outcome is told (otea serve prints it).
    log?: (line: string) => void;
  };
  // How a pre-push hook the desk writes runs this Otea again, as otea hook install --git writes it
  // (otea serve gives its own); without it, the desk cannot write one.
  gitHook?: Launcher;
  // Tells a new version in the desk of the published package (npm-update.ts); none in the desktop
  // app, a checkout or a test that does not ask for it.
  npmUpdate?: NpmUpdate;
  // What otea serve knows of this computer's firewall, for the line beside the QR on Linux
  // (app/firewall.ts); tests that do not ask for it get none.
  firewall?: (port: number) => FirewallView | null;
  // Transcribes dictations on this computer (app/voice-local.ts); closed with the server.
  voice?: ComputerVoice;
  // Measures the computer while turns are on (app/meter.ts): given the projects served, looked at on
  // the server's own timer and closed with it. None in a test that does not ask for it.
  meter?: (projects: () => Project[]) => Meter;
  // What the desk reads of the turns asks of the computer (app/turns.ts): the system's unless a
  // test gives its own.
  turns?: TurnsSystem;
  // The assistant Otea holds (assistant-host.ts): what starts the person's agent (none found when
  // not given), how often it is looked at, what runs this server's CLI for its program (none: the
  // program takes the `otea` of the PATH), and for a test its clock and its processes.
  assistant?: { harnesses?: Harnesses; tickMs?: number } & Pick<
    HostDeps,
    'clock' | 'pid' | 'alive' | 'startOf' | 'end' | 'otea' | 'listing' | 'platform'
  >;
};

function isTurn(value: string): value is Turn {
  return (TURNS as readonly string[]).includes(value);
}

// `field=key=value`, repeatable, keeps the items whose field holds exactly that value.
function fieldsFilter(pairs: string[]): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const pair of pairs) {
    const separator = pair.indexOf('=');
    if (separator < 1) throw new InvalidQuery(`field expects key=value, got "${pair}"`);
    const key = pair.slice(0, separator);
    if (key in fields) throw new InvalidQuery(`field "${key}" given twice`);
    fields[key] = pair.slice(separator + 1);
  }
  return fields;
}

function itemsFilter(
  query: Record<string, string | undefined>,
  fields: string[] = [],
): ListItemsFilter {
  const { collection, state, type, turn, parent } = query;
  const filter: ListItemsFilter = {};
  if (collection !== undefined) filter.collection = collection;
  if (parent !== undefined) filter.parent = parent;
  if (state !== undefined) filter.state = state;
  if (type !== undefined) filter.type = type;
  if (turn !== undefined) {
    if (!isTurn(turn)) throw new InvalidQuery(`turn must be one of ${TURNS.join(', ')}`);
    filter.turn = turn;
  }
  if (fields.length > 0) filter.fields = fieldsFilter(fields);
  return filter;
}

// A cursor (`since`, from 0) or a count (`limit`, `latest`, from 1), as a whole number.
function wholeNumber(name: string, text: string | undefined, min: number): number | undefined {
  if (text === undefined) return undefined;
  const value = Number(text);
  if (!/^[0-9]+$/.test(text) || !Number.isSafeInteger(value) || value < min) {
    throw new InvalidQuery(`${name} must be a whole number of at least ${min}`);
  }
  return value;
}

// The same filter `otea events` reads, plus `latest`: the newest events, where a live feed starts.
function eventsFilter(query: Record<string, string | undefined>): EventFilter {
  const { item, collection } = query;
  const since = wholeNumber('since', query.since, 0);
  const limit = wholeNumber('limit', query.limit, 1);
  const latest = wholeNumber('latest', query.latest, 1);
  if (limit !== undefined && latest !== undefined) {
    throw new InvalidQuery('limit and latest cannot be combined');
  }
  return {
    ...(item === undefined ? {} : { item }),
    ...(collection === undefined ? {} : { collection }),
    ...(since === undefined ? {} : { since }),
    ...(limit === undefined ? {} : { limit }),
    ...(latest === undefined ? {} : { latest }),
  };
}

function tooLarge(): never {
  throw new RejectedRequest(
    413,
    'evidence_too_large',
    `Send at most ${MAX_INTAKE_FILES} files of ${MAX_EVIDENCE_MB} MB each`,
  );
}

// A write that names another project than the one it reached.
function madeForAnother(c: Context, id: string): boolean {
  const meant = c.req.header('x-otea-project');
  return meant !== undefined && meant !== '' && meant !== id;
}

// A body read to its end and not kept, within what the largest route takes.
async function readAway(request: Request, body: ReadableStream<Uint8Array>): Promise<void> {
  if (Number(request.headers.get('content-length')) > MAX_CREATE_BYTES) tooLarge();
  let size = 0;
  for await (const chunk of body) {
    size += chunk.byteLength;
    if (size > MAX_CREATE_BYTES) tooLarge();
  }
}

// The routes that take files, as a form.
const UPLOAD_PATH =
  /^\/p\/([^/]+)\/api\/(?:items|items\/[^/]+\/evidence|conversation\/messages|bandeja)$/;

// The request with all of its body here, within what the largest route takes. The route reads the
// very chunks that arrived, each let go as it is taken: a large body is held once, not twice. A form
// that brings files to a route that takes them is read as it arrives instead (uploads.ts).
async function arrived(request: Request, body: ReadableStream<Uint8Array>): Promise<Request> {
  if (Number(request.headers.get('content-length')) > MAX_CREATE_BYTES) tooLarge();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of body) {
    size += chunk.byteLength;
    if (size > MAX_CREATE_BYTES) tooLarge();
    chunks.push(chunk);
  }
  chunks.reverse();
  const held = new ReadableStream<Uint8Array>({
    pull(controller) {
      const chunk = chunks.pop();
      if (chunk) controller.enqueue(chunk);
      else controller.close();
    },
  });
  return new Request(request.url, {
    method: request.method,
    headers: request.headers,
    body: held,
    duplex: 'half',
    signal: request.signal,
  } as RequestInit);
}

// A tap or a few words: 20 000 characters at four bytes each, and room for the JSON around them.
const MAX_ANSWER_BYTES = MAX_MESSAGE_CHARS * 4 + 1024;
const MAX_KIND_BYTES = 1024;

// Every box a diagram may hold, each under a long id.
const MAX_LAYOUT_BYTES = 128 * 1024;

function layoutTooLarge(): never {
  throw new RejectedRequest(413, 'body_too_large', 'That is more than any diagram’s layout');
}

function answerTooLarge(): never {
  throw new RejectedRequest(
    413,
    'body_too_large',
    `An answer takes at most ${MAX_MESSAGE_CHARS} characters`,
  );
}

// What every project's API shares: the machine's doors, devices and settings.
type Doors = {
  lan: LanAccess;
  machine: DatabaseSync;
  source: ProjectSource;
  // A device paired or was revoked: every project's page and notifier hears of it.
  changed(): void;
  // A project was deleted: this server lets go of it (feed, notifier, database).
  release(id: string): void;
  // How another project's assistant is connected, for the overview of every project.
  linkOf: LinkOf;
  keys: VapidKeys;
  auth: Session;
  // The server's clock, and the streams to end once their browser is signed in no longer.
  now(): number;
  cuts: Cuts;
  phone: Phone;
  port: Port;
  env: Env;
  tailscale: TailscaleCli;
  probe: Probe;
  gitHook: Launcher | undefined;
  npmUpdate: NpmUpdate | undefined;
  firewall: ((port: number) => FirewallView | null) | undefined;
  voice: ComputerVoice | undefined;
  turns: TurnsSystem;
  // What starts the agent of an assistant Otea holds (harnesses.ts).
  harnesses: Harnesses;
  // The built desk: a fault of a page keeps only places in its files.
  uiDir: string;
  // How a push is sent, and where its outcome is told: a test push goes through them too.
  sender: PushSender;
  log: (line: string) => void;
};

// The liking «sober» as a page from before there were likings reads it.
const SOBER_SWITCHES = { colour: false, kinds: true, icons: true };

const TransportBody = z.object({ transport: z.string() });
const LanguageBody = z.object({
  lang: z.enum(LANGS as [Lang, ...Lang[]]),
  onlyIfUnset: z.boolean().optional(),
});
const ProjectLanguageBody = z.object({ lang: z.enum(LANGS as [Lang, ...Lang[]]) });
const ServeBody = z.object({ command: z.string() });
const MomentId = z.enum(GUIDE_IDS as [GuideId, ...GuideId[]]);
const GuideClaimBody = z.object({
  id: MomentId,
  after: MomentId.optional(),
  asked: z.boolean().optional(),
});
const GuideSeenBody = z.object({
  id: MomentId,
  asked: z.boolean().optional(),
  known: z.boolean().optional(),
});
const GuideOnBody = z.object({ on: z.boolean() });
// Which page holds the guide's question: any word of its own, never read as anything else.
const GuidePageBody = z.object({ page: z.string().min(1).max(64) });
const GuideAnswerBody = z.object({ on: z.boolean().optional() });

// What is the computer's rather than a project's: the session, the pairing code and the paired
// devices, and how a phone reaches the server. Answered at /api and in every project's API alike.
// `project`: the one whose pages ask, where it is a project's API (the guide tells its gigabyte
// once for each).
function machineApi(doors: Doors, project?: Project): Hono<OteaEnv> {
  const { auth, phone, port, machine } = doors;
  const own = project?.identity.id;
  // The project's own data past a gigabyte: measured only for the desk, until it was told, and not
  // where the person has already chosen about freeing.
  const isBig = (view: GuideView) =>
    project !== undefined &&
    !view.seen.some(({ id }) => id === 'space') &&
    !hasChosen(project.db) &&
    projectBytes(project) >= NOTICE_BYTES;
  return (
    new Hono<OteaEnv>()
      .route('/', faultsApi(doors.env, auth, doors.uiDir))
      .route(
        '/',
        reportsApi(doors.env, auth, () => doors.changed()),
      )
      .get('/session', (c) => {
        auth.renew(c);
        return c.json({
          canWrite: auth.canWrite(c),
          canManageDevices: auth.canManageDevices(c),
          canConfigure: auth.canConfigure(c),
        });
      })
      // The browsers signed in on this computer: for its signed-in desk alone, to see and close.
      .get('/browsers', (c) => {
        assertCanManageDevices(c, auth);
        const current = auth.current(c);
        const all = listSessions(machine, doors.now());
        return c.json(all.map((one) => ({ ...one, current: one.id === current })));
      })
      // What still holds the home's key is signed in too, and is no session in the list: it is taken
      // no more from here on, so it goes with the others.
      .post('/browsers/close-others', (c) => {
        assertConfigurable(c, auth);
        const earlier = keyWindowOpen(machine, doors.now());
        // Who asks while still holding the key is given its session first.
        const mine = auth.renew(c);
        closeKeyWindow(machine);
        const closed = closeOtherSessions(machine, mine, doors.now());
        doors.cuts.run();
        return c.json({ closed, earlier });
      })
      .post('/browsers/:id/close', (c) => {
        assertConfigurable(c, auth);
        const id = c.req.param('id');
        const mine = id === auth.current(c);
        const closed = closeSession(machine, id);
        // What was asked for is not said back: it could be a cookie pasted by mistake.
        if (closed === 'none') {
          throw new RejectedRequest(404, 'not_found', 'That browser is not signed in');
        }
        if (closed === 'app') throw new RejectedRequest(409, 'app_session', APP_STAYS_SIGNED_IN);
        if (mine) auth.forget(c);
        doors.cuts.run();
        return c.json({ closed: 1 });
      })
      // Which Otea answers, for the page that shows it and the report a person makes from it. Read
      // like every other call (a signed-in browser or a paired device), never open like /session.
      .get('/version', (c) => c.json({ version: OTEA_VERSION, platform: process.platform }))
      // A new version of Otea, told in this desk when it is served by the published package (npm-update.ts).
      // The signed-in desk of this computer only: a paired device is refused (assertConfigurable), and a
      // server that does not tell (the desktop app's, a checkout) answers `none`. Nothing identifying is
      // asked of the page or sent anywhere.
      .get('/update', async (c) => {
        // A read: signed in on this computer (a page's own GET sends no Origin, so no origin check).
        assertSignedIn(c, auth);
        if (!auth.canConfigure(c))
          throw new RejectedRequest(403, 'forbidden', 'Only the desk of this computer reads this', {
            kind: 'desk_only',
          });
        return c.json(doors.npmUpdate ? await doors.npmUpdate.view() : { none: true });
      })
      .post('/update/told', async (c) => {
        assertConfigurable(c, auth);
        const body: unknown = await c.req.json().catch(() => undefined);
        const version = (body as { version?: unknown } | undefined)?.version;
        if (typeof version !== 'string' || version.length > 20)
          throw new RejectedRequest(400, 'invalid_body', 'Expected {"version": string}');
        return c.json(doors.npmUpdate ? await doors.npmUpdate.told(version) : { none: true });
      })
      .post('/update/confirmed', async (c) => {
        assertConfigurable(c, auth);
        return c.json(doors.npmUpdate ? await doors.npmUpdate.confirmed() : { none: true });
      })
      // «Buscar actualizaciones»: the person asks the registry now. The signed-in desk of this computer
      // only; nothing is taken from the page.
      .post('/update/look', async (c) => {
        assertConfigurable(c, auth);
        return c.json(doors.npmUpdate ? await doors.npmUpdate.lookNow() : { none: true });
      })
      .post('/update/words', async (c) => {
        assertConfigurable(c, auth);
        return c.json(doors.npmUpdate ? await doors.npmUpdate.words() : { none: true });
      })
      // The language the person's desk is in, kept for what is made without a desk (otea init, otea
      // board add): the desk of this computer says it when it opens and on every switch, so it is
      // the one the person sees; a paired phone in another language fills it only while none is kept.
      .get('/language', (c) => c.json({ language: storedLanguage(machine) ?? null }))
      .post('/language', async (c) => {
        assertWritable(c, auth);
        const parsed = LanguageBody.safeParse(await c.req.json().catch(() => undefined));
        if (!parsed.success) {
          throw new RejectedRequest(
            400,
            'invalid_body',
            'Expected {"lang": "en" | "es", "onlyIfUnset"?: boolean}',
          );
        }
        const { lang, onlyIfUnset } = parsed.data;
        return c.json({
          language: rememberLanguage(machine, lang, onlyIfUnset && !auth.canConfigure(c)),
        });
      })
      // The on-screen guide: what the person has seen of it and whether it is on, kept for this
      // computer (app/guide-state.ts). The signed-in desk and a paired phone read and write it, from
      // the page's own origin; no agent reaches it. The history is read once, on the first look.
      .get('/guide', (c) => {
        assertSignedIn(c, auth);
        judgeHistory(machine, () =>
          doors.source.list().flatMap(({ project }) => (project ? [project] : [])),
        );
        const view = guideView(machine, new Date(), own);
        const big = auth.canConfigure(c) && isBig(view);
        const rules = project === undefined ? undefined : ruleFacts(project, machine);
        const accounts = selectAccounts(machine).some(({ harness }) => harness === 'claude');
        return c.json({
          ...view,
          ...(accounts ? { accounts } : {}),
          ...(big ? { big } : {}),
          ...(rules?.ruled ? { ruled: true } : {}),
          ...(rules?.listed ? { ruleListed: true } : {}),
        });
      })
      .post('/guide/claim', async (c) => {
        assertWritable(c, auth);
        const parsed = GuideClaimBody.safeParse(await c.req.json().catch(() => undefined));
        if (!parsed.success) {
          throw new RejectedRequest(
            400,
            'invalid_body',
            'Expected {"id": a moment, "after"?: a moment}',
          );
        }
        const { id, after, asked } = parsed.data;
        // Only a reservation: nothing is seen yet, so no page needs to hear of it.
        return c.json(claimMoment(machine, id, after, new Date(), asked === true, own));
      })
      // The box was really up (or the person acted on it): now it is seen, for every page.
      .post('/guide/seen', async (c) => {
        assertWritable(c, auth);
        const parsed = GuideSeenBody.safeParse(await c.req.json().catch(() => undefined));
        if (!parsed.success) {
          throw new RejectedRequest(400, 'invalid_body', 'Expected {"id": a moment}');
        }
        const { asked, known } = parsed.data;
        const view = confirmMoment(
          machine,
          parsed.data.id,
          new Date(),
          known === true ? 'known' : asked === true ? 'asked' : 'told',
          own,
        );
        doors.changed();
        return c.json(view);
      })
      // The box went away unseen: the moment comes again and no gap is owed.
      .post('/guide/release', async (c) => {
        assertWritable(c, auth);
        const parsed = GuideSeenBody.safeParse(await c.req.json().catch(() => undefined));
        if (!parsed.success) {
          throw new RejectedRequest(400, 'invalid_body', 'Expected {"id": a moment}');
        }
        return c.json(releaseMoment(machine, parsed.data.id, new Date(), own));
      })
      .post('/guide/on', async (c) => {
        assertWritable(c, auth);
        const parsed = GuideOnBody.safeParse(await c.req.json().catch(() => undefined));
        if (!parsed.success) {
          throw new RejectedRequest(400, 'invalid_body', 'Expected {"on": boolean}');
        }
        setGuideOn(machine, parsed.data.on);
        doors.changed();
        return c.json(guideView(machine, new Date(), own));
      })
      .post('/guide/rearm', (c) => {
        assertWritable(c, auth);
        rearmGuide(machine);
        doors.changed();
        return c.json(guideView(machine, new Date(), own));
      })
      // The guide's page was opened: who opened it is not asked about the guides.
      .post('/guide/opened', (c) => {
        assertWritable(c, auth);
        const asked = guideView(machine).ask === true;
        guideOpened(machine);
        if (asked) doors.changed();
        return c.json(guideView(machine, new Date(), own));
      })
      // The one question to who used Otea before it had guides: a page holds it while its box is up.
      .post('/guide/ask/claim', async (c) => {
        assertWritable(c, auth);
        const parsed = GuidePageBody.safeParse(await c.req.json().catch(() => undefined));
        if (!parsed.success)
          throw new RejectedRequest(400, 'invalid_body', 'Expected {"page": string}');
        return c.json(claimGuideQuestion(machine, parsed.data.page));
      })
      .post('/guide/ask/release', async (c) => {
        assertWritable(c, auth);
        const parsed = GuidePageBody.safeParse(await c.req.json().catch(() => undefined));
        if (!parsed.success)
          throw new RejectedRequest(400, 'invalid_body', 'Expected {"page": string}');
        return c.json(releaseGuideQuestion(machine, parsed.data.page));
      })
      // Their answer: on or off, or nothing for a box they closed.
      .post('/guide/ask/answer', async (c) => {
        assertWritable(c, auth);
        const parsed = GuideAnswerBody.safeParse(await c.req.json().catch(() => undefined));
        if (!parsed.success)
          throw new RejectedRequest(400, 'invalid_body', 'Expected {"on"?: boolean}');
        const view = answerGuideQuestion(machine, parsed.data.on);
        doors.changed();
        return c.json(view);
      })
      .get('/lan', (c) => {
        assertCanManageDevices(c, auth);
        return c.json(pairingView(machine, phone, port(), c.req.query('address'), doors.firewall));
      })
      .post('/lan/code', (c) => {
        assertCanManageDevices(c, auth);
        assertSameOrigin(c);
        assertPhoneOn(phone).codes.issue();
        return c.json(
          pairingView(machine, phone, port(), c.req.query('address'), doors.firewall),
          201,
        );
      })
      // The pairing dialog opened: it shows a code with its whole lifetime ahead, not the one otea
      // serve issued minutes before (P7-R3-5), unless that one may be in someone's hands now.
      .post('/lan/code/fresh', (c) => {
        assertCanManageDevices(c, auth);
        assertSameOrigin(c);
        if (phone.chosen()) phone.codes.fresh();
        return c.json(pairingView(machine, phone, port(), c.req.query('address'), doors.firewall));
      })
      // How a phone reaches the desk: the chosen transport, its URL and whether it answers there.
      .get('/phone', async (c) => {
        assertCanManageDevices(c, auth);
        return c.json(await phoneView(doors));
      })
      // Opens the local network to phones without a restart, and keeps it open for the next otea
      // serve; closing it stops listening there. Paired devices stay paired either way.
      .post('/lan/open', async (c) => {
        assertConfigurable(c, auth);
        await doors.lan.open();
        setLanOpen(machine, true);
        if (phone.chosen()) phone.codes.issue();
        return c.json(await phoneView(doors));
      })
      .post('/lan/close', async (c) => {
        assertConfigurable(c, auth);
        setLanOpen(machine, false);
        await doors.lan.close();
        return c.json(await phoneView(doors));
      })
      // Chooses the transport. Tailscale is set up first (tailscale serve points at this port) and
      // kept only once it is ready; the Otea relay is not available yet.
      .post('/phone', async (c) => {
        assertConfigurable(c, auth);
        const parsed = TransportBody.safeParse(await c.req.json().catch(() => undefined));
        const transport = parsed.success ? parsed.data.transport : '';
        if (!isTransport(transport)) {
          throw new RejectedRequest(
            400,
            'invalid_body',
            'Expected {"transport": "lan" | "tailscale"}',
          );
        }
        if (transport === 'relay') {
          throw new RejectedRequest(409, 'transport_unavailable', RELAY_UNAVAILABLE);
        }
        const check =
          transport === 'tailscale' ? await adoptTailscale(machine, doors.tailscale, port()) : null;
        if (transport === 'lan') choosePhoneTransport(machine, { transport, tailscaleHost: null });
        if (phone.chosen()) phone.codes.issue();
        // What a phone could be told (`notices`) follows the transport: the open desks read it again.
        doors.changed();
        const status = await phoneView(doors);
        return c.json({ ...status, ...(check ? { tailscale: check } : {}) });
      })
      // The guided path to Tailscale: each step read from this computer, done or still to do,
      // with the command Otea would run and the store pages as QR codes. It changes nothing.
      .get('/phone/tailscale', async (c) => {
        assertCanManageDevices(c, auth);
        const guide = await readGuide(doors.tailscale, port(), { pairing: pairingOf(machine) });
        const store = (url: string) => ({ url, qr: qrCode(url) });
        return c.json({
          ...guide,
          stores: { android: store(guide.stores.android), ios: store(guide.stores.ios) },
        });
      })
      // The one change Otea makes to Tailscale: the command the guide shows, word for word, run
      // only once the person confirmed it there; anything else is refused.
      .post('/phone/tailscale/serve', async (c) => {
        assertConfigurable(c, auth);
        const parsed = ServeBody.safeParse(await c.req.json().catch(() => undefined));
        const command = serveCommand(port());
        if (!parsed.success || parsed.data.command !== command) {
          throw new RejectedRequest(400, 'invalid_body', `Expected {"command": "${command}"}`);
        }
        const check = await switchToTailscale(machine, doors.tailscale, port());
        if (phone.chosen()) phone.codes.issue();
        doors.changed();
        return c.json({ ...(await phoneView(doors)), tailscale: check });
      })
      // One push to that device now, past the planner, the quiet hours and the spacing, with what
      // its push service answered.
      .post('/devices/:id/test-push', async (c) => {
        assertCanManageDevices(c, auth);
        assertSameOrigin(c);
        const id = c.req.param('id');
        if (!listDevices(machine).some((device) => device.id === id)) {
          throw new RejectedRequest(404, 'not_found', `No paired device ${id}`);
        }
        const answer = await sendTestPush(machine, doors.sender, id, doors.log);
        if (answer.result === 'gone') doors.changed();
        return c.json(answer);
      })
      .post('/devices/:id/revoke', (c) => {
        assertCanManageDevices(c, auth);
        assertSameOrigin(c);
        // Its push subscription goes with it.
        const device = revoke(machine, c.req.param('id'));
        // And what it was dictating.
        doors.voice?.forget(`device:${device.id}`);
        // And what it was following.
        doors.cuts.run();
        doors.changed();
        return c.json(device);
      })
      // Dictation transcribed on this computer, for the desk and a paired phone (voice-api.ts).
      .route('/voice', voiceApi(doors.voice, auth))
      // Turns for the computer: the computer's, not a project's (computer-api.ts).
      .route(
        '/',
        computerApi({
          auth,
          env: doors.env,
          turns: doors.turns,
          projectName: (id) => doors.source.list().find((each) => each.id === id)?.name ?? null,
          changed: () => doors.changed(),
          switched: () => void confirmMoment(machine, 'turns', new Date(), 'known'),
        }),
      )
      .route('/', projectsApi(doors))
  );
}

const PENDING_KEPT_MS = 3_000;

function api(project: Project, live: Live, doors: Doors): Hono<OteaEnv> {
  const { streams, notifier, looked } = live;
  const { auth, env, machine } = doors;
  // What waits for the person, as the last read found it: every open desk asks on each change, so
  // it is worked out again only after this server announces a change (its own writes), another
  // process writes (the database's data version moves), or PENDING_KEPT_MS passes, for what the
  // clock alone changes (a lease running out, the assistant going quiet). It does not subscribe to
  // the feed: a listener of its own would keep the feed polling with no desk open.
  let pendingKept: { at: number; version: string; value: Pending } | undefined;
  const feed: ChangeFeed = {
    ...live.feed,
    notify: () => {
      pendingKept = undefined;
      live.feed.notify();
      // What changed may wait for the assistant Otea holds.
      void live.assistant.look();
    },
  };
  // What the holder writes is read by the same feed.
  live.held.changed = () => feed.notify();
  return (
    new Hono<OteaEnv>()
      // A board published from another process (the CLI, another server) joins the catalog before
      // anything reads items; it costs one query when nothing was published.
      .use(async (_c, next) => {
        // A board's own words are read in the language it was made in, which is the agent's, on every
        // screen: the screen's language is for the desk's chrome, not for a board's content.
        syncBoardPresets(project);
        await next();
      })
      .route('/', machineApi(doors, project))
      .get('/project', (c) => c.json(projectView(project)))
      .get('/projects', (c) =>
        c.json(projectOverviews(doors.source.list(), project.identity.id, doors.linkOf)),
      )
      .route('/', removalApi(project, doors))
      .route('/', diskApi(project, { auth, env: doors.env, changed: () => live.feed.notify() }))
      // The person's rules: the desk writes them, the phone reads and undoes (app/rules.ts).
      .route(
        '/',
        rulesApi(project, {
          auth,
          machine,
          changed: (general) => {
            if (general) doors.changed();
            live.feed.notify();
          },
        }),
      )
      .route(
        '/',
        assistantRoutes(project, {
          auth,
          cuts: doors.cuts,
          host: live.assistant,
          harnesses: doors.harnesses,
          machine,
          env,
        }),
      )
      .route(
        '/',
        diagramApi(project, {
          auth,
          machine,
          projects: () => doors.source.list().flatMap(({ project: each }) => each ?? []),
          notify: () => feed.notify(),
          changed: () => doors.changed(),
        }),
      )
      .route('/', projectReads(project, env))
      // «The assistant may start agents»: yes, ask or no, and the most at once. The desk's, never an
      // agent's.
      .post('/project/assistant-agents', async (c) => {
        assertConfigurable(c, auth);
        const body: unknown = await c.req.json().catch(() => null);
        const { mode, max } = (typeof body === 'object' && body !== null ? body : {}) as {
          mode?: unknown;
          max?: unknown;
        };
        joinTransaction(project.db, () => {
          if (mode !== undefined || max === undefined) setAssistantAgents(project, mode);
          if (max !== undefined) setAssistantAgentsMax(project, max);
        });
        feed.notify();
        return c.json({
          assistantAgents: assistantAgents(project),
          max: assistantAgentsMax(project) ?? null,
        });
      })
      // Who does the project's paperwork: the desk's one tap, never an agent's and never the phone's
      // (app/paperwork.ts). `dismiss` is «not now» to Otea's offer.
      .post('/project/paperwork', async (c) => {
        assertConfigurable(c, auth);
        const body: unknown = await c.req.json().catch(() => null);
        const asked = typeof body === 'object' && body !== null ? (body as { mode?: unknown }) : {};
        const view =
          asked.mode === 'dismiss'
            ? dismissProposal(project, HUMAN_IN_UI.actor)
            : asked.mode === 'told'
              ? tellPaperwork(project, HUMAN_IN_UI.actor)
              : setPaperwork(project, asked.mode, HUMAN_IN_UI.actor);
        feed.notify();
        return c.json(view);
      })
      // «It is the same project»: the person's word, with one tap, that a remote they added after Otea
      // first saw a repository is that repository (the same act as `otea repos add --name`): the desk
      // says so where they turn Otea's landing on, so the first landing does not stop to ask. The
      // desk's alone, never an agent's and never the phone's.
      .post('/project/paperwork/same-project', async (c) => {
        assertConfigurable(c, auth);
        const body: unknown = await c.req.json().catch(() => null);
        const checkout =
          typeof body === 'object' && body !== null
            ? (body as { checkout?: unknown }).checkout
            : undefined;
        if (typeof checkout !== 'string' || checkout === '')
          throw new RejectedRequest(422, 'invalid_fields', 'Say which folder it is');
        const repo = confirmRemoteAdded(project, checkout, env);
        feed.notify();
        return c.json({ repo, remoteAdded: remotesAddedLater(project, env) });
      })
      // What Otea runs when an agent hands in (app/checks.ts): the person's alone. They write the
      // checks, or accept a proposal exactly as they looked at it (its hash), or decline it.
      .get('/project/checks', (c) => c.json(checksSettings(project, env)))
      .post('/project/checks', async (c) => {
        assertConfigurable(c, auth);
        const body = (await c.req.json().catch(() => null)) as {
          repo?: unknown;
          config?: unknown;
        } | null;
        if (typeof body?.repo !== 'string' || body.repo === '')
          throw new RejectedRequest(422, 'invalid_fields', 'Say which repo the checks are for');
        const done = setChecks(project, body.repo, body.config, HUMAN_IN_UI.actor);
        feed.notify();
        return c.json(done);
      })
      .post('/project/checks/accept', async (c) => {
        assertConfigurable(c, auth);
        const body = (await c.req.json().catch(() => null)) as {
          id?: unknown;
          hash?: unknown;
        } | null;
        if (typeof body?.id !== 'number' || typeof body.hash !== 'string')
          throw new RejectedRequest(
            422,
            'invalid_fields',
            'Say which proposal, and the hash you looked at',
          );
        const done = acceptProposal(project, body.id, body.hash, HUMAN_IN_UI.actor);
        feed.notify();
        return c.json(done);
      })
      .post('/project/checks/decline', async (c) => {
        assertConfigurable(c, auth);
        const body = (await c.req.json().catch(() => null)) as { id?: unknown } | null;
        if (typeof body?.id !== 'number')
          throw new RejectedRequest(422, 'invalid_fields', 'Say which proposal');
        declineProposal(project, body.id, HUMAN_IN_UI.actor);
        feed.notify();
        return c.json({ declined: body.id });
      })
      .post('/project/paths', async (c) => {
        assertConfigurable(c, auth);
        const { path } = await pathRequest(c);
        return c.json(addPath(project, path, env), 201);
      })
      .post('/project/paths/relink', async (c) => {
        assertConfigurable(c, auth);
        const { from, to, force } = await relinkRequest(c);
        return c.json(relinkPath(project, from, to, force, env));
      })
      .post('/project/paths/forget', async (c) => {
        assertConfigurable(c, auth);
        const { path } = await pathRequest(c);
        return c.json(forgetPath(project, path, env));
      })
      // Publicar's offer on a board that protects a branch: Otea's pre-push hook in every repo of
      // the project that has none, so git refuses the push the board refuses.
      .post('/project/git-hook', (c) => {
        assertConfigurable(c, auth);
        if (!doors.gitHook) {
          throw new RejectedRequest(
            409,
            'not_available',
            'This server cannot write a git hook: run otea hook install --git in the repository',
          );
        }
        return c.json(installGitHooks(project, doors.gitHook, env));
      })
      .get('/collections', (c) => c.json(listShownCollectionViews(project)))
      .get('/presets', (c) => c.json(listPresetViews(project)))
      .get('/agents', (c) => c.json({ agents: listAgents(project.db) }))
      // The project's assistant: connected, listening or offline since when; null while it has none.
      // `ownBoards`: the project has a board of its own (app/boards.ts `hasOwnBoards`); `firstOpen`:
      // it has none and no assistant, so the desk and the phone open on the assistant view
      // (app/first-open.ts). The desk reads both from here and derives neither.
      .get('/assistant', (c) => {
        // How the person likes their diagrams (app/diagram-style.ts), this computer's one answer;
        // left out until they say.
        const drawStyle = diagramStyle(machine);
        return c.json({
          assistant: assistantView(project.db) ?? null,
          // How it is connected (core/assistant-link.ts), and the agents it may start.
          link: live.assistant.view(),
          agents: agentsLimitOf(project),
          firstOpen: firstOpen(project),
          ownBoards: hasOwnBoards(project),
          // What decides whether the desk may tell the person there is a phone (app/phone-offer.ts).
          phone: phoneOffer(project, machine),
          ...(drawStyle ? { diagramLiking: drawStyle } : {}),
          // A page of the version before reads three switches here: sober, said in its own shape.
          ...(drawStyle === 'sober' ? { diagramStyle: SOBER_SWITCHES } : {}),
          // This computer's clock as the answer was made: the desk judges how long ago the
          // assistant did something by it, so a phone whose clock is off says the same as the PC.
          now: new Date().toISOString(),
        });
      })
      // The language the project and its assistant speak (what Otea writes for it with no desk to ask:
      // the assistant's and the agents' texts, a Pedido's title). The desk's own language is another
      // thing, kept for the screen only; the person may change this one from the desk (D-cd793f).
      .get('/project-language', (c) => c.json({ lang: projectLanguage(project, env) }))
      .post('/project-language', async (c) => {
        assertConfigurable(c, auth);
        const parsed = ProjectLanguageBody.safeParse(await c.req.json().catch(() => undefined));
        if (!parsed.success) {
          throw new RejectedRequest(400, 'invalid_body', 'Expected {"lang": "en" | "es"}');
        }
        const lang = sayProjectLanguage(project, parsed.data.lang);
        feed.notify();
        return c.json({ lang });
      })
      // The person frees the assistant's post (a session that holds the name and does not listen).
      // The desk's act, never an agent's or a phone's.
      .post('/assistant/free', (c) => {
        assertConfigurable(c, auth);
        const freed = freeAssistant(project.db);
        feed.notify();
        return c.json(freed);
      })
      // What waits for the person, computed from the records: items on their turn, the questions
      // of the Bandeja and of the assistant, the review that holds a board's queue (app/pending.ts).
      .get('/pending', (c) => {
        const now = Date.now();
        // An assistant that went quiet, an agent whose process ended or a board that has waited long
        // enough writes nothing: liveness and the feed's last look at the clock are part of the key,
        // so the desk's refetch after the change the feed sent never reads the old answer.
        const version = `${dataVersion(project.db)}${livenessSignature(project.db)}${looked.value}`;
        if (
          !pendingKept ||
          pendingKept.version !== version ||
          now - pendingKept.at > PENDING_KEPT_MS
        ) {
          const value = pendingOf(project, undefined, { processes: live.assistant.alive });
          pendingKept = { at: now, version, value };
        }
        return c.json(pendingKept.value);
      })
      // The person sets an escalation aside (Te espera): whether the assistant acted on it or not.
      .post('/escalations/:id/dismiss', (c) => {
        assertWritable(c, auth);
        dismissOpenEscalation(project, messageIdOf(c.req.param('id')));
        feed.notify();
        return c.json({ ok: true });
      })
      // What to paste into an agent's chat (Conectar un agente, the empty project): the first contact,
      // one more agent joining, or one more board; without a kind, the project's moment.
      .get('/agent-prompt', (c) => {
        const { kind, role, board, as: name } = c.req.query();
        if (kind !== undefined && !isPromptKind(kind))
          throw new InvalidQuery(`kind must be one of ${PROMPT_KINDS.join(', ')}`);
        // A role's text (the canonical way of working): the same one otea prompt --role prints, for
        // the desk to copy. A worker's board is required; the assistant and the refiner have none.
        if (role === undefined && (board !== undefined || name !== undefined))
          throw new InvalidQuery(`board and as go with role (${ROLES.join(', ')})`);
        if (role !== undefined) {
          if (!isRole(role)) throw new InvalidQuery(`role must be one of ${ROLES.join(', ')}`);
          if (kind !== undefined) throw new InvalidQuery('give a kind or a role, not both');
          if (role === 'worker' && !board) throw new InvalidQuery('role worker needs a board');
          if (!roleTakesBoard(role) && board !== undefined)
            throw new InvalidQuery(`role ${role} takes no board`);
          if (name !== undefined && !isAgentName(name))
            throw new InvalidQuery(`"${name}" cannot name an agent`);
          return c.json({
            kind: role,
            prompt: rolePrompt(role, projectLanguage(project, env), {
              ...(board ? roleFacts(project, board) : {}),
              ...(name ? { name } : {}),
              ...(role === 'assistant' ? assistantFacts(project, env) : {}),
            }),
          });
        }
        const moment = kind ?? promptKindOf(project);
        // The first contact is the assistant's text, with the onboarding in it (no board yet).
        if (moment === 'assistant')
          return c.json({
            kind: moment,
            prompt: promptFor(project, moment, projectLanguage(project, env), undefined, env),
          });
        // The pasted prompt and the list beside it name each board and step as the agent reads them
        // (`otea next`, `otea board`: each in the language it was made in), whatever the desk's
        // language. The prompt itself is in the project's language, as otea prompt writes it.
        const facts = promptFacts(project, moment);
        const first = 'first' in facts && facts.first === true ? { first: true } : {};
        return c.json({
          kind: moment,
          prompt: agentPrompt(moment, projectLanguage(project, env), facts),
          ...connectFacts(facts),
          ...first,
        });
      })
      // How each model performs (Rendimiento): per model family and effort, for a board and a period.
      .get('/performance', (c) => {
        const { board, since = 'all', projects } = c.req.query();
        if (!parsePeriod(since, new Date().toISOString())) {
          throw new InvalidQuery(`since takes ${PERIOD_HINT}`);
        }
        // `projects=all`: every project this server serves, read together (a board filter has no
        // meaning there: the same board name is two boards).
        if (projects === 'all') {
          const served = doors.source
            .list()
            .flatMap(({ id, name, project: each }) => (each ? [{ id, name, ctx: each }] : []));
          return c.json(performanceAcross(served, { since }));
        }
        return c.json(performanceOf(project, { board, since }));
      })
      .get('/agents/:name', (c) => c.json(agentDetail(project, c.req.param('name'))))
      .get('/items', (c) => {
        const items = listItems(project, itemsFilter(c.req.query(), c.req.queries('field')));
        // On a board, each item's round as the engine counts it, so every list agrees with it.
        const boards = liveBoards(project);
        const priority = priorityOf(project.db);
        // When each item entered its state: the turn it stands on began then (Te toca counts from it).
        const entered = selectStateEntries(project.db);
        // The questions that wait for the person: an item held by an agent that asks elsewhere.
        const asking = askingItems(project.db);
        const at = new Date().toISOString();
        const answers = answersFor(project, items, boards);
        // Git is asked about each branch once for the whole list.
        const scan = scanned(project);
        const estimated = estimatesOfItems(
          project,
          items,
          (collection) => boards.find((board) => board.collection === collection)?.def,
        );
        const handInOfRow = handInIds(project, boards);
        return c.json(
          items.map((item) => {
            const round = boardRoundOf(project, item, boards);
            // The notes of its round: how many, how many wait, and what the agent answered last.
            const notes = notesSummary(project, item, boards);
            // The person's order (app/priority.ts) and the role values an agent estimated.
            const order = priority.get(item.id);
            const estimates = estimated.get(item.id) ?? {};
            // A closed board item: who did it, and whether its branch was merged.
            const row = rowFactsOf(project, item, boards);
            const enteredAt = entered.get(item.id);
            const events = selectEvents(project.db, item.id);
            // Approved and waiting to land, or taken back by a conflict (src/app/step-facts.ts).
            const steps = stepFactsOf(
              boards.find((board) => board.collection === item.collection)?.def,
              item,
              events,
              landedAhead(scan, item),
            );
            // Held by an agent whose question waits for you on another item (P7-R3-9).
            const holderAsks = holderAsksOf(asking, item, at);
            // Approved and waiting for another to land first (src/app/land-order.ts).
            const landsAfter = landWaitOf(scan, item, at);
            return {
              ...item,
              ...row,
              ...steps,
              ...(landsAfter === undefined ? {} : { landsAfter }),
              ...(holderAsks === undefined ? {} : { holderAsks }),
              ...answerFields(answers.get(item.id)),
              ...(enteredAt === undefined ? {} : { enteredAt }),
              ...(round === undefined ? {} : { round }),
              ...(notes === undefined ? {} : { notes }),
              // The hand-in its page shows ('' before any): what a tick in a list is made on,
              // an item at its agent too, so a move of it is refused if something came in since.
              handIn: handInOfRow(item, events),
              ...(order === undefined || Object.keys(order).length === 0
                ? {}
                : { priority: order }),
              ...(Object.keys(estimates).length === 0 ? {} : { estimates }),
            };
          }),
        );
      })
      .post('/order', async (c) => {
        assertWritable(c, auth);
        const { collection, ids } = await orderRequest(c);
        setOrder(project, { collection, ids, ...HUMAN_IN_UI });
        feed.notify();
        return c.json({ ok: true });
      })
      .post('/pin', async (c) => {
        assertWritable(c, auth);
        const { ids, pinned } = await pinRequest(c);
        pinItems(project, { ids, pinned, ...HUMAN_IN_UI });
        feed.notify();
        return c.json({ ok: true });
      })
      .post('/items', bodyLimit({ maxSize: MAX_CREATE_BYTES, onError: tooLarge }), async (c) => {
        assertWritable(c, auth, true);
        const clientKey = clientKeyOf(c);
        const { files, ...request } = await createRequest(c);
        // The key's content: a key that made another item is refused, as Bandeja's and Hablar's are.
        const digest = digestOf([
          request,
          files.map((file) => [
            file.filename,
            sha256Of(file.bytes),
            ...(file.marks ? [file.marks] : []),
          ]),
        ]);
        replayOf(c, project, digest);
        // Sent again (a phone that never heard back): the item the first send made, not a second.
        const made = clientKey === undefined ? undefined : itemOfClientKey(project.db, clientKey);
        if (made !== undefined) {
          const { events: _events, ...item } = getItem(project, made);
          c.header('idempotent-replayed', 'true');
          return c.json(item, 200);
        }
        const input = {
          ...request,
          ...HUMAN_IN_UI,
          ...(clientKey === undefined ? {} : { clientKey }),
        };
        const item =
          files.length === 0
            ? createItem(project, input)
            : createItemWithEvidence(project, input, files);
        keepReplay(c, project, digest, 201, {});
        feed.notify();
        return c.json(item, 201);
      })
      .route('/', itemFilesApi(project, { auth, notify: () => feed.notify(), tooLarge }))
      // Sent packed: it carries the boxes of every version of the item's diagrams, and it is read
      // again at each change of the project.
      .get('/items/:id', compress(), (c) => {
        const id = c.req.param('id');
        let item: ReturnType<typeof showItem> & {
          holderAsks?: { by: string; item: string };
          answerFor?: string;
          answerHeld?: true;
          answerOpen?: { asked?: string };
          landsAfter?: { first: string; text: string; overlap?: true };
          fromMessages?: FromMessage[];
          fromBandeja?: FromBandeja;
          altered?: { id: number; filename: string }[];
        };
        try {
          item = pageItem(project, id);
        } catch (error) {
          // The page asks for null rather than a 404 when there is no such item (it says so
          // itself), so a mistyped link leaves no error in the browser's console.
          const missing = error instanceof OteaError && error.details?.kind === 'item_missing';
          if (missing && c.req.query('missing') === 'null') return c.json(null);
          throw error;
        }
        const board = liveBoardOf(project, item.collection);
        item = {
          ...item,
          ...stepFactsOf(board?.def, item, item.events, landedAhead(project, item)),
        };
        // Approved and waiting for an overlapping item to land first: the page says which, as the
        // list's row does.
        const landsAfter = landWaitOf(
          scanned(project),
          requireItem(project.db, item.id),
          new Date().toISOString(),
        );
        if (landsAfter) item = { ...item, landsAfter };
        const holderAsks = holderAsksOf(askingItems(project.db), item, new Date().toISOString());
        if (holderAsks) item = { ...item, holderAsks };
        const readers = answersFor(project, [item], board ? [board] : []);
        item = { ...item, ...answerFields(readers.get(item.id)) };
        // The turns of the conversation it came from: the page links back to them.
        const fromMessages = turnsOfItem(project, item.id);
        if (fromMessages.length > 0) item = { ...item, fromMessages };
        // The Bandeja entry it was refined from, the same way.
        const fromBandeja = bandejaOfItem(project, item.id);
        if (fromBandeja) item = { ...item, fromBandeja };
        // The page draws no file that is not the one handed in: it says so (read once per file,
        // again only when it changes).
        item = { ...item, evidence: markChanged(project.dataDir, item.evidence) };
        // Which of the person's pictures they may mark, and who has what they marked.
        item = { ...item, evidence: presentMarks(project, item, item.evidence) };
        // And beside Aprobar, while it waits for the person (hand-in-rounds.ts).
        const altered =
          item.turn === 'human'
            ? changedUnderReview(project, requireItem(project.db, item.id))
            : [];
        if (altered.length > 0) item = { ...item, altered };
        if (!item.archived) return c.json(item);
        // An archived board's collection is in no list: the page reads the item's words from here.
        const collection = listCollectionViews(project, { archived: true }).find(
          ({ name }) => name === item.collection,
        );
        return c.json({ ...item, archived: { ...item.archived, collection } });
      })
      .post('/items/:id/move', async (c) => {
        assertWritable(c, auth);
        const request = await moveRequest(c);
        const id = c.req.param('id');
        // Where Otea lands what is approved (the project has it do the paperwork), it takes the hold
        // in the approval's own transaction, so no agent waiting for work claims it first.
        const item = moveItem(project, {
          id,
          ...request,
          ...HUMAN_IN_UI,
          surface: surfaceOf(c),
          within: () => void holdForLanding(project, id),
        });
        feed.notify();
        // After the reply: the landing runs in this process, and says when it ends.
        setImmediate(() => landDueLater(project, env, () => feed.notify()));
        return c.json(item);
      })
      // «Try again» on an approved item Otea could not land: what `otea land` does (the count of waits
      // for the remote starts again), asked from the desk or from a paired phone that may approve, and
      // answered with what happened after it. The item itself is read again through the feed.
      .post('/items/:id/land', async (c) => {
        assertWritable(c, auth);
        const id = c.req.param('id');
        const done = await landByOtea(project, id, { env, manual: true });
        feed.notify();
        return c.json(done);
      })
      // Notes from the person to the agent doing the item's step: the thread (all of it, or a step
      // and round), and a new note, from the phone too; neither moves the item.
      .get('/items/:id/notes', (c) => {
        const { step } = c.req.query();
        const round = wholeNumber('round', c.req.query('round'), 1);
        const filter = {
          ...(step === undefined ? {} : { step }),
          ...(round === undefined ? {} : { round }),
        };
        return c.json(notesView(project, c.req.param('id'), filter));
      })
      .post('/items/:id/notes', async (c) => {
        assertWritable(c, auth);
        const request = await noteRequest(c);
        const id = c.req.param('id');
        // Sent again under the same key (a phone's queue that never heard back): one note.
        return leaveNoteOnce(c, project, id, request, () => feed.notify());
      })
      // A review comment changed or taken back while the review is open (app/notes.ts).
      .post('/items/:id/notes/:note/edit', async (c) => {
        assertWritable(c, auth);
        const { text } = await answerRequest(c);
        const id = c.req.param('id');
        const note = wholeNumber('note', c.req.param('note'), 1) ?? 0;
        editNote(project, { id, note, text, ...HUMAN_IN_UI });
        feed.notify();
        return c.json(notesView(project, id));
      })
      .post('/items/:id/notes/:note/change', async (c) => {
        assertWritable(c, auth);
        const { place } = await placeRequest(c);
        const id = c.req.param('id');
        const note = wholeNumber('note', c.req.param('note'), 1) ?? 0;
        changeProposal(project, { id, note, place, ...HUMAN_IN_UI });
        feed.notify();
        return c.json(notesView(project, id));
      })
      .post('/items/:id/notes/:note/withdraw', (c) => {
        assertWritable(c, auth);
        const id = c.req.param('id');
        const note = wholeNumber('note', c.req.param('note'), 1) ?? 0;
        withdrawNote(project, { id, note, ...HUMAN_IN_UI });
        feed.notify();
        return c.json(notesView(project, id));
      })
      // The files the person opened in the reader (app/opened.ts), on the desk or the phone: what
      // Aprobar counts as left unopened, the same on every device. No event, no feed change.
      // What a clone without Otea's hook pushed to the branch of an item in review since its
      // handoff (P3C-R3-1): the desk says so before the person approves. Asked of the remote, so
      // the page asks for it apart from the item.
      .get('/items/:id/drift', async (c) =>
        c.json({ drift: await branchDrift(project, c.req.param('id')) }),
      )
      // An item in its land step whose branch is in the base already, merged outside Otea (P1-R3-9):
      // the page says so instead of «an agent lands it now». Asked of git here, as the CLI does.
      .get('/items/:id/merged-outside', (c) => {
        const merged = mergedOutside(project, project.root, getItem(project, c.req.param('id')));
        return c.json({ merged: merged?.land ? merged : null });
      })
      // A Done item whose work reached the remote's base while the person's main checkout stayed
      // behind (an agent landed from a worktree): the page says so, with how to catch up.
      .get('/items/:id/local-behind', (c) =>
        c.json({ behind: localBehindOf(project, c.req.param('id')) ?? null }),
      )
      // The attached diff of an item in review, when it does not come from the tip its handoff
      // recorded (P1-R3-1): the desk says so before the person approves.
      .get('/items/:id/diff-tip', async (c) =>
        c.json({ off: await diffOffTip(project, c.req.param('id')) }),
      )
      // The same diff against the files the work handed off changes (P1-F2): the desk and the
      // phone warn when the two lists differ, naming both, and approving stays the person's.
      .get('/items/:id/diff-files', async (c) =>
        c.json({ mismatch: await diffFilesOff(project, c.req.param('id')) }),
      )
      // A round whose work holds the same files as the round it answers (P5-F2): the desk says so
      // before the person approves a change that did not happen.
      .get('/items/:id/round-same', (c) => c.json({ same: roundSame(project, c.req.param('id')) }))
      // A round that only merges main into the work the person approved, with what the merge
      // changed by hand: the review shows that alone (src/app/merge-only.ts).
      .get('/items/:id/merge-only', (c) =>
        c.json({ merge: mergeOnlyOf(project, c.req.param('id')) }),
      )
      // The other open items whose pushed branches change the files this one does: the one that
      // lands second meets a conflict, so the desk says so in the review.
      .get('/items/:id/overlaps', (c) =>
        c.json({ overlaps: overlapsOf(project, requireItem(project.db, c.req.param('id'))) }),
      )
      .get('/items/:id/opened', (c) =>
        c.json({ evidence: openedFiles(project, c.req.param('id')) }),
      )
      .post('/items/:id/opened', async (c) => {
        assertWritable(c, auth);
        const { evidence } = await openedRequest(c);
        const id = c.req.param('id');
        markOpened(project, { id, evidence, ...HUMAN_IN_UI });
        return c.json({ evidence: openedFiles(project, id) });
      })
      // The hand-in of a round (app/hand-in.ts): its files, each with the file of the round before it
      // answers, whether its bytes changed, a cheap size of the change, what the person judged of it, and
      // the count of what is left to see. The newest round unless ?round=N.
      .get('/items/:id/hand-in', (c) => {
        const round = wholeNumber('round', c.req.query('round'), 1);
        return c.json(handInOf(project, c.req.param('id'), round));
      })
      // A diagram of the item as the page draws it, with what changed since the round before: the
      // same comparison an agent reads (app/diagrams.ts), and the version compared with.
      .get('/items/:id/diagram', (c) => {
        const file = c.req.query('file');
        if (!file) throw new InvalidQuery('file is the diagram’s name');
        return c.json(diagramForView(project, c.req.param('id'), file));
      })
      // Where the person put the boxes of a diagram, and how they shaped its arrows
      // (app/diagram-layout.ts): no event, no feed change, and no agent is given it. A paired phone
      // reads them and may place boxes; an arrow is shaped only on the computer's desk.
      .get('/items/:id/diagram-layout', (c) => {
        const file = c.req.query('file');
        if (!file) throw new InvalidQuery('file is the diagram’s name');
        return c.json({ file, ...layoutOf(project, c.req.param('id'), file) });
      })
      .post(
        '/items/:id/diagram-layout',
        bodyLimit({ maxSize: MAX_LAYOUT_BYTES, onError: layoutTooLarge }),
        async (c) => {
          assertWritable(c, auth);
          const request = await layoutRequest(c);
          if (request.paths) assertConfigurable(c, auth);
          const kept = moveBoxes(project, {
            id: c.req.param('id'),
            ...request,
            ...HUMAN_IN_UI,
            surface: surfaceOf(c),
          });
          return c.json({ file: request.file, ...kept });
        },
      )
      // A file of the hand-in the person saw or judged (ok, has to change), on the desk or the phone: kept
      // by the file's bytes. Reading marks nothing, and nothing here stops an approval.
      .post('/items/:id/review-marks', async (c) => {
        assertWritable(c, auth);
        const request = await markRequest(c);
        const id = c.req.param('id');
        setReviewMark(project, { id, ...request, ...HUMAN_IN_UI, surface: surfaceOf(c) });
        feed.notify();
        return c.json(handInOf(project, id, request.round));
      })
      // The person's send-back of a review as one act: every note, the verdicts and the move back, or
      // nothing (app/send-back.ts). Sent again under the same Idempotency-Key, it answers the first send.
      .post('/items/:id/send-back', async (c) => {
        assertWritable(c, auth);
        const request = await sendBackRequest(c);
        const id = c.req.param('id');
        return replayingTogether(
          c,
          project,
          { id, ...request },
          200,
          () => {
            const done = sendBackWithNotes(project, {
              id,
              ...request,
              ...HUMAN_IN_UI,
              surface: surfaceOf(c),
            });
            return { item: done.moved.item, text: done.moved.text, notes: done.notes };
          },
          () => feed.notify(),
        );
      })
      // The conversation with the project's assistant (app/conversation.ts). The person writes only
      // here, signed in, from the UI's own origin: no command or tool of an agent makes a message
      // of the person's. Reading it marks nothing; the assistant's reading does.
      .get('/conversation', (c) => {
        const { since, before, limit, search, kind } = c.req.query();
        if (kind !== undefined && !isMessageKind(kind)) {
          throw new InvalidQuery(`kind must be one of ${MESSAGE_KINDS.join(', ')}`);
        }
        const from = wholeNumber('since', since, 0);
        const to = wholeNumber('before', before, 1);
        const page = wholeNumber('limit', limit, 1);
        if (from !== undefined && to !== undefined) {
          throw new InvalidQuery('since and before cannot be combined');
        }
        return c.json(
          listConversation(project, {
            ...(from === undefined ? {} : { since: from }),
            ...(to === undefined ? {} : { before: to }),
            ...(page === undefined ? {} : { limit: page }),
            ...(search === undefined ? {} : { search }),
            ...(kind === undefined ? {} : { kind }),
          }),
        );
      })
      .get('/conversation/attachments/:id', (c) => {
        assertSignedIn(c, auth, 'open the conversation files');
        const { file, path } = attachmentToServe(project, c.req.param('id'));
        return serveStored(
          c,
          project,
          { ...file, filename: file.name, contentType: file.contentType },
          path,
        );
      })
      .post(
        '/conversation/messages',
        bodyLimit({ maxSize: MAX_CREATE_BYTES, onError: tooLarge }),
        async (c) => {
          assertWritable(c, auth, true);
          const clientKey = clientKeyOf(c);
          const request = await messageRequest(c);
          const { message, replayed, notes, noteCodes } = postPersonMessage(project, {
            ...request,
            by: HUMAN_IN_UI.actor.name,
            // Each device keeps its own keys; the desk's browser is one more client.
            ...(clientKey === undefined
              ? {}
              : { clientKey: { scope: keyScopeOf(c), key: clientKey } }),
          });
          feed.notify();
          // Sent again (a phone that never heard back): the message the first send made.
          if (replayed) c.header('idempotent-replayed', 'true');
          // What was left out of it (a topic or a cite that is gone) is said; the message always went in.
          return c.json(
            notes.length === 0 ? message : { ...message, notes, noteCodes },
            replayed ? 200 : 201,
          );
        },
      )
      // The person's one-tap correction of what the assistant made of a turn.
      .post(
        '/conversation/messages/:id/kind',
        // A kind is one word: a few bytes of JSON, so anything large is refused before it is read.
        bodyLimit({ maxSize: MAX_KIND_BYTES, onError: answerTooLarge }),
        async (c) => {
          assertWritable(c, auth);
          const kind = await kindRequest(c);
          const message = correctKind(project, messageIdOf(c.req.param('id')), kind);
          feed.notify();
          return c.json(message);
        },
      )
      // The person's tap on a question of the assistant's: their own message, in reply to it.
      .post(
        '/conversation/messages/:id/answer',
        // An answer is a few words: far past a message's limit is refused before it is read.
        bodyLimit({ maxSize: MAX_ANSWER_BYTES, onError: answerTooLarge }),
        async (c) => {
          assertWritable(c, auth);
          const given = await assistantAnswerRequest(c);
          // Sent again under the same key (a phone that never heard back): the first result.
          return replaying(c, project, given, 201, () => {
            const asked = messageIdOf(c.req.param('id'));
            // A tap on a rule the assistant proposed adds it, in the same act (app/rules.ts).
            const general = lastGeneralAct(machine);
            const message = answerRuleTap(
              project,
              machine,
              asked,
              given,
              // A tap on a clash of the review removes or rewords what lost (app/rules-review.ts).
              () =>
                answerClashTap(
                  project,
                  machine,
                  asked,
                  given,
                  (left) =>
                    answerAssistantTap(
                      project,
                      asked,
                      left,
                      undefined,
                      HUMAN_IN_UI.actor.name,
                      surfaceOf(c),
                    ),
                  auth.canConfigure(c),
                ),
              auth.canConfigure(c),
            );
            // The list of all projects is on every project's page.
            if (lastGeneralAct(machine) !== general) doors.changed();
            // A tap on one of Otea's drawn answers is the person's style from now on.
            if (keepAnsweredStyle(project, machine, asked, message)) doors.changed();
            feed.notify();
            return message;
          });
        },
      )
      // The person takes back the answer they just gave (Deshacer), before the assistant heard it.
      .post('/conversation/messages/:id/unanswer', (c) => {
        assertWritable(c, auth);
        return replaying(c, project, null, 200, () => {
          const asked = messageIdOf(c.req.param('id'));
          const before = lastGeneralAct(machine);
          const question = retractRuleTap(
            project,
            machine,
            asked,
            () =>
              retractClashTap(
                project,
                machine,
                asked,
                () => retractAnswer(project, asked),
                auth.canConfigure(c),
              ),
            auth.canConfigure(c),
          );
          if (lastGeneralAct(machine) !== before) doors.changed();
          // The answer taken back takes the style it kept with it.
          if (question.asks === 'diagram_style') {
            setDiagramStyle(machine, undefined);
            doors.changed();
          }
          feed.notify();
          return question;
        });
      })
      // The conversation's topics (app/topics.ts): how its turns are grouped. Every surface reads
      // these (name, turns, counts, items, last date, where it stands as a key); the assistant says
      // topics only in its say, and only the person's signed-in acts below correct them.
      .get('/conversation/topics', (c) => {
        const { search } = c.req.query();
        const all = readTopics(project);
        // The older conversation's sorting, one reading beside the list (app/sorting.ts).
        const sorting = sortingOf(project);
        if (search === undefined || search.trim() === '')
          return c.json({ ...all, hits: [], loose: [], looseTotal: 0, sorting });
        return c.json({
          ...searchTopics(project, search, undefined, all, c.req.query('loose') === 'all'),
          totals: all.totals,
          sorting,
        });
      })
      .get('/conversation/topics/:id', (c) => {
        const limit = wholeNumber('limit', c.req.query('limit'), 1);
        const reach = wholeNumber('reach', c.req.query('reach'), 1);
        return c.json(
          readTopic(project, c.req.param('id'), {
            ...(limit === undefined ? {} : { limit }),
            ...(reach === undefined ? {} : { reach }),
          }),
        );
      })
      // Each act of the person's: signed in, from the page's own origin, with who and when kept and
      // what an undo needs given back (`undo.act`).
      .post(
        '/conversation/topics/:id/name',
        bodyLimit({ maxSize: MAX_KIND_BYTES, onError: answerTooLarge }),
        async (c) => {
          assertWritable(c, auth);
          const { name } = await topicRequest(c, 'name');
          return replaying(c, project, { name }, 200, () => {
            const done = renameTopic(project, c.req.param('id'), name, HUMAN_IN_UI.actor.name);
            feed.notify();
            return done;
          });
        },
      )
      .post(
        '/conversation/topics/:id/join',
        bodyLimit({ maxSize: MAX_KIND_BYTES, onError: answerTooLarge }),
        async (c) => {
          assertWritable(c, auth);
          const { into } = await topicRequest(c, 'join');
          return replaying(c, project, { into }, 200, () => {
            const done = joinTopics(project, c.req.param('id'), into, HUMAN_IN_UI.actor.name);
            feed.notify();
            return done;
          });
        },
      )
      .post(
        '/conversation/messages/:id/topic',
        bodyLimit({ maxSize: MAX_KIND_BYTES, onError: answerTooLarge }),
        async (c) => {
          assertWritable(c, auth);
          const body = await topicRequest(c, 'move');
          return replaying(c, project, body, 200, () => {
            const done = moveTurn(
              project,
              {
                message: messageIdOf(c.req.param('id')),
                ...(body.to === undefined ? {} : { to: body.to }),
                ...(body.name === undefined ? {} : { name: body.name }),
                ...(body.from === undefined ? {} : { from: body.from }),
                ...(body.also === undefined ? {} : { also: body.also }),
              },
              HUMAN_IN_UI.actor.name,
            );
            feed.notify();
            return done;
          });
        },
      )
      .post('/conversation/topic-acts/:act/undo', (c) => {
        assertWritable(c, auth);
        const act = Number(c.req.param('act'));
        if (!Number.isInteger(act) || act < 1) throw new InvalidQuery('act is a number from 1');
        return replaying(c, project, null, 200, () => {
          const done = undoTopicAct(project, act);
          feed.notify();
          return done;
        });
      })
      // The Bandeja (app/bandeja.ts): the person's rough captures. The person captures and answers
      // only here, signed in, from the UI's own origin: no command or tool of an agent makes an
      // entry or answers for the person.
      .get('/bandeja', (c) => {
        const filed = wholeNumber('filed', c.req.query('filed'), 0);
        return c.json({ entries: listBandeja(project, { filed: filed ?? 30 }) });
      })
      .get('/bandeja/attachments/:id', (c) => {
        assertSignedIn(c, auth, 'open the Inbox files');
        const { file, path } = bandejaFileToServe(project, c.req.param('id'));
        return serveStored(
          c,
          project,
          { ...file, filename: file.name, contentType: file.contentType },
          path,
        );
      })
      .post('/bandeja', bodyLimit({ maxSize: MAX_CREATE_BYTES, onError: tooLarge }), async (c) => {
        assertWritable(c, auth, true);
        const clientKey = clientKeyOf(c);
        const request = await captureRequest(c);
        const { entry, replayed } = captureToBandeja(project, {
          ...request,
          by: HUMAN_IN_UI.actor.name,
          // Each device keeps its own keys; the desk's browser is one more client.
          ...(clientKey === undefined
            ? {}
            : { clientKey: { scope: keyScopeOf(c), key: clientKey } }),
        });
        feed.notify();
        // Sent again (a phone that never heard back): the entry the first send made.
        if (replayed) c.header('idempotent-replayed', 'true');
        return c.json(entry, replayed ? 200 : 201);
      })
      // The person's answer to a question a refiner asked on an entry, from the phone too.
      .post(
        '/bandeja/:id/answer',
        bodyLimit({ maxSize: MAX_ANSWER_BYTES, onError: answerTooLarge }),
        async (c) => {
          assertWritable(c, auth);
          const given = await chosenAnswerRequest(c);
          const { question, ...words } = given;
          return replaying(c, project, given, 200, () => {
            const entry = answerBandeja(project, {
              id: bandejaIdOf(c.req.param('id')),
              question,
              ...words,
            });
            feed.notify();
            return entry;
          });
        },
      )
      // The person takes back the tap they just gave on a refiner's question (Deshacer).
      .post('/bandeja/:id/unanswer', (c) => {
        assertWritable(c, auth);
        return replaying(c, project, null, 200, () => {
          const entry = retractBandejaAnswer(project, { id: bandejaIdOf(c.req.param('id')) });
          feed.notify();
          return entry;
        });
      })
      // The person reopens a note the assistant or its refiner closed: it waits for the assistant
      // again.
      .post('/bandeja/:id/reopen', (c) => {
        assertWritable(c, auth);
        return replaying(c, project, null, 200, () => {
          const entry = reopenBandeja(project, { id: bandejaIdOf(c.req.param('id')) });
          feed.notify();
          return entry;
        });
      })
      // The person's answer to an agent's question, from the phone too: the turn goes back to the
      // agent, in the same round.
      .post(
        '/items/:id/answer',
        bodyLimit({ maxSize: MAX_ANSWER_BYTES, onError: answerTooLarge }),
        async (c) => {
          assertWritable(c, auth);
          const given = await chosenAnswerRequest(c);
          const id = c.req.param('id');
          answerQuestion(project, { id, ...given, ...HUMAN_IN_UI });
          feed.notify();
          return c.json(pageItem(project, id));
        },
      )
      // The person takes back the tap they just gave on an agent's question (Deshacer): it waits for
      // them again, while the agent has not acted on it.
      .post('/items/:id/unanswer', (c) => {
        assertWritable(c, auth);
        const id = c.req.param('id');
        return replaying(c, project, null, 200, () => {
          retractItemAnswer(project, { id, ...HUMAN_IN_UI });
          feed.notify();
          return pageItem(project, id);
        });
      })
      // The person lets an item go on without a file its step asks for (a screenshot an agent
      // with no browser cannot make): its handoff then passes, and the review says so.
      .post('/items/:id/waive', async (c) => {
        assertWritable(c, auth);
        const request = await waiveRequest(c);
        const waived = waiveEvidence(project, {
          id: c.req.param('id'),
          ...request,
          ...HUMAN_IN_UI,
        });
        feed.notify();
        return c.json(waived);
      })
      .post('/items/:id/update', async (c) => {
        assertWritable(c, auth);
        const { fields } = await updateRequest(c);
        const item = updateItem(project, {
          id: c.req.param('id'),
          fields,
          actor: HUMAN_IN_UI.actor,
        });
        feed.notify();
        return c.json(item);
      })
      .post('/items/:id/undo', async (c) => {
        assertWritable(c, auth);
        const undo = await undoRequest(c);
        const id = c.req.param('id');
        const item =
          'from' in undo
            ? undoMove(project, { id, from: undo.from, ...HUMAN_IN_UI, surface: surfaceOf(c) })
            : undoRelease(project, { id, ...HUMAN_IN_UI });
        feed.notify();
        return c.json(item);
      })
      // A stuck item: back in the queue of its step (Retomar), or left for an agent (Reasignar).
      .post('/items/:id/restart', (c) => {
        assertWritable(c, auth);
        const item = restartItem(project, { id: c.req.param('id'), ...HUMAN_IN_UI });
        feed.notify();
        return c.json(item);
      })
      // A discard the person takes back, whenever they see it was wrong (Reabrir): the item returns
      // to the state it left.
      .post('/items/:id/reopen-dropped', (c) => {
        assertWritable(c, auth);
        const item = reopenDropped(project, {
          id: c.req.param('id'),
          ...HUMAN_IN_UI,
          surface: surfaceOf(c),
        });
        feed.notify();
        return c.json(item);
      })
      // An item an agent set aside for later: the person takes it up again (Retomar, P7-R3-1).
      .post('/items/:id/resume', (c) => {
        assertWritable(c, auth);
        const item = resumeItem(project, { id: c.req.param('id'), ...HUMAN_IN_UI });
        feed.notify();
        return c.json(item);
      })
      // An item on the person's turn they asked someone else about: it waits on them, not for the
      // person, until they take it back (D-2e8543).
      .post('/items/:id/waiting-on', async (c) => {
        assertWritable(c, auth);
        const { who } = await waitingOnRequest(c);
        const item = setWaitingOn(project, { id: c.req.param('id'), who, ...HUMAN_IN_UI });
        feed.notify();
        return c.json(item);
      })
      .post('/items/:id/waiting-on/clear', (c) => {
        assertWritable(c, auth);
        const item = clearWaitingOn(project, { id: c.req.param('id'), ...HUMAN_IN_UI });
        feed.notify();
        return c.json(item);
      })
      .post('/items/:id/reassign', async (c) => {
        assertWritable(c, auth);
        const { agent } = await reassignRequest(c);
        const item = reassignItem(project, { id: c.req.param('id'), agent, ...HUMAN_IN_UI });
        feed.notify();
        return c.json(item);
      })
      .post('/items/:id/link', async (c) => {
        assertWritable(c, auth);
        const request = await linkRequest(c);
        const relation = linkItems(project, { id: c.req.param('id'), ...request, ...HUMAN_IN_UI });
        feed.notify();
        return c.json(relation, 201);
      })
      .post('/items/:id/unlink', async (c) => {
        assertWritable(c, auth);
        const request = await linkRequest(c);
        const relation = unlinkItems(project, {
          id: c.req.param('id'),
          ...request,
          ...HUMAN_IN_UI,
        });
        feed.notify();
        return c.json(relation);
      })
      .post('/brief', async (c) => c.json(briefFor(project, await briefRequest(c))))
      .get('/evidence/:id/file', (c) => {
        assertSignedIn(c, auth, 'open evidence files');
        // A diff in the parsed form, paged by file (server/preview.ts), when the page asks for it.
        if (c.req.query('format') === 'json') return serveDiffJson(c, project, c.req.param('id'));
        return serveEvidence(c, project, c.req.param('id'));
      })
      // The picture made of a file at attach, at a width (a GIF's frame, a PDF's page): 404 where none was
      // made, and the page shows the file itself.
      .get('/evidence/:id/preview', (c) => {
        assertSignedIn(c, auth, 'open evidence files');
        return servePreview(c, project, c.req.param('id'));
      })
      .route('/', boardsApi(project, feed, auth))
      .route('/', notifyApi(machine, notifier, doors.keys, auth, doors))
      .get('/events', (c) => c.json(listEvents(project, eventsFilter(c.req.query()))))
      .get('/stream', (c) => streams.handle(c))
      .all('*', (c) => c.json(errorBody('not_found', `No route ${c.req.path}`), 404))
  );
}

// What an unpaired device on the LAN may reach: the pairing screen, the files it loads, and the
// two pairing calls. Everything else waits for a device token.
function isPairingPath(c: Context): boolean {
  const { method, path } = c.req;
  if (method === 'POST') return path === '/api/pair' || path === '/api/pair/peek';
  if (method !== 'GET' && method !== 'HEAD') return false;
  // The home-screen manifest and icons too: a phone adds Otea to its home screen before it pairs.
  // The service worker is a static file like them; it caches nothing a request was refused.
  return (
    path === '/pair' ||
    // The app's page as a file: the installed app keeps it before the phone is paired, and a
    // redirect kept in its place would make every page load after pairing fail.
    path === '/index.html' ||
    path === '/manifest.webmanifest' ||
    path === '/sw.js' ||
    path.startsWith('/assets/') ||
    path.startsWith('/icons/') ||
    /^\/otea-[a-z-]+\.svg$/.test(path)
  );
}

function statusSources(doors: Doors) {
  const port = doors.port();
  return {
    port,
    lanUrls: doors.phone.lan?.urls(port) ?? [],
    tailscale: doors.tailscale,
    probe: doors.probe,
  };
}

// The Tailscale guide's last step, from the paired devices. A push subscription counts wherever the
// device paired: browsers give push only to a secure page, and the only HTTPS Otea has is Tailscale.
// Paired without one counts only once the device reached Otea through Tailscale (a LAN pairing is
// another origin, whose token the HTTPS page never sees).
function pairingOf(machine: DatabaseSync): GuidePairing {
  if (listTargets(machine).some(({ device }) => device !== null)) return 'push';
  return listDevices(machine).some(({ via }) => via === 'tailscale') ? 'paired' : 'none';
}

// The transport's status, whether the local network is open now, and whether opening it may make
// Windows ask for a firewall permission (Otea never changes the firewall itself).
async function phoneView(doors: Doors) {
  const status = await phoneStatus(doors.machine, statusSources(doors));
  return { ...status, lanOpen: doors.lan.isOpen(), firewallPrompt: process.platform === 'win32' };
}

function remoteAddress(c: Context): string | undefined {
  const incoming = (c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined)
    ?.incoming;
  const address = incoming?.socket?.remoteAddress;
  return address === undefined ? undefined : plainAddress(address);
}

// Last seen is written at most once a minute per device, not on every request.
const SEEN_EVERY_MS = 60 * 1000;

// A project's own live parts: its change feed, the pages' live streams and its notifier.
// `looked`: what the feed's last look at the clock found (app/liveness.ts `clockSignature`).
type Live = {
  feed: ChangeFeed;
  streams: LiveStreams;
  notifier: Notifier;
  looked: { value: string };
  // The program of an assistant Otea holds, and whom it tells of a change (the API's feed).
  assistant: AssistantHost;
  held: { changed: () => void };
};

type Host = Live & { app: Hono<OteaEnv> };

// The project a page is on: `/p/<id>/…`.
const PROJECT_PATH = /^\/p\/([^/]+)(\/.*)?$/;

// Browsers cap a cookie's lifetime at 400 days.
const LAST_COOKIE_MAX_AGE = 400 * 24 * 60 * 60;

// The project a browser last had open on this server, so `/` (the home-screen shortcut, a plain
// `otea serve`) opens it again. Named after the port, as the session is.
const lastCookie = (port: number) => `otea_project_${port}`;

function isProject(served: Project | ProjectSource): served is Project {
  return 'db' in served;
}

// An item as its page reads it: each diagram with its boxes, so the page pairs a round's files as
// the hand-in does (core/pairing.ts).
function pageItem(project: Project, id: string): ReturnType<typeof showItem> {
  const view = showItem(project, id, HUMAN_IN_UI);
  return { ...view, evidence: withBoxes(project, view.evidence) };
}

export function createServer(
  served: Project | ProjectSource,
  options: ServerOptions = {},
): OteaServer {
  const source = isProject(served) ? openProjects(served) : served;
  const machine = options.machine ?? memoryMachine();
  const ownMachine = options.machine === undefined;
  const now = options.now ?? Date.now;
  let port = DEFAULT_PORT;
  const app = new Hono<OteaEnv>();
  const lan = options.lan
    ? openLan({ addresses: options.lan.addresses, names: options.lan.names ?? [] })
    : lanAccess(app.fetch, () => port, options.network);
  const tailscaleDoor = (): PhoneTransport | undefined => {
    const { transport, tailscaleHost } = phoneSettings(machine);
    return transport === 'tailscale' && tailscaleHost
      ? tailscaleTransport(tailscaleHost)
      : undefined;
  };
  const phone: Phone = {
    get lan() {
      return lan.transport();
    },
    codes: new PairingCodes(now),
    attempts: new AttemptLimiter(now),
    settings: () => phoneSettings(machine),
    doors: () => [tailscaleDoor(), lan.transport()].filter((door) => door !== undefined),
    chosen: () =>
      phoneSettings(machine).transport === 'tailscale' ? tailscaleDoor() : lan.transport(),
  };
  // A request one of the open phone doors admits is a device's: from the local network, a private
  // address naming one of this computer's addresses or its own .local name (any other DNS name is
  // how a rebinding page gets in); through Tailscale, what tailscale serve forwards. It carries a
  // device token or reaches only the pairing screen. Any other request must come from this computer
  // and name localhost; one a proxy forwarded (X-Forwarded-For) is never this computer's own.
  const identify = (c: Context): Client => {
    const host = c.req.header('host');
    const remote = remoteAddress(c);
    const arrival: Arrival = { host, remote, forwardedFor: c.req.header('x-forwarded-for') };
    const admission = phone
      .doors()
      .map((door) => door.admit(arrival, port))
      .find((admitted) => admitted !== undefined);
    if (!admission) {
      const here = remote === undefined || isLoopback(remote);
      if (!here || proxied(arrival) || !isAllowedHost(host, port)) {
        throw new ForbiddenHost(`Host "${host ?? ''}" is not allowed`);
      }
      return { kind: 'local' };
    }
    const { address, secure } = admission;
    const device = deviceByToken(machine, getCookie(c, deviceCookie(port)) ?? '');
    if (!device) return { kind: 'unpaired', address, secure };
    const seen = device.lastSeenAt === null ? 0 : Date.parse(device.lastSeenAt);
    // How it came in now, kept with the time: the Tailscale guide's last step reads it.
    const via = viaOf(secure);
    if (now() - seen >= SEEN_EVERY_MS || device.via !== via) {
      touchDevice(machine, device.id, new Date(now()), via);
    }
    return { kind: 'device', device, address, secure };
  };
  // Each project's API runs as its own app; the client the root identified travels with the request.
  const clients = new WeakMap<Request, Client>();
  const boundPort = () => port;
  const cuts = streamCuts();
  const auth = session(options.token, boundPort, machine, now, {
    swapped: () => cuts.run(),
    newKey: options.onNewKey,
  });
  // An answer of the API is what is true now: no browser keeps it unless the route says so (a file of
  // evidence, by its etag). Without it Chromium keeps a 410 for ever, and a project deleted and
  // brought back went on reading as deleted.
  app.use(async (c, next) => {
    await next();
    if (isApiPath(c.req.path) && !c.res.headers.has('cache-control'))
      c.header('cache-control', 'no-store');
  });
  const unpaired = () =>
    new RejectedRequest(
      401,
      'unpaired',
      'This device is not paired; scan the pairing code shown on the desk',
    );
  app.use(async (c, next) => {
    const client = identify(c);
    c.set('client', client);
    clients.set(c.req.raw, client);
    if (client.kind === 'unpaired' && !isPairingPath(c)) {
      if (c.req.method === 'GET' && !isApiPath(c.req.path)) return c.redirect('/pair', 302);
      throw unpaired();
    }
    // Reaching this computer's port is not signing in: the API answers the signed-in browser and a
    // paired device only, so another program on this computer reads nothing without the token.
    const signedInCall = isApiPath(c.req.path) && !isOpenApiCall(c.req.method, c.req.path);
    const unsigned = () =>
      new RejectedRequest(401, 'unauthorized', 'Sign in with "otea open" to read from here');
    if (signedInCall && !auth.canRead(c)) throw unsigned();
    // What is sent to be written is judged once all of it has arrived: a request still on its way
    // when its session was closed, or its phone revoked, is not applied. One place, for every route.
    // Files wait on disk as they arrive, never whole in memory; what no route stored goes after it.
    const { body } = c.req.raw;
    let form: ReceivedForm | undefined;
    try {
      if (signedInCall && body) {
        const upload = uploadsInto(c);
        if (upload === undefined) c.req.raw = await arrived(c.req.raw, body);
        else if (!ownOrigin(c) || madeForAnother(c, upload.id)) {
          // Its route refuses it as it stands: nothing of it is kept.
          await readAway(c.req.raw, body);
          c.req.raw = bodiless(c.req.raw);
        } else {
          form = await receiveForm(c.req.raw, body, upload.dataDir, MAX_CREATE_BYTES, tooLarge);
          c.req.raw = withForm(c.req.raw, form);
        }
        const still = identify(c);
        c.set('client', still);
        clients.set(c.req.raw, still);
        if (still.kind === 'unpaired') throw unpaired();
        if (!auth.canWrite(c)) throw unsigned();
      }
      await next();
    } finally {
      form?.drop();
    }
  });
  // The project, and its folder, of a request that brings files to one of the routes that take them.
  const uploadsInto = (c: Context): { id: string; dataDir: string } | undefined => {
    if (c.req.method !== 'POST' || !bringsForm(c.req.header('content-type'))) return undefined;
    const id = UPLOAD_PATH.exec(c.req.path)?.[1];
    const dataDir = id === undefined ? undefined : source.get(id)?.dataDir;
    return id === undefined || dataDir === undefined ? undefined : { id, dataDir };
  };
  mountAuth(app, options.token, boundPort, auth, options.redeemSignInLink);
  const keys = options.notify?.keys ?? generateVapidKeys();
  const sender = options.notify?.sender ?? webPushSender(keys);
  const hosts = new Map<string, Host>();
  const computer = options.computer ?? 'Otea';
  const onError = (error: Error, c: Context) => {
    if (error instanceof ForbiddenHost && wantsPage(c)) {
      return c.html(wrongAddressPage(c.req.header('accept-language')), 403);
    }
    const { status, body } = toErrorResponse(error);
    // Only what nothing expected: a refusal is an answer, not a fault (server/faults-api.ts).
    if (body.error.code === 'unexpected') keepRouteFault(options.env ?? process.env, c, error);
    return c.json(body, status);
  };
  const doors: Doors = {
    uiDir: options.uiDir ?? BUILT_UI_DIR,
    lan,
    machine,
    source,
    changed() {
      for (const host of hosts.values()) {
        host.notifier.refresh();
        host.feed.notify();
      }
    },
    release: (id) => releaseHost(id),
    linkOf: (id) => hosts.get(id)?.assistant.view(),
    keys,
    auth,
    now,
    cuts,
    phone,
    port: boundPort,
    env: options.env ?? process.env,
    tailscale: options.tailscale ?? NO_TAILSCALE,
    probe: options.probe ?? fetchProbe,
    gitHook: options.gitHook,
    npmUpdate: options.npmUpdate,
    firewall: options.firewall,
    voice: options.voice,
    turns: options.turns ?? systemTurns(),
    harnesses: options.assistant?.harnesses ?? NO_HARNESSES,
    sender,
    log: options.notify?.log ?? (() => undefined),
  };

  const open = (project: Project): Host => {
    const { id } = project.identity;
    // The files of requests that died with their server, or of commands that did.
    clearStaging(project.dataDir, (pid) => processAlive(pid));
    trustChoice(project.db, () => directChoice(machine, project));
    // A process that ended, or a time that passed, writes nothing: the feed looks at liveness and at
    // what waits for the person on a timer, and a change in either reaches every open desk as a
    // change (and a presence, for the liveness). The last look is kept for /pending's answer.
    const looked = { value: '' };
    // Where a landing that ends says so: the feed, once it exists.
    const landed = { notify: () => {} };
    const feed = createChangeFeed(project.db, options.pollIntervalMs, {
      signature: () => {
        // A worker at a long step makes no call: its lease is kept before the desk could read it
        // as stuck while its session runs (H2).
        keepLeasesOfAgentsThere(project.db);
        // An answer nobody read in a minute frees its item, so the desk says it waits for an agent.
        freeUnreadAnswers(project);
        // The computer's switch and mode too: another desk or server may have set them.
        // And the list of all projects, which any desk server of this computer may write.
        looked.value = `${clockSignature(project)}|${turnsStamp(doors.env)}|${lastGeneralAct(machine)}`;
        return looked.value;
      },
      everyMs: options.livenessEveryMs ?? LIVENESS_EVERY_MS,
    });
    landed.notify = () => feed.notify();
    // A landing Otea had yet to do (an approval whose server was gone before it landed it, an item that
    // waited at its land step when the project turned to Otea), one whose process is gone, and one the
    // remote made wait run again (app/landing.ts): on the server's own clock, not the desk's, for a
    // server with no desk open lands what the person approved all the same.
    const landLook = () => landDueLater(project, doors.env, () => landed.notify());
    const landTimer = setInterval(landLook, options.livenessEveryMs ?? LIVENESS_EVERY_MS);
    landTimer.unref();
    setImmediate(landLook);
    // What a file attached needs a tool and time for (its previews, the frames of a GIF, the pages of a
    // PDF, app/facts.ts) is made here, one file at a time and gently, and the desk is told when it is.
    let making = false;
    const factsLook = () => {
      try {
        if (making || !factsWaiting(project)) return;
      } catch {
        // the project's database is closed or busy: looked at again
        return;
      }
      making = true;
      sweepFacts(project)
        .then((made) => {
          if (made > 0) feed.notify();
        })
        .catch(() => undefined)
        .finally(() => {
          making = false;
        });
    };
    const factsTimer = setInterval(factsLook, options.livenessEveryMs ?? LIVENESS_EVERY_MS);
    factsTimer.unref();
    // The files the person chose to free (app/disk.ts): what a delete left unfinished at every look,
    // and what has come due since, once an hour. Nothing when they chose no time.
    const diskLook = diskLooker(project, doors.env, () => feed.notify());
    const diskTimer = setInterval(diskLook, options.livenessEveryMs ?? LIVENESS_EVERY_MS);
    diskTimer.unref();
    setImmediate(diskLook);
    try {
      adoptFacts(project);
    } catch {
      // looked at again with the next start
    }
    setImmediate(factsLook);
    // The assistant Otea holds for the project, looked at on the server's clock: it starts, rests
    // and takes what waits with no desk open.
    const held = { changed: () => feed.notify() };
    const { harnesses: _, tickMs, ...processes } = options.assistant ?? {};
    const assistant = new AssistantHost({
      ...processes,
      project,
      env: doors.env,
      machine,
      harnesses: doors.harnesses,
      otea: options.assistant?.otea,
      instructions: (name) => {
        const facts = assistantFacts(project, doors.env);
        const lang = projectLanguage(project, doors.env);
        const say = (with_: typeof facts) =>
          rolePrompt('assistant', lang, { ...with_, name, direct: true });
        // Neither begins a new session, which would end the agents inside the one that runs: the
        // first board published takes the onboarding out of the text, and the session that has it was
        // told to skip it then; the person's maximum of agents is enforced by Otea itself. Nor does
        // the switch of the turns: the workers read how from `otea next`.
        return {
          text: say({ ...facts, ownBoards: facts.ownBoards === true }),
          rules: say({ ...facts, ownBoards: true, max: undefined, turns: false }),
        };
      },
      changed: () => held.changed(),
    });
    const assistantTimer = setInterval(() => void assistant.tick(), tickMs ?? LIVENESS_EVERY_MS);
    assistantTimer.unref();
    setImmediate(() => void assistant.tick());
    const closeFeed = feed.close;
    feed.close = () => {
      clearInterval(assistantTimer);
      void assistant.close();
      clearInterval(landTimer);
      clearInterval(factsTimer);
      clearInterval(diskTimer);
      // The tool making a preview for this project is ended with it.
      stopFacts(project);
      closeFeed();
    };
    const streams = liveStreams(feed, auth, cuts, () => deskSignature(project.db));
    const notifier = createNotifier(project, feed, {
      sender,
      targets: machine,
      now,
      log: doors.log,
      processes: assistant.alive,
      ...(options.notify?.tickMs === undefined ? {} : { tickMs: options.notify.tickMs }),
      ...(options.notify?.minuteOfDay === undefined
        ? {}
        : { minuteOfDay: options.notify.minuteOfDay }),
    });
    // Devices subscribed before this start are told from now on.
    notifier.refresh();
    // What a process that ended half way through taking a closed item's copy away left, finished in the
    // background and never in the way (app/tidy.ts).
    // Only where the project said yes, or a copy of Otea's is there: nothing runs for one that did not.
    void sweepWhereAsked(
      project.root,
      (itemId) => {
        try {
          return getItem(project, itemId).closes !== undefined;
        } catch {
          return false;
        }
      },
      paperworkOf(project) === 'otea',
      () => protectedBases(project),
    ).catch(() => undefined);
    const live = { feed, streams, notifier, looked, assistant, held };
    const projectApp = new Hono<OteaEnv>().basePath(`/p/${id}`);
    projectApp.use(async (c, next) => {
      c.set('client', clients.get(c.req.raw) ?? LOCAL);
      await next();
      // Whose answer it is, for the installed app's cache and its queue (ui/src/offline).
      c.header('x-otea-project', id);
    });
    // A write made for another project (a capture queued on the phone): never applied to this one.
    projectApp.use('/api/*', async (c, next) => {
      if (c.req.method !== 'GET' && madeForAnother(c, id))
        throw new RejectedRequest(
          409,
          'other_project',
          'This was made for another project, not the one at this address',
        );
      await next();
    });
    projectApp.route('/api', api(project, live, doors));
    projectApp.onError(onError);
    const host = { ...live, app: projectApp };
    hosts.set(id, host);
    return host;
  };

  // Stops serving a project and lets go of its database, so its folder can go.
  // The projects this server stopped serving because they were deleted: told to a page still open on
  // one (410), though nothing of them is kept on disk. Only in memory: a restart forgets them.
  const deleted = new Set<string>();
  const releaseHost = (id: string) => {
    const host = hosts.get(id);
    if (host) {
      deleted.add(id);
      host.notifier.close();
      host.streams.closeAll();
      host.feed.close();
      hosts.delete(id);
    }
    source.release?.(id);
  };

  const hostOf = (id: string): Host | undefined => {
    const held = hosts.get(id);
    if (held) return held;
    const project = source.get(id);
    return project ? open(project) : undefined;
  };

  const sync = () => {
    for (const each of source.list()) if (each.project) hostOf(each.id);
  };

  // The pairing screen's two calls: a device pairs with the computer, not with one project.
  app.post('/api/pair/peek', async (c) => c.json(await peekPairing(c, computer, phone)));
  app.post('/api/pair', async (c) => {
    const paired = await pair(c, machine, computer, phone, boundPort);
    doors.changed();
    return c.json(paired, 201);
  });
  app.route('/api', machineApi(doors));
  app.all('/api/*', (c) =>
    c.json(
      errorBody('not_found', `No route ${c.req.path}; a project's API is at /p/<id>/api`),
      404,
    ),
  );

  // `/`: the project this browser had open last, else the first one served.
  app.get('/', (c) => {
    const last = getCookie(c, lastCookie(port));
    const listed = source.list().filter((each) => each.project);
    const target = listed.find((each) => each.id === last) ?? listed[0];
    if (!target) {
      const language = c.req.header('accept-language');
      // Nothing opens because a newer Otea changed what there is: say that, not «no project yet».
      if (source.list().some((each) => each.newerDatabase) && wantsPage(c))
        return c.html(newerDatabasePage(language), 409);
      return (c.req.header('accept') ?? '').includes('text/html')
        ? c.html(noProjectPage(language), 404)
        : c.text(noProjectText(language), 404);
    }
    return c.redirect(`/p/${target.id}/`, 302);
  });

  app.all('/p/*', async (c, next) => {
    const match = PROJECT_PATH.exec(c.req.path);
    const id = match?.[1] ?? '';
    const rest = match?.[2] ?? '';
    const host = hostOf(id);
    // A project a newer Otea changed: said as that, with the way out (newer-database.ts).
    const tooNew = !host && source.list().some((each) => each.id === id && each.newerDatabase);
    if (isApiPath(rest)) {
      if (tooNew) throw new RejectedRequest(409, 'newer_database', newerDatabaseMessage());
      if (!host) {
        // A project the person deleted says so, apart from one that never was here.
        if (deleted.has(id) || trashed(doors.env).some((each) => each.id === id)) {
          throw new RejectedRequest(410, 'project_deleted', `The project ${id} was deleted`);
        }
        throw new RejectedRequest(404, 'no_project', `This server serves no project ${id}`);
      }
      return host.app.fetch(c.req.raw, c.env);
    }
    if (c.req.method !== 'GET' && c.req.method !== 'HEAD') return next();
    if (tooNew) return c.html(newerDatabasePage(c.req.header('accept-language')), 409);
    // A project no longer served (forgotten, its data gone): the home opens another.
    if (!host) return c.redirect('/', 302);
    if (rest === '') return c.redirect(`/p/${id}/`, 301);
    setCookie(c, lastCookie(port), id, {
      path: '/',
      sameSite: 'Lax',
      maxAge: LAST_COOKIE_MAX_AGE,
    });
    await next();
  });
  mountUi(app, options.uiDir ?? BUILT_UI_DIR);
  app.onError(onError);
  sync();
  const meter = options.meter?.(() => source.list().flatMap(({ project }) => project ?? []));
  void meter?.look();
  // A project another process deleted (the CLI) is let go of here: its feed and database stop, so its
  // folder can be finished (app/trash.ts), and every open desk on it learns it is gone.
  const letGo = setInterval(() => {
    // Starts or stops the sampler with the switch: a read of one file, which never rejects.
    void meter?.look();
    // Whatever goes wrong in a pass (a busy registry, a folder that does not answer) ends that pass only.
    try {
      // A browser closed from the terminal, or run out, lets go of what it had open.
      cuts.run();
      const served = new Set(source.list().map((each) => each.id));
      for (const id of [...hosts.keys()]) if (!served.has(id)) releaseHost(id);
    } catch {
      // looked at again two seconds later
    }
  }, options.livenessEveryMs ?? LIVENESS_EVERY_MS);
  letGo.unref();
  let closed = false;
  return {
    app,
    machine,
    phone,
    lan,
    notifierOf: (id) => hosts.get(id)?.notifier,
    assistantOf: (id) => hostOf(id)?.assistant,
    routesOf: (id) => (hostOf(id)?.app.routes ?? []).map(({ method, path }) => ({ method, path })),
    sync,
    listeningOn(listened) {
      port = listened;
    },
    close() {
      if (closed) return;
      closed = true;
      clearInterval(letGo);
      meter?.close();
      options.voice?.close();
      void lan.close();
      for (const host of hosts.values()) {
        host.notifier.close();
        host.streams.closeAll();
        host.feed.close();
      }
      hosts.clear();
      source.close();
      if (ownMachine) machine.close();
    },
  };
}
