// The shape of a table or a JSON file, read without keeping it: how many rows and columns, what the
// document is at its top and how deep it goes. The text is walked once in slices, giving the event loop
// back between them, never parsed into objects, and never past TEXT_LIMIT characters: a file longer than
// that is read up to it and said `partial` (app/facts.ts).

export type TableFacts = {
  // Every record, the first row included (a file does not say whether its first row is a header).
  records: number;
  columns: number;
  delimiter: string;
  firstRow: string[];
  // Records that do not have as many fields as the first.
  ragged: number;
  // Only the first TEXT_LIMIT characters were read: the counts are of those.
  partial?: true;
};

// The most characters of a text that are walked, and how many are walked before the event loop is given back.
export const TEXT_LIMIT = 16 * 1024 * 1024;
const SLICE = 64 * 1024;

export const yieldLoop = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

const DELIMITERS = [',', ';', '\t', '|'];
const FIRST_ROW_NAMES = 60;
const NAME_LENGTH = 80;
// The first line is read up to here to find the delimiter.
const PROBE = 64 * 1024;

// The delimiter the first line uses most outside quotes.
function delimiterOf(text: string): string {
  const head = text.slice(0, PROBE);
  const end = head.search(/\r?\n/);
  const line = end < 0 ? head : head.slice(0, end);
  let best = ',';
  let most = 0;
  for (const candidate of DELIMITERS) {
    let quoted = false;
    let count = 0;
    for (let at = 0; at < line.length; at++) {
      const char = line[at];
      if (char === '"') quoted = !quoted;
      else if (char === candidate && !quoted) count += 1;
    }
    if (count > most) {
      most = count;
      best = candidate;
    }
  }
  return best;
}

// Records and fields of a CSV: quotes hold delimiters and line breaks, a doubled quote is one. A field is
// never built beyond the name it is kept as (the first row's), so no row can make this grow.
export async function tableFacts(text: string): Promise<TableFacts | undefined> {
  const start = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  const partial = text.length - start > TEXT_LIMIT;
  const body = text.slice(start, start + TEXT_LIMIT);
  if (body.trim() === '') return undefined;
  const delimiter = delimiterOf(body);
  let records = 0;
  let columns = 0;
  let ragged = 0;
  let fields = 0;
  let quoted = false;
  let open = false;
  let name = '';
  let size = 0;
  const firstRow: string[] = [];
  const endField = () => {
    if (records === 0 && firstRow.length < FIRST_ROW_NAMES) firstRow.push(name);
    name = '';
    size = 0;
    fields += 1;
  };
  const endRecord = () => {
    endField();
    if (records === 0) columns = fields;
    else if (fields !== columns) ragged += 1;
    records += 1;
    fields = 0;
    open = false;
  };
  const keep = (char: string) => {
    size += 1;
    if (records === 0 && name.length < NAME_LENGTH) name += char;
  };
  for (let at = 0; at < body.length; ) {
    const stop = Math.min(at + SLICE, body.length);
    for (; at < stop; at++) {
      const char = body[at] as string;
      if (quoted) {
        if (char === '"') {
          if (body[at + 1] === '"') {
            keep('"');
            at += 1;
          } else quoted = false;
        } else keep(char);
        continue;
      }
      if (char === '"') {
        quoted = true;
        open = true;
      } else if (char === delimiter) {
        open = true;
        endField();
      } else if (char === '\n' || char === '\r') {
        if (char === '\r' && body[at + 1] === '\n') at += 1;
        if (open || size > 0) endRecord();
      } else {
        open = true;
        keep(char);
      }
    }
    await yieldLoop();
  }
  if (open || size > 0) endRecord();
  if (records === 0) return undefined;
  return { records, columns, delimiter, firstRow, ragged, ...(partial ? { partial: true } : {}) };
}

export type JsonFacts = {
  // What the document is at its top.
  type: 'object' | 'array' | 'string' | 'number' | 'boolean' | 'null';
  // The elements of a top array, the keys of a top object.
  length?: number;
  depth: number;
  // Whether the text parses: said only for a text small enough to parse here.
  valid?: boolean;
  // Only the first TEXT_LIMIT characters were read.
  partial?: true;
};

// Larger than this is walked but never parsed to say whether it is valid.
const PARSE_LIMIT = 2 * 1024 * 1024;

const TOP: Record<string, JsonFacts['type']> = { '{': 'object', '[': 'array', '"': 'string' };

const blank = (code: number) => code === 0x20 || code === 0x0a || code === 0x0d || code === 0x09;

// The top, the length and the depth of a JSON text. A text that cannot be read as one says nothing.
export async function jsonFacts(text: string): Promise<JsonFacts | undefined> {
  const from = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  const partial = text.length - from > TEXT_LIMIT;
  const body = text.slice(from, from + TEXT_LIMIT);
  let start = 0;
  while (start < body.length && blank(body.charCodeAt(start))) start += 1;
  const first = body[start];
  if (first === undefined) return undefined;
  const type: JsonFacts['type'] | undefined =
    TOP[first] ??
    (first === 't' || first === 'f'
      ? 'boolean'
      : first === 'n'
        ? 'null'
        : first === '-' || (first >= '0' && first <= '9')
          ? 'number'
          : undefined);
  if (!type) return undefined;
  let depth = 0;
  let deepest = 0;
  let commas = 0;
  let filled = false;
  let inString = false;
  for (let at = start; at < body.length; ) {
    const stop = Math.min(at + SLICE, body.length);
    for (; at < stop; at++) {
      const code = body.charCodeAt(at);
      if (inString) {
        if (code === 0x5c) at += 1;
        else if (code === 0x22) inString = false;
        continue;
      }
      if (code === 0x22) {
        inString = true;
        if (depth === 1) filled = true;
      } else if (code === 0x7b || code === 0x5b) {
        depth += 1;
        deepest = Math.max(deepest, depth);
        if (depth === 2) filled = true;
      } else if (code === 0x7d || code === 0x5d) depth -= 1;
      else if (code === 0x2c && depth === 1) commas += 1;
      else if (depth === 1 && !blank(code) && code !== 0x3a) filled = true;
    }
    await yieldLoop();
  }
  const result: JsonFacts = { type, depth: deepest };
  if (type === 'object' || type === 'array') result.length = filled ? commas + 1 : 0;
  if (partial) result.partial = true;
  else if (body.length <= PARSE_LIMIT) {
    try {
      JSON.parse(body);
      result.valid = true;
    } catch {
      result.valid = false;
    }
  }
  return result;
}
