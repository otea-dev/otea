// A CSV or a JSON read for what it says and not for how it is written: rows found by their key and
// cells that changed, keys that came and went, whatever the order or the spacing. Never a line diff.
// A table keeps its text and where each row is in it, and makes a row's cells only when asked, so
// that a file of any size costs little more than its text.

// ---- tables ----

// The end of the row that starts at `from`, and where the next one starts. A quote opens a quoted
// cell only at the cell's start.
function rowEnd(text: string, from: number, sep: string): [end: number, next: number] {
  let quoted = false;
  let start = true;
  for (let i = from; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') i++;
        else quoted = false;
      }
    } else if (c === '"' && start) {
      quoted = true;
      start = false;
    } else if (c === '\n') return [i, i + 1];
    else if (c === '\r') return [i, text[i + 1] === '\n' ? i + 2 : i + 1];
    else start = c === sep;
  }
  return [text.length, text.length];
}

function splitRow(row: string, sep: string): string[] {
  if (!row.includes('"')) return row.split(sep);
  const cells: string[] = [];
  let cell = '';
  let quoted = false;
  let start = true;
  for (let i = 0; i < row.length; i++) {
    const c = row[i];
    if (quoted) {
      if (c === '"' && row[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"' && start) {
      quoted = true;
      start = false;
    } else if (c === sep) {
      cells.push(cell);
      cell = '';
      start = true;
    } else {
      cell += c;
      start = false;
    }
  }
  cells.push(cell);
  return cells;
}

// Where each row of the text starts and ends, blank lines left out. A line with no quote is a row,
// found at once; only one with a quote is read character by character.
function indexRows(text: string, sep: string): number[] {
  const at: number[] = [];
  const returns = text.includes('\r');
  let from = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  let quote = -1;
  while (from < text.length) {
    if (quote < from) {
      quote = text.indexOf('"', from);
      if (quote < 0) quote = text.length;
    }
    const line = text.indexOf('\n', from);
    let end = line < 0 ? text.length : line;
    let next = end + 1;
    if (returns || quote < end) [end, next] = rowEnd(text, from, sep);
    if (end > from) at.push(from, end);
    from = next;
  }
  return at;
}

export function parseCsv(text: string, sep = ','): string[][] {
  const at = indexRows(text, sep);
  return Array.from({ length: at.length / 2 }, (_, i) =>
    splitRow(text.slice(at[i * 2], at[i * 2 + 1]), sep),
  );
}

// The separator of a table: a tab for a .tsv, else whichever of «,» and «;» its header has more of.
export function separatorOf(filename: string, text: string): string {
  if (/\.tsv$/i.test(filename)) return '\t';
  const end = text.indexOf('\n');
  const header = (end < 0 ? text : text.slice(0, end)).replace(/"[^"]*"/g, '');
  const count = (c: string) => header.split(c).length - 1;
  return count(';') > count(',') ? ';' : ',';
}

export type Cell = { col: string; before?: string; after?: string; changed: boolean };
export type RowStatus = 'same' | 'added' | 'removed' | 'changed';
export type TableRow = { key: string; status: RowStatus; cells: Cell[] };
export type Table = {
  cols: string[];
  keyCol: string;
  // Some key names more than one row: the repeats are told apart by their order.
  repeatedKeys: boolean;
  // The rows shown: every current one, and every one that left, where it was.
  length: number;
  row: (i: number) => TableRow;
  key: (i: number) => string;
  indexOf: (key: string) => number | undefined;
  // The rows that are not as they were.
  differing: number[];
  added: number;
  removed: number;
  changed: number;
  colsAdded: string[];
  colsRemoved: string[];
  // Columns for cells past the header, named «#» and their place.
  unnamed: string[];
};

// The column rows are found by: «id» (or «key», «sku»…) when the header has one, else the first.
function keyColumn(header: readonly string[]): number {
  const found = header.findIndex((h) => /^(id|key|sku|codigo|código|slug)$/i.test(h.trim()));
  return Math.max(found, 0);
}

// Names told apart when a header repeats one.
function unique(header: readonly string[]): { names: string[]; repeated: boolean } {
  const seen = new Map<string, number>();
  let repeated = false;
  const names = header.map((name) => {
    const n = (seen.get(name) ?? 0) + 1;
    seen.set(name, n);
    if (n > 1) repeated = true;
    return n > 1 ? `${name} #${n}` : name;
  });
  return { names, repeated };
}

type Side = {
  cols: string[];
  // How far the longest row goes, past the header too.
  width: number;
  count: number;
  raw: (i: number) => string;
  cells: (i: number) => string[];
  keys: string[];
  repeated: boolean;
};

// The separators between a row's cells: the ones inside a quoted cell are its words.
function separators(row: string, sep: string): number {
  let count = 0;
  if (!row.includes('"')) {
    for (let at = row.indexOf(sep); at >= 0; at = row.indexOf(sep, at + 1)) count++;
    return count;
  }
  let quoted = false;
  let start = true;
  for (let i = 0; i < row.length; i++) {
    const c = row[i];
    if (quoted) {
      if (c !== '"') continue;
      if (row[i + 1] === '"') i++;
      else quoted = false;
    } else if (c === '"' && start) {
      quoted = true;
      start = false;
    } else {
      start = c === sep;
      if (start) count++;
    }
  }
  return count;
}

// The cells a row has with something in them past the header: a separator left at a line's end is
// none. Only a row with separators enough is split to see.
function widthOf(row: string, sep: string, header: number): number {
  if (separators(row, sep) < header) return header;
  const cells = splitRow(row, sep);
  let end = cells.length;
  while (end > header && cells[end - 1] === '') end--;
  return Math.max(end, header);
}

function sideOf(text: string, sep: string, keyName?: string): Side {
  const at = indexRows(text, sep);
  const raw = (i: number) => text.slice(at[i * 2 + 2], at[i * 2 + 3]);
  const cells = (i: number) => splitRow(raw(i), sep);
  const count = Math.max(0, at.length / 2 - 1);
  const cols = unique(at.length === 0 ? [] : splitRow(text.slice(at[0], at[1]), sep)).names;
  const named = keyName === undefined ? -1 : cols.indexOf(keyName);
  const key = named < 0 ? keyColumn(cols) : named;
  // A key in the first column is read without splitting the row.
  const keyOf = (i: number) => {
    const row = raw(i);
    if (key !== 0 || row.startsWith('"')) return splitRow(row, sep)[key] ?? '';
    const end = row.indexOf(sep);
    return end < 0 ? row : row.slice(0, end);
  };
  const keys = unique(Array.from({ length: count }, (_, i) => keyOf(i)));
  let width = cols.length;
  for (let i = 0; i < count; i++) width = Math.max(width, widthOf(raw(i), sep, cols.length));
  return { cols, width, count, raw, cells, keys: keys.names, repeated: keys.repeated };
}

const STATUS: RowStatus[] = ['same', 'added', 'removed', 'changed'];

export function readTable(before: string | undefined, after: string, sep = ','): Table {
  const now = sideOf(after, sep);
  const keyCol = now.cols[keyColumn(now.cols)] ?? '';
  const was = before === undefined ? undefined : sideOf(before, sep, keyCol);
  const colsAdded = was ? now.cols.filter((c) => !was.cols.includes(c)) : [];
  const colsRemoved = was ? was.cols.filter((c) => !now.cols.includes(c)) : [];
  const cols = [...now.cols, ...colsRemoved];
  const nowCol = cols.map((c) => now.cols.indexOf(c));
  const wasCol = cols.map((c) => was?.cols.indexOf(c) ?? -1);
  // Cells past a header are data with no name: a column of their own, by their place in the row.
  const unnamed: string[] = [];
  const sides = was ? [now, was] : [now];
  const last = Math.max(...sides.map((s) => s.width));
  for (let p = Math.min(...sides.map((s) => s.cols.length)); p < last; p++) {
    if (!sides.some((s) => p >= s.cols.length && p < s.width)) continue;
    let name = `#${p + 1}`;
    while (cols.includes(name)) name += ' ';
    unnamed.push(name);
    cols.push(name);
    nowCol.push(p >= now.cols.length ? p : -1);
    wasCol.push(was && p >= was.cols.length ? p : -1);
  }
  const firstUnnamed = cols.length - unnamed.length;
  const oldAt = new Map<string, number>();
  for (let i = 0; i < (was?.count ?? 0); i++) oldAt.set(was?.keys[i] as string, i);
  const newAt = new Set(now.keys);

  // The rows that left, after the nearest row before them that stayed.
  const left = new Map<number, number[]>();
  if (was) {
    const nowIndex = new Map(now.keys.map((key, i) => [key, i]));
    let last = -1;
    for (let j = 0; j < was.count; j++) {
      const key = was.keys[j] as string;
      if (newAt.has(key)) last = nowIndex.get(key) as number;
      else {
        const list = left.get(last);
        if (list) list.push(j);
        else left.set(last, [j]);
      }
    }
  }
  const src: number[] = [];
  const old: number[] = [];
  const gone = (after: number) => {
    for (const j of left.get(after) ?? []) {
      src.push(-1);
      old.push(j);
    }
  };
  gone(-1);
  for (let i = 0; i < now.count; i++) {
    src.push(i);
    old.push(oldAt.get(now.keys[i] as string) ?? -1);
    gone(i);
  }

  // With the same columns in the same order, a row written the same is the same.
  const alike = was !== undefined && was.cols.join('\u0000') === now.cols.join('\u0000');
  const status = new Uint8Array(src.length);
  const differing: number[] = [];
  const counts = [0, 0, 0, 0];
  const keyAt = new Map<string, number>();
  for (let row = 0; row < src.length; row++) {
    const i = src[row] as number;
    const j = old[row] as number;
    let code = 0;
    if (i < 0) code = 2;
    else if (was && j < 0) code = 1;
    else if (was && !(alike && now.raw(i) === was.raw(j))) {
      const a = now.cells(i);
      const b = was.cells(j);
      // A cell of a column that came or went is the column's change, not the row's; one with no
      // column is the row's.
      const differs = cols.some(
        (_, c) =>
          (c >= firstUnnamed || ((nowCol[c] as number) >= 0 && (wasCol[c] as number) >= 0)) &&
          (a[nowCol[c] as number] ?? '') !== (b[wasCol[c] as number] ?? ''),
      );
      code = differs ? 3 : 0;
    }
    status[row] = code;
    counts[code] = (counts[code] ?? 0) + 1;
    if (code !== 0) differing.push(row);
    keyAt.set((i < 0 ? was?.keys[j] : now.keys[i]) as string, row);
  }

  const row = (at: number): TableRow => {
    const i = src[at] as number;
    const j = old[at] as number;
    const a = i < 0 ? undefined : now.cells(i);
    const b = j < 0 || !was ? undefined : was.cells(j);
    const cells = cols.map((col, c): Cell => {
      const has = (side: (number | undefined)[]) => c >= firstUnnamed || (side[c] as number) >= 0;
      const x = a && has(nowCol) ? (a[nowCol[c] as number] ?? '') : undefined;
      const y = b && has(wasCol) ? (b[wasCol[c] as number] ?? '') : undefined;
      return {
        col,
        ...(y !== undefined ? { before: y } : {}),
        ...(x !== undefined ? { after: x } : {}),
        changed: x !== undefined && y !== undefined && x !== y,
      };
    });
    return {
      key: (i < 0 ? was?.keys[j] : now.keys[i]) ?? '',
      status: STATUS[status[at] ?? 0] as RowStatus,
      cells,
    };
  };

  return {
    cols,
    keyCol,
    repeatedKeys: now.repeated || (was?.repeated ?? false),
    length: src.length,
    row,
    key: (at) =>
      ((src[at] as number) < 0 ? was?.keys[old[at] as number] : now.keys[src[at] as number]) ?? '',
    indexOf: (key) => keyAt.get(key),
    differing,
    added: counts[1] ?? 0,
    removed: counts[2] ?? 0,
    changed: counts[3] ?? 0,
    colsAdded,
    colsRemoved,
    unnamed,
  };
}

// ---- JSON ----
export type JsonStatus = 'same' | 'add' | 'remove' | 'change';
export type JsonChange = { path: string; status: JsonStatus; before?: string; after?: string };
export type JsonLine = {
  depth: number;
  path: string;
  key?: string;
  // The value if it is a leaf, or the bracket; `close` is the line that shuts it.
  text: string;
  before?: string;
  status: JsonStatus;
  close?: true;
  // A branch folded to one line: how many keys or items it holds.
  folded?: number;
  // A branch that opens and closes.
  branch?: true;
};

export type JsonDiff = {
  after: unknown;
  before: unknown;
  hasBefore: boolean;
  changes: JsonChange[];
  // The paths of the branches that hold a change.
  touched: Set<string>;
};

// A whole number too big for a double, kept as it was written.
const EXACT = Symbol('exact');
type Exact = { [EXACT]: string };
const isExact = (v: unknown): v is Exact => typeof v === 'object' && v !== null && EXACT in v;

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v) && !isExact(v);
const isBranch = (v: unknown): v is object => Array.isArray(v) || isObject(v);

// Deeper than this a branch is read as one value, so that no file can exhaust the stack.
const MAX_DEPTH = 200;

const leaf = (v: unknown): string => (isExact(v) ? v[EXACT] : (JSON.stringify(v) ?? ''));

function parse(text: string): unknown {
  const exact = (_: string, value: unknown, context?: { source?: string }) =>
    typeof value === 'number' &&
    context?.source !== undefined &&
    /^-?\d+$/.test(context.source) &&
    !Number.isSafeInteger(value)
      ? { [EXACT]: context.source }
      : value;
  return JSON.parse(text.replace(/^\uFEFF/, ''), exact);
}

const sizeOf = (v: unknown): number =>
  Array.isArray(v) ? v.length : isObject(v) ? Object.keys(v).length : 0;

const childPath = (path: string, key: string | number) =>
  typeof key === 'number'
    ? `${path}[${key}]`
    : /^[\p{L}_$][\p{L}\p{N}_$-]*$/u.test(key)
      ? `${path}.${key}`
      : `${path}[${JSON.stringify(key)}]`;

type Present = 'both' | 'new' | 'gone';
type Child = { key: string | number; a: unknown; b: unknown; present: Present };

// The members of a branch with their other side: arrays by place, objects by key, whatever order.
function children(a: unknown, b: unknown, present: Present): Child[] {
  const shown = present === 'gone' ? b : a;
  const side = (inA: boolean, inB: boolean): Present =>
    present !== 'both' ? present : !inB ? 'new' : !inA ? 'gone' : 'both';
  if (Array.isArray(shown)) {
    const x = Array.isArray(a) ? a : [];
    const y = Array.isArray(b) ? b : [];
    return Array.from({ length: Math.max(x.length, y.length) }, (_, i) => ({
      key: i,
      a: x[i],
      b: y[i],
      present: side(i < x.length, i < y.length),
    }));
  }
  const x = isObject(a) ? a : {};
  const y = isObject(b) ? b : {};
  const keys = [...Object.keys(x), ...Object.keys(y).filter((k) => !Object.hasOwn(x, k))];
  return keys.map((k) => ({
    key: k,
    a: x[k],
    b: y[k],
    present: side(Object.hasOwn(x, k), Object.hasOwn(y, k)),
  }));
}

// Two values read as branches of one kind, to be walked together.
const sameShape = (a: unknown, b: unknown) =>
  (Array.isArray(a) && Array.isArray(b)) || (isObject(a) && isObject(b));

// Which of the two rounds does not read as JSON, if one does not.
export function badJson(before: string | undefined, after: string): 'before' | 'after' | null {
  const reads = (text: string) => {
    try {
      parse(text);
      return true;
    } catch {
      return false;
    }
  };
  if (before !== undefined && !reads(before)) return 'before';
  return reads(after) ? null : 'after';
}

export function readJson(before: string | undefined, after: string): JsonDiff | null {
  let now: unknown;
  let was: unknown;
  try {
    now = parse(after);
    was = before === undefined ? undefined : parse(before);
  } catch {
    return null;
  }
  const hasBefore = before !== undefined;
  const changes: JsonChange[] = [];
  const touched = new Set<string>();
  const walk = (a: unknown, b: unknown, path: string, depth: number, present: Present): boolean => {
    const shown = present === 'gone' ? b : a;
    const deeper = depth < MAX_DEPTH && isBranch(shown) && (present !== 'both' || sameShape(a, b));
    if (deeper && sizeOf(shown) + (present === 'both' ? sizeOf(b) : 0) > 0) {
      let differs = present !== 'both';
      for (const c of children(a, b, present))
        if (walk(c.a, c.b, childPath(path, c.key), depth + 1, c.present)) differs = true;
      if (differs) touched.add(path);
      return differs;
    }
    const x = present === 'gone' ? undefined : leaf(a);
    const y = present === 'new' ? undefined : leaf(b);
    if (x === y) return false;
    changes.push({
      path,
      status: present === 'new' ? 'add' : present === 'gone' ? 'remove' : 'change',
      ...(y !== undefined ? { before: y } : {}),
      ...(x !== undefined ? { after: x } : {}),
    });
    return true;
  };
  if (hasBefore) walk(now, was, '$', 0, 'both');
  return { after: now, before: was, hasBefore, changes, touched };
}

// Every path of a document, branches and values.
export function* pathsOf(value: unknown, path = '$', depth = 0): Generator<string> {
  yield path;
  if (!isBranch(value) || depth >= MAX_DEPTH) return;
  for (const [key, child] of Object.entries(value))
    yield* pathsOf(child, childPath(path, Array.isArray(value) ? Number(key) : key), depth + 1);
}

const SEGMENT = /\.([^.[]+)|\[(\d+)\]|\[("(?:\\.|[^"\\])*")\]/g;

// The value a path names, written as JSON (a branch too), or undefined when there is none.
export function valueAt(root: unknown, path: string): string | undefined {
  let value = root;
  for (const [, name, index, quoted] of path.slice(1).matchAll(SEGMENT)) {
    const key = name ?? index ?? (JSON.parse(quoted as string) as string);
    if (!isBranch(value) || !Object.hasOwn(value, key)) return undefined;
    value = (value as Record<string, unknown>)[key];
  }
  if (value === undefined) return undefined;
  return isBranch(value)
    ? JSON.stringify(value, (_, v: unknown) => (isExact(v) ? v[EXACT] : v))
    : leaf(value);
}

// How many lines open by themselves before the rest stays folded, to be opened by the person.
const OPEN_BUDGET = 500;

// The document as one list of lines, each with what happened to it. A branch with changes is open and
// one nothing touched is one line; `toggled` holds the paths the person opened or closed.
export function jsonLines(diff: JsonDiff, toggled: ReadonlySet<string>): JsonLine[] {
  const lines: JsonLine[] = [];
  const walk = (
    a: unknown,
    b: unknown,
    path: string,
    key: string | undefined,
    depth: number,
    present: Present,
  ) => {
    const shown = present === 'gone' ? b : a;
    const status: JsonStatus = !diff.hasBefore
      ? 'same'
      : present === 'new'
        ? 'add'
        : present === 'gone'
          ? 'remove'
          : 'same';
    const head = { depth, path, ...(key !== undefined ? { key } : {}) };
    const branch =
      depth < MAX_DEPTH &&
      isBranch(shown) &&
      (present !== 'both' || !diff.hasBefore || sameShape(a, b)) &&
      sizeOf(shown) > 0;
    if (!branch) {
      const differs =
        diff.hasBefore && present === 'both' && !diff.touched.has(path) && leaf(a) !== leaf(b);
      lines.push({
        ...head,
        text: leaf(shown),
        ...(differs ? { before: leaf(b) } : {}),
        status: differs ? 'change' : status,
      });
      return;
    }
    const list = Array.isArray(shown);
    const byDefault =
      depth === 0 ||
      (diff.hasBefore && !diff.touched.has(path) ? false : lines.length < OPEN_BUDGET);
    if (byDefault === toggled.has(path)) {
      lines.push({
        ...head,
        text: list ? '[…]' : '{…}',
        status,
        folded: sizeOf(shown),
        branch: true,
      });
      return;
    }
    lines.push({ ...head, text: list ? '[' : '{', status, branch: true });
    for (const c of children(a, diff.hasBefore ? b : a, present))
      walk(
        c.a,
        c.b,
        childPath(path, c.key),
        list ? undefined : String(c.key),
        depth + 1,
        c.present,
      );
    lines.push({ depth, path, text: list ? ']' : '}', status, close: true });
  };
  walk(diff.after, diff.hasBefore ? diff.before : diff.after, '$', undefined, 0, 'both');
  return lines;
}

// The changes and the lines at once, for a file small enough to read whole.
export function diffJson(
  before: string | undefined,
  after: string,
): { lines: JsonLine[]; changes: JsonChange[] } | null {
  const diff = readJson(before, after);
  return diff ? { lines: jsonLines(diff, new Set()), changes: diff.changes } : null;
}
