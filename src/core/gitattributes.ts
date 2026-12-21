// The part of .gitattributes a review needs: whether a path is `linguist-generated`, as the repository
// itself says it. Patterns are read as git reads them (a name with no slash matches at any depth, a
// pattern with one is anchored to the folder of its file, `**` crosses folders), a deeper file wins over
// a shallower one and a later line over an earlier one. Nothing here runs git.
//
// The file is the repository's, so anyone who can commit can write it: no pattern becomes a regular
// expression. A pattern is matched by hand, a segment at a time, with two pointers (linear in the path,
// polynomial only in a segment, which is capped), stacked `**` count as one, the rules, the length of a
// pattern and of a path are capped, and the whole of the lookups has a time budget after which it says
// it stopped (`exhausted`) and answers nothing more.

export type AttributesFile = {
  // The folder of the .gitattributes, relative to the repository's root with forward slashes ('' for the root).
  dir: string;
  text: string;
};

const NAME = 'linguist-generated';

export const MAX_RULES = 2000;
const MAX_PATTERN = 256;
const MAX_PATH = 1024;
const MAX_SEGMENTS = 64;
const MAX_SEGMENT = 255;
export const ATTRIBUTES_BUDGET_MS = 200;

// One piece of a segment: a character, any one, any run, or a set of characters.
type Piece =
  | { t: 'lit'; c: string }
  | { t: 'any' }
  | { t: 'star' }
  | { t: 'set'; negated: boolean; members: string };

// A segment of a pattern as pieces: `*`, `?`, `[a-z]` (`[!a]` negates) and `\x` as git has them.
function piecesOf(segment: string): Piece[] | undefined {
  const pieces: Piece[] = [];
  for (let at = 0; at < segment.length; at++) {
    const char = segment[at] as string;
    if (char === '*') {
      // `**` inside a segment is one `*`.
      if (pieces.at(-1)?.t !== 'star') pieces.push({ t: 'star' });
    } else if (char === '?') pieces.push({ t: 'any' });
    else if (char === '[') {
      const close = segment.indexOf(']', at + 2);
      if (close < 0) pieces.push({ t: 'lit', c: '[' });
      else {
        const inside = segment.slice(at + 1, close);
        const negated = inside[0] === '!' || inside[0] === '^';
        pieces.push({ t: 'set', negated, members: negated ? inside.slice(1) : inside });
        at = close;
      }
    } else if (char === '\\') {
      at += 1;
      if (at >= segment.length) return undefined;
      pieces.push({ t: 'lit', c: segment[at] as string });
    } else pieces.push({ t: 'lit', c: char });
  }
  return pieces;
}

function inSet(members: string, char: string): boolean {
  for (let at = 0; at < members.length; at++) {
    if (members[at + 1] === '-' && at + 2 < members.length) {
      if (char >= (members[at] as string) && char <= (members[at + 2] as string)) return true;
      at += 2;
    } else if (members[at] === char) return true;
  }
  return false;
}

// Whether the pieces match the whole text: the usual two-pointer match with the last `*` to go back to.
function segmentMatches(pieces: readonly Piece[], text: string): boolean {
  let p = 0;
  let s = 0;
  let starP = -1;
  let starS = 0;
  while (s < text.length) {
    const piece = pieces[p];
    const char = text[s] as string;
    if (piece?.t === 'star') {
      starP = p;
      starS = s;
      p += 1;
    } else if (
      piece &&
      (piece.t === 'any' ||
        (piece.t === 'lit' && piece.c === char) ||
        (piece.t === 'set' && inSet(piece.members, char) !== piece.negated))
    ) {
      p += 1;
      s += 1;
    } else if (starP >= 0) {
      starS += 1;
      s = starS;
      p = starP + 1;
    } else return false;
  }
  while (pieces[p]?.t === 'star') p += 1;
  return p === pieces.length;
}

// A segment of a pattern: `**` crossing folders, or pieces.
type Segment = 'globstar' | Piece[];

type Rule = { dir: string; segments: Segment[]; anchored: boolean; value: boolean | undefined };

// The segments a pattern is. A trailing `/**` is every file inside: it is `/**/*`. Stacked `**` are one.
function segmentsOf(pattern: string): Segment[] | undefined {
  const parts = pattern.split('/');
  if (parts.length > MAX_SEGMENTS || parts.some((part) => part.length > MAX_SEGMENT))
    return undefined;
  const segments: Segment[] = [];
  for (const part of parts) {
    if (part === '**') {
      if (segments.at(-1) !== 'globstar') segments.push('globstar');
      continue;
    }
    const pieces = piecesOf(part);
    if (!pieces) return undefined;
    segments.push(pieces);
  }
  if (segments.at(-1) === 'globstar' && segments.length > 1) segments.push([{ t: 'star' }]);
  return segments;
}

