// A PDF against the one of the round before, pure: the text of a page as paragraphs, and which page
// answers which. Pages whose content is the same are matched first (the longest common run), so a
// page inserted in the middle is one new page, not forty changed ones.

export type TextItem = {
  str: string;
  hasEOL: boolean;
  height: number;
  transform: readonly number[];
};

// The most of a page's text kept for its redline.
export const PAGE_TEXT_LIMIT = 12_000;

export function pageText(items: readonly TextItem[]): string {
  const lines: { text: string; y: number; height: number }[] = [];
  let open: { text: string; y: number; height: number } | null = null;
  for (const item of items) {
    open ??= { text: '', y: item.transform[5] ?? 0, height: item.height };
    open.text += item.str;
    open.height = Math.max(open.height, item.height);
    if (item.hasEOL) {
      lines.push(open);
      open = null;
    }
  }
  if (open) lines.push(open);
  let out = '';
  let last: { y: number; height: number } | null = null;
  for (const line of lines) {
    const text = line.text.replace(/\s+/g, ' ').trim();
    if (!text) continue;
    // A gap wider than a line and a half starts a paragraph.
    const apart = last !== null && Math.abs(last.y - line.y) > Math.max(last.height, 1) * 1.6;
    out += out === '' ? text : `${apart ? '\n\n' : ' '}${text}`;
    last = line;
    if (out.length > PAGE_TEXT_LIMIT) return out.slice(0, PAGE_TEXT_LIMIT);
  }
  return out;
}

// `uncompared`: past what was compared, or next to it, where nothing can be said of it.
// `minimal`: the same words, and a drawing that differs in very few pixels.
export type PageChange = 'same' | 'changed' | 'minimal' | 'new' | 'uncompared';
export type PagePair = { after: number; before: number | null; change: PageChange };
// What a page is: its signature (equal signatures are equal pages) and its words.
export type Page = { sign: string; text: string };

const wordsOf = (text: string): Map<string, number> => {
  const out = new Map<string, number>();
  for (const word of text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []) {
    out.set(word, (out.get(word) ?? 0) + 1);
  }
  return out;
};

// How alike the words of two pages are, 0 to 1; two pages with no words are alike enough to be paired.
function likeness(a: Map<string, number>, b: Map<string, number>): number {
  let total = 0;
  let shared = 0;
  for (const count of a.values()) total += count;
  for (const [word, count] of b) {
    total += count;
    shared += Math.min(count, a.get(word) ?? 0);
  }
  return total === 0 ? 0.5 : (2 * shared) / total;
}

// Between two equal pages, what is left of each side, paired in order so that the pages that share
// the most words answer each other: a page put in beside a rewritten one is the new one.
function pairAlike(
  olds: readonly number[],
  news: readonly number[],
  alike: (old: number, at: number) => number,
): Map<number, number> {
  const n = olds.length;
  const m = news.length;
  const width = m + 1;
  // A pair counts a little even with nothing shared, so what stands in one place answers.
  const score = olds.map((old) => news.map((at) => 0.001 + alike(old, at)));
  const best = new Float64Array((n + 1) * width);
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      best[i * width + j] = Math.max(
        (score[i]?.[j] ?? 0) + (best[(i + 1) * width + j + 1] ?? 0),
        best[(i + 1) * width + j] ?? 0,
        best[i * width + j + 1] ?? 0,
      );
    }
  }
  const pairs = new Map<number, number>();
  for (let i = 0, j = 0; i < n && j < m; ) {
    if (best[i * width + j] === (score[i]?.[j] ?? 0) + (best[(i + 1) * width + j + 1] ?? 0)) {
      pairs.set(news[j++] as number, olds[i++] as number);
    } else if (best[i * width + j] === best[(i + 1) * width + j]) i++;
    else j++;
  }
  return pairs;
}

// Past the last equal page of documents compared only in part, a pair needs this much in common.
const SURE = 0.5;

// `before` and `after` are one page each; `cut` says that only the first part of the documents was
// read, so what answers the pages near the cut may be beyond it: nothing is claimed removed there,
// and a page with no sure answer is not compared.
export function pairPages(
  before: readonly Page[],
  after: readonly Page[],
  cut: { before: boolean; after: boolean } = { before: false, after: false },
): { pages: PagePair[]; removed: number[] } {
  const n = before.length;
  const m = after.length;
  const width = m + 1;
  const equal = (i: number, j: number) => before[i]?.sign === after[j]?.sign;
  const table = new Uint16Array((n + 1) * width);
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      table[i * width + j] = equal(i, j)
        ? (table[(i + 1) * width + j + 1] ?? 0) + 1
        : Math.max(table[(i + 1) * width + j] ?? 0, table[i * width + j + 1] ?? 0);
    }
  }
  const words = {
    before: before.map((p) => wordsOf(p.text)),
    after: after.map((p) => wordsOf(p.text)),
  };
  const alike = (i: number, j: number) =>
    likeness(words.before[i] ?? new Map(), words.after[j] ?? new Map());
  const pages: PagePair[] = [];
  const removed: number[] = [];
  let olds: number[] = [];
  let news: number[] = [];
  const flush = (last: boolean) => {
    const atCut = last && (cut.before || cut.after);
    const pairs = pairAlike(olds, news, alike);
    for (const at of news) {
      let old = pairs.get(at);
      if (old !== undefined && atCut && alike(old, at) < SURE) old = undefined;
      pages.push({
        after: at,
        before: old ?? null,
        change: old !== undefined ? 'changed' : atCut && cut.before ? 'uncompared' : 'new',
      });
    }
    const taken = new Set(pairs.values());
    if (!atCut) removed.push(...olds.filter((old) => !taken.has(old)));
    olds = [];
    news = [];
  };
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && equal(i, j)) {
      flush(false);
      pages.push({ after: j, before: i, change: 'same' });
      i++;
      j++;
    } else if (
      j >= m ||
      (i < n && (table[(i + 1) * width + j] ?? 0) >= (table[i * width + j + 1] ?? 0))
    ) {
      olds.push(i++);
    } else news.push(j++);
  }
  flush(true);
  return { pages, removed };
}

// The changed and new pages first, then the ones not compared, then the rest, each in the document's
// order.
export const listOrder = (pages: readonly PagePair[]): PagePair[] => [
  ...pages.filter((p) => p.change !== 'same' && p.change !== 'uncompared'),
  ...pages.filter((p) => p.change === 'uncompared'),
  ...pages.filter((p) => p.change === 'same'),
];
