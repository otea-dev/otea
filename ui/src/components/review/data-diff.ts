// A CSV or a JSON read for what it says and not for how it is written: rows found by their key and
// cells that changed, keys that came and went, whatever the order or the spacing. Never a line diff.

// ---- tables ----
export function parseCsv(text: string, sep = ','): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === sep) {
      row.push(cell);
      cell = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += c;
  }
  if (cell !== '' || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => r.length > 1 || (r[0] ?? '') !== '');
}

export type Cell = { col: string; before?: string; after?: string; changed: boolean };
export type TableRow = {
  key: string;
  status: 'same' | 'added' | 'removed' | 'changed';
  // The row's number in the file it is in (from 1, the header not counted).
  at: number;
  cells: Cell[];
};
export type TableDiff = {
  cols: string[];
  keyCol: string;
  rows: TableRow[];
  added: number;
  removed: number;
  changed: number;
  // Columns that came or went.
  colsAdded: string[];
  colsRemoved: string[];
};

// The column rows are found by: «id» (or «key», «sku»…) when the header has one, else the first.
function keyColumn(header: readonly string[]): string {
  return header.find((h) => /^(id|key|sku|codigo|código|slug)$/i.test(h.trim())) ?? header[0] ?? '';
}

export function diffTable(before: string | undefined, after: string, sep = ','): TableDiff {
  const a = parseCsv(after, sep);
  const header = a[0] ?? [];
  const b = before === undefined ? undefined : parseCsv(before, sep);
  const oldHeader = b?.[0] ?? header;
  const keyCol = keyColumn(header);
  const cols = [...header, ...oldHeader.filter((c) => !header.includes(c))];
  const index = (data: string[][], head: string[]) => {
    const k = head.indexOf(keyCol);
    const map = new Map<string, Record<string, string>>();
    data.slice(1).forEach((r, n) => {
      const rec: Record<string, string> = {};
      head.forEach((h, i) => {
        rec[h] = r[i] ?? '';
      });
      map.set(r[k] ?? `#${n + 1}`, rec);
    });
    return map;
  };
  const was = b ? index(b, oldHeader) : new Map<string, Record<string, string>>();
  const now = index(a, header);
  const rows: TableRow[] = [];
  let at = 0;
  for (const [key, rec] of now) {
    at++;
    const old = was.get(key);
    const cells = cols.map((col): Cell => {
      const after = rec[col];
      const prev = old?.[col];
      return {
        col,
        ...(prev !== undefined ? { before: prev } : {}),
        ...(after !== undefined ? { after } : {}),
        changed: old !== undefined && prev !== after,
      };
    });
    const status = !b ? 'same' : !old ? 'added' : cells.some((c) => c.changed) ? 'changed' : 'same';
    rows.push({ key, status: b && !old ? 'added' : status, at, cells });
  }
  for (const [key, rec] of was) {
    if (now.has(key)) continue;
    rows.push({
      key,
      status: 'removed',
      at: 0,
      cells: cols.map((col) => ({
        col,
        ...(rec[col] !== undefined ? { before: rec[col] } : {}),
        changed: false,
      })),
    });
  }
  return {
    cols,
    keyCol,
    rows,
    added: rows.filter((r) => r.status === 'added').length,
    removed: rows.filter((r) => r.status === 'removed').length,
    changed: rows.filter((r) => r.status === 'changed').length,
    colsAdded: b ? header.filter((c) => !oldHeader.includes(c)) : [],
    colsRemoved: b ? oldHeader.filter((c) => !header.includes(c)) : [],
  };
}

// ---- JSON ----
export type JsonStatus = 'same' | 'add' | 'remove' | 'change';
export type JsonLine = {
  depth: number;
  path: string;
  key?: string;
  // The value if it is a leaf, or the opening bracket; `close` is the line that shuts it.
  text: string;
  before?: string;
  status: JsonStatus;
  close?: true;
  // An unchanged branch folded to one line: how many keys or items it holds.
  folded?: number;
};

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const leaf = (v: unknown): string => JSON.stringify(v);