// Whether the segments match the whole path, `**` standing for any number of folders (none too).
function pathMatches(segments: readonly Segment[], path: readonly string[]): boolean {
  let p = 0;
  let s = 0;
  let starP = -1;
  let starS = 0;
  while (s < path.length) {
    const segment = segments[p];
    if (segment === 'globstar') {
      starP = p;
      starS = s;
      p += 1;
    } else if (segment && segmentMatches(segment, path[s] as string)) {
      p += 1;
      s += 1;
    } else if (starP >= 0) {
      starS += 1;
      s = starS;
      p = starP + 1;
    } else return false;
  }
  while (segments[p] === 'globstar') p += 1;
  return p === segments.length;
}

// The words of a line, a pattern in quotes kept whole.
function wordsOf(line: string): string[] {
  const quoted = /^"((?:[^"\\]|\\.)*)"\s*(.*)$/.exec(line);
  if (quoted) {
    const pattern = (quoted[1] ?? '').replace(/\\(.)/g, '$1');
    return [pattern, ...(quoted[2] ?? '').split(/\s+/).filter(Boolean)];
  }
  return line.split(/\s+/).filter(Boolean);
}

function rulesOf({ dir, text }: AttributesFile, room: number): Rule[] {
  const rules: Rule[] = [];
  for (const raw of text.split(/\r?\n/)) {
    if (rules.length >= room) break;
    // A line of a thousand characters is no pattern of a person's.
    if (raw.length > 4 * MAX_PATTERN) continue;
    const line = raw.trim();
    if (line === '' || line.startsWith('#') || line.startsWith('[attr]')) continue;
    const [pattern, ...attributes] = wordsOf(line);
    // A pattern ending in a slash, or a negated one, never matches in .gitattributes.
    if (
      !pattern ||
      pattern.length > MAX_PATTERN ||
      pattern.endsWith('/') ||
      pattern.startsWith('!')
    )
      continue;
    let value: boolean | undefined;
    let said = false;
    for (const attribute of attributes) {
      if (attribute === NAME || attribute === `${NAME}=true`) {
        value = true;
        said = true;
      } else if (attribute === `-${NAME}` || attribute === `${NAME}=false`) {
        value = false;
        said = true;
      } else if (attribute === `!${NAME}`) {
        value = undefined;
        said = true;
      }
    }
    if (!said) continue;
    const anchored = pattern.includes('/');
    const segments = segmentsOf(anchored ? pattern.replace(/^\//, '') : pattern);
    if (segments) rules.push({ dir, segments, anchored, value });
  }
  return rules;
}

export type Attributes = {
  // true: set; false: unset; undefined: the repository does not say (or the time was up).
  generated: (path: string) => boolean | undefined;
  // Whether the time ran out: what was answered after is nothing, and a count made with it is of part.
  exhausted: () => boolean;
};

export function attributesOf(
  files: readonly AttributesFile[],
  { budgetMs = ATTRIBUTES_BUDGET_MS }: { budgetMs?: number } = {},
): Attributes {
  // Shallow files first, so a deeper one is read later and wins.
  const ordered = [...files].sort((a, b) => a.dir.split('/').length - b.dir.split('/').length);
  const rules: Rule[] = [];
  for (const file of ordered) rules.push(...rulesOf(file, MAX_RULES - rules.length));
  let until: number | undefined;
  let stopped = false;
  let asked = 0;
  return {
    generated(path) {
      if (stopped) return undefined;
      until ??= Date.now() + budgetMs;
      asked += 1;
      if (asked % 16 === 1 && Date.now() >= until) {
        stopped = true;
        return undefined;
      }
      if (path.length > MAX_PATH) return undefined;
      const whole = path.split('/');
      let result: boolean | undefined;
      for (const rule of rules) {
        if (rule.dir !== '' && !path.startsWith(`${rule.dir}/`)) continue;
        const inside = rule.dir === '' ? whole : path.slice(rule.dir.length + 1).split('/');
        if (inside.length > MAX_SEGMENTS) continue;
        const subject = rule.anchored ? inside : [inside.at(-1) as string];
        if (pathMatches(rule.segments, subject)) result = rule.value;
      }
      return result;
    },
    exhausted: () => stopped,
  };
}

// The folders whose .gitattributes can say something of these paths: the root and every folder above
// a path, each once.
export function foldersOf(paths: readonly string[]): string[] {
  const folders = new Set<string>(['']);
  for (const path of paths) {
    const parts = path.split('/').slice(0, -1);
    for (let n = 1; n <= parts.length; n++) folders.add(parts.slice(0, n).join('/'));
  }
  return [...folders];
}
