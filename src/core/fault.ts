// What Otea keeps of a fault of its own, and how much of it. A report may carry these lines off the
// computer, so they are scrubbed when written, by an allow-list and never by a deny-list: an error's
// message can quote a path, a title or what the person typed, so none of it is ever copied. What is
// kept is the error's class, a code, a sentence of ours chosen by what the message looks like, and
// the places in Otea's own code it went through. The version and those places say which line threw.
import { constants } from 'node:os';
import { OteaError } from './errors.ts';

export const FAULT_PLACES = ['server', 'page', 'desktop'] as const;
export type FaultPlace = (typeof FAULT_PLACES)[number];

// The views of the desk (ui/src/selection.ts) and the pairing screen: the only names a page is said
// by, never an id or a title. The page's reporter is typed against this list.
export const VIEW_NAMES = [
  'toca',
  'atasco',
  'board',
  'triage',
  'projects',
  'settings',
  'performance',
  'preferences',
  'rules',
  'guide',
  'hablar',
  'lan',
  'studio',
  'modules',
  'brief',
  'computer',
  'pair',
] as const;
export type ViewName = (typeof VIEW_NAMES)[number];

export const viewName = (value: unknown): ViewName | undefined =>
  VIEW_NAMES.find((name) => name === value);

// Bounded in number, age and size. Each place has its own share, so a page that floods its share
// never pushes out what the server or the app kept.
export const KEPT_PER_PLACE: Readonly<Record<FaultPlace, number>> = {
  server: 100,
  page: 60,
  desktop: 40,
};
export const KEPT_MS = 14 * 24 * 60 * 60 * 1000;
const FRAMES_KEPT = 5;

// The limits of the reports service's `data.errors` (services/reports).
export const REPORT_ERRORS = 10;
export const ERROR_LINE = 500;

// A fault, scrubbed.
export type Fault = {
  name: string;
  code?: string;
  message?: string;
  // The server's route pattern (`GET /api/items/:id`) or the page's view.
  route?: string;
  frames: string[];
};

export type KeptFault = Fault & {
  where: FaultPlace;
  version: string;
  first: string;
  last: string;
  // At least this many times: two processes writing at once may count one less.
  count: number;
};

// Each answer is a sentence written here (or one built of words this expression itself lists), so
// matching loosely can leak nothing.
const SAID: readonly (readonly [RegExp, string])[] = [
  [/^Cannot (read|set) properties of (undefined|null)\b/, 'Cannot $1 properties of $2'],
  [/^Cannot convert undefined or null to object/, 'Cannot convert undefined or null to object'],
  [/ is not a function\b/, 'a value is not a function'],
  [/ is not a constructor\b/, 'a value is not a constructor'],
  [/ is not iterable\b/, 'a value is not iterable'],
  [/ is not defined$/, 'a name is not defined'],
  [/^(undefined|null) is not an object\b/, '$1 is not an object'],
  [/^can't access property /, 'cannot access a property of undefined or null'],
  [/^Maximum call stack size exceeded|^too much recursion/, 'maximum call stack size exceeded'],
  [/^Maximum update depth exceeded/, 'maximum update depth exceeded'],
  [/^Invalid (array length|string length|time value)/, 'invalid $1'],
  [
    /is not valid JSON|JSON at position \d|^Unexpected end of JSON input|^JSON(\.parse:| Parse error)/,
    'not valid JSON',
  ],
  [/^Minified React error #(\d{1,4})\b/, 'Minified React error #$1'],
  [/dynamically imported module|^Importing a module script failed/i, 'a module did not load'],
  [/out of memory|allocation failed/i, 'out of memory'],
];

function sentence(message: string): string | undefined {
  for (const [shape, said] of SAID) {
    const found = shape.exec(message);
    if (found) return said.replace(/\$(\d)/g, (_, n) => found[Number(n)] ?? '');
  }
  return undefined;
}

// What the system or SQLite says by itself: the call that failed, or SQLite's fixed words for its
// result code. Neither holds a path or a value.
function systemSentence(error: Record<string, unknown>): string | undefined {
  const { code, syscall, errstr, errcode } = error;
  if (code === 'ERR_SQLITE_ERROR' && typeof errstr === 'string' && /^[a-zA-Z ]{1,60}$/.test(errstr))
    return typeof errcode === 'number' ? `${errstr} (sqlite ${errcode})` : errstr;
  if (typeof syscall !== 'string') return undefined;
  // A spawn names its program after the call: only the call is kept.
  const call = syscall.split(' ')[0] ?? '';
  return /^[A-Za-z_]{2,30}$/.test(call) ? `system call ${call} failed` : undefined;
}

// The classes and codes that are said. Lists and no pattern: a word that only looks like an error's
// name can be somebody's.
const NAMES: ReadonlySet<string> = new Set(
  `Error TypeError RangeError ReferenceError SyntaxError EvalError URIError AggregateError
  InternalError AssertionError SystemError ThrownValueError ZodError HTTPException ChunkLoadError
  AbortError DataCloneError DataError ConstraintError EncodingError HierarchyRequestError
  InUseAttributeError IndexSizeError InvalidAccessError InvalidCharacterError
  InvalidModificationError InvalidNodeTypeError InvalidStateError NamespaceError NetworkError
  NotAllowedError NotFoundError NotReadableError NotSupportedError OperationError OverconstrainedError
  QuotaExceededError ReadOnlyError SecurityError TimeoutError TransactionInactiveError UnknownError
  VersionError WrongDocumentError
  OteaError UsageError CommandFailure GitSilent HarnessError PortInUseError NewerDatabaseError
  TailscaleFailure Unheard ReviewError StudioRequestError EngineError DownloadError`.split(/\s+/),
);
const CODES: ReadonlySet<string> = new Set([
  ...Object.keys(constants.errno),
  ...`ENOTFOUND EAI_AGAIN EAI_FAIL EAI_NONAME ENOSPC EDQUOT EROFS ELOOP
  ERR_SQLITE_ERROR ERR_INVALID_ARG_TYPE ERR_INVALID_ARG_VALUE ERR_OUT_OF_RANGE ERR_INVALID_STATE
  ERR_INVALID_URL ERR_MODULE_NOT_FOUND ERR_PACKAGE_PATH_NOT_EXPORTED ERR_STREAM_DESTROYED
  ERR_STREAM_PREMATURE_CLOSE ERR_STREAM_WRITE_AFTER_END ERR_SERVER_NOT_RUNNING ERR_SERVER_ALREADY_LISTEN
  ERR_HTTP_HEADERS_SENT ERR_SOCKET_CLOSED ERR_IPC_CHANNEL_CLOSED ERR_UNHANDLED_REJECTION
  ERR_WORKER_OUT_OF_MEMORY ERR_ASSERTION ERR_STRING_TOO_LONG ERR_FS_FILE_TOO_LARGE`.split(/\s+/),
]);

const PAGE_FRAME = /\/(assets\/[A-Za-z0-9_.-]+\.js|sw\.js)(?:\?[^\s:)]*)?:(\d+):(\d+)\)?\s*$/;
const OWN_FILE = /^(src|dist)\/[A-Za-z0-9_./-]+\.(ts|tsx|js|mjs|cjs)$/;