const equal = (x: unknown, y: unknown): boolean => JSON.stringify(x) === JSON.stringify(y);

const size = (v: unknown): number =>
  Array.isArray(v) ? v.length : isObject(v) ? Object.keys(v).length : 0;

// The JSON as one list of lines, each with what happened to it; a branch nothing touched is one
// line. `changes` are the paths that differ: `$.envios.gratis_desde: 50 → 40`.
export function diffJson(
  before: string | undefined,
  after: string,
): {
  lines: JsonLine[];
  changes: { path: string; status: JsonStatus; before?: string; after?: string }[];
} | null {
  let now: unknown;
  let was: unknown;
  try {
    now = JSON.parse(after);
    was = before === undefined ? undefined : JSON.parse(before);
  } catch {
    return null;
  }
  const lines: JsonLine[] = [];
  const changes: { path: string; status: JsonStatus; before?: string; after?: string }[] = [];
  const hasOld = before !== undefined;
  const walk = (
    a: unknown,
    b: unknown,
    path: string,
    key: string | undefined,
    depth: number,
    present: 'both' | 'new' | 'gone',
  ) => {
    const container = (v: unknown) => Array.isArray(v) || isObject(v);
    const status: JsonStatus = !hasOld
      ? 'same'
      : present === 'new'
        ? 'add'
        : present === 'gone'
          ? 'remove'
          : equal(a, b)
            ? 'same'
            : 'change';
    const shown = present === 'gone' ? b : a;
    if (!container(shown) || (present === 'both' && container(a) !== container(b))) {
      const text = present === 'gone' ? leaf(b) : leaf(a);
      lines.push({
        depth,
        path,
        ...(key !== undefined ? { key } : {}),
        text,
        ...(status === 'change' ? { before: leaf(b) } : {}),
        status,
      });
      if (status !== 'same')
        changes.push({
          path,
          status,
          ...(present !== 'new' ? { before: leaf(b) } : {}),
          ...(present !== 'gone' ? { after: leaf(a) } : {}),
        });
      return;
    }
    if (status === 'same' && hasOld) {
      lines.push({
        depth,
        path,
        ...(key !== undefined ? { key } : {}),
        text: Array.isArray(shown) ? '[…]' : '{…}',
        status,
        folded: size(shown),
      });
      return;
    }
    const open = Array.isArray(shown) ? '[' : '{';
    // A branch that holds changes is no change itself: only what was added or removed whole is marked.
    const shell: JsonStatus = status === 'change' ? 'same' : status;
    lines.push({ depth, path, ...(key !== undefined ? { key } : {}), text: open, status: shell });
    if (Array.isArray(shown)) {
      const old = Array.isArray(b) ? b : [];
      const cur = Array.isArray(a) ? a : [];
      const n = Math.max(cur.length, old.length);
      for (let i = 0; i < n; i++) {
        const p = `${path}[${i}]`;
        const pr =
          present === 'new'
            ? 'new'
            : present === 'gone'
              ? 'gone'
              : i >= cur.length
                ? 'gone'
                : i >= old.length
                  ? 'new'
                  : 'both';
        walk(cur[i], old[i], p, undefined, depth + 1, pr);
      }
    } else {
      const cur = isObject(a) ? a : {};
      const old = isObject(b) ? b : {};
      const keys = [...Object.keys(cur), ...Object.keys(old).filter((k) => !(k in cur))];
      for (const k of keys) {
        const pr =
          present === 'new'
            ? 'new'
            : present === 'gone'
              ? 'gone'
              : !(k in old)
                ? 'new'
                : !(k in cur)
                  ? 'gone'
                  : 'both';
        walk(cur[k], old[k], `${path}.${k}`, k, depth + 1, pr);
      }
    }
    lines.push({
      depth,
      path,
      text: Array.isArray(shown) ? ']' : '}',
      status: shell,
      close: true,
    });
  };
  walk(now, was, '$', undefined, 0, 'both');
  return { lines, changes };
}
