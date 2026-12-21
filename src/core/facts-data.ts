// The shape of a table or a JSON file, read without keeping it: how many rows and columns, what the
// document is at its top and how deep it goes. Of any size: the text is walked once, never parsed
// into objects (the facts of a file attached, app/facts.ts).

export type TableFacts = {
  // Every record, the first row included (a file does not say whether its first row is a header).
  records: number;
  columns: number;
  delimiter: string;
  firstRow: string[];
  // Records that do not have as many fields as the first.
  ragged: number;
};

const DELIMITERS = [',', ';', '\t', '|'];
const FIRST_ROW_NAMES = 60;
const NAME_LENGTH = 80;

// The delimiter the first line uses most outside quotes.
function delimiterOf(text: string): string {
  const end = text.search(/\r?\n/);
  const line = end < 0 ? text : text.slice(0, end);
  let best = ',';
  let most = 0;
  for (const candidate of DELIMITERS) {
    let quoted = false;
    let count = 0;
    for (const char of line) {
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

// Records and fields of a CSV: quotes hold delimiters and line breaks, a doubled quote is one.
export function tableFacts(text: string): TableFacts | undefined {
  const body = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  if (body.trim() === '') return undefined;
  const delimiter = delimiterOf(body);
  let records = 0;
  let columns = 0;
  let ragged = 0;
  let fields = 0;
  let quoted = false;
  let open = false;
  let field = '';
  const firstRow: string[] = [];
  const endField = () => {
    if (records === 0 && firstRow.length < FIRST_ROW_NAMES)
      firstRow.push(field.slice(0, NAME_LENGTH));
    field = '';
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
  for (let at = 0; at < body.length; at++) {
    const char = body[at] as string;
    if (quoted) {
      if (char === '"') {
        if (body[at + 1] === '"') {
          field += '"';
          at += 1;
        } else quoted = false;
      } else field += char;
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
      if (open || field !== '') endRecord();
    } else {
      open = true;
      field += char;
    }
  }
  if (open || field !== '') endRecord();
  if (records === 0) return undefined;
  return { records, columns, delimiter, firstRow, ragged };
}

export type JsonFacts = {
  // What the document is at its top.
  type: 'object' | 'array' | 'string' | 'number' | 'boolean' | 'null';
  // The elements of a top array, the keys of a top object.
  length?: number;
  depth: number;
  // Whether the text parses: said only for a text small enough to parse here.
  valid?: boolean;
};

// Larger than this is walked but never parsed to say whether it is valid.
const PARSE_LIMIT = 8 * 1024 * 1024;

const TOP: Record<string, JsonFacts['type']> = { '{': 'object', '[': 'array', '"': 'string' };

// The top, the length and the depth of a JSON text. A text that cannot be read as one says nothing.
export function jsonFacts(text: string): JsonFacts | undefined {
  const body = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  let start = 0;
  while (start < body.length && /\s/.test(body[start] as string)) start += 1;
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
  for (let at = start; at < body.length; at++) {
    const char = body[at] as string;
    if (inString) {
      if (char === '\\') at += 1;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') {
      inString = true;
      if (depth === 1) filled = true;
    } else if (char === '{' || char === '[') {
      depth += 1;
      deepest = Math.max(deepest, depth);
      if (depth === 2) filled = true;
    } else if (char === '}' || char === ']') depth -= 1;
    else if (char === ',' && depth === 1) commas += 1;
    else if (depth === 1 && !/\s|:/.test(char)) filled = true;
  }
  const result: JsonFacts = { type, depth: deepest };
  if (type === 'object' || type === 'array') result.length = filled ? commas + 1 : 0;
  if (body.length <= PARSE_LIMIT) {
    try {
      JSON.parse(body);
      result.valid = true;
    } catch {
      result.valid = false;
    }
  }
  return result;
}