// A frame's path as `a/b/c`, whether Node wrote it as a path or as a file URL.
function slashed(path: string): string {
  let out = path;
  if (out.startsWith('file://')) {
    out = out.slice('file://'.length);
    try {
      out = decodeURIComponent(out);
    } catch {
      // a % that is no escape: taken as written
    }
    out = out.replace(/^\/([A-Za-z]:)/, '$1');
  }
  return out.replaceAll('\\', '/');
}

// `at name (place)`, `at place`, or Firefox's and Safari's `name@place`.
function placeOf(line: string): string | undefined {
  const v8 = /^\s+at (.*)$/.exec(line)?.[1];
  if (v8 !== undefined) {
    const open = v8.indexOf(' (');
    return v8.endsWith(')') && open >= 0 ? v8.slice(open + 2, -1) : v8.replace(/^async /, '');
  }
  return /^[^\s]*@(\S+:\d+:\d+)$/.exec(line)?.[1];
}

// The folder of Otea's own code; for the desk's page, whether a file is one of its built ones.
export type OwnCode = string | ((file: string) => boolean);

// Anything outside (the person's files, a dependency, Node itself) is left out.
function ownFrame(place: string, root: OwnCode): string | undefined {
  if (typeof root !== 'string') {
    const built = PAGE_FRAME.exec(place);
    return built && root(built[1] as string) ? `${built[1]}:${built[2]}:${built[3]}` : undefined;
  }
  const found = /^(.*):(\d+):(\d+)$/.exec(place);
  if (!found) return undefined;
  const path = slashed(found[1] as string);
  const base = `${slashed(root).replace(/\/+$/, '')}/`;
  // Windows says one drive with either case.
  const fold = (text: string) => (/^[A-Za-z]:/.test(base) ? text.toLowerCase() : text);
  if (!fold(path).startsWith(fold(base))) return undefined;
  const file = path.slice(base.length);
  if (!OWN_FILE.test(file) || file.includes('..') || file.includes('node_modules/'))
    return undefined;
  return `${file}:${found[2]}:${found[3]}`;
}

export function scrubFault(error: unknown, root: OwnCode): Fault {
  if (typeof error !== 'object' || error === null) return { name: 'ThrownValueError', frames: [] };
  const given = error as Record<string, unknown>;
  const { name, message, stack, code } = given;
  const text = typeof message === 'string' ? message : '';
  const kept: Fault = {
    name: typeof name === 'string' && NAMES.has(name) ? name : 'Error',
    frames: [],
  };
  if (typeof code === 'string' && (CODES.has(code) || error instanceof OteaError)) kept.code = code;
  const said = systemSentence(given) ?? sentence(text);
  if (said !== undefined) kept.message = said;
  if (typeof stack !== 'string') return kept;
  // The stack opens with the message, whose lines could pass for frames: what follows it is read.
  const at = text === '' ? -1 : stack.indexOf(text);
  const trace = at < 0 ? stack : stack.slice(at + text.length);
  for (const line of trace.split('\n')) {
    const place = placeOf(line.trimEnd());
    const frame = place === undefined ? undefined : ownFrame(place, root);
    if (frame !== undefined) kept.frames.push(frame);
    if (kept.frames.length === FRAMES_KEPT) break;
  }
  return kept;
}

// One entry as the report carries it, and as the person sees it before sending.
export function faultLine(fault: KeptFault): string {
  const parts = [
    `${fault.last.slice(0, 19)}Z`,
    fault.where,
    fault.version,
    `${fault.name}${fault.code ? ` [${fault.code}]` : ''}${fault.message ? `: ${fault.message}` : ''}`,
    fault.route ? `in ${fault.route}` : '',
    fault.count > 1 ? `x${fault.count}` : '',
    fault.frames.length > 0 ? `at ${fault.frames.join(' < ')}` : '',
  ];
  return parts.filter(Boolean).join(' ').slice(0, ERROR_LINE);
}
