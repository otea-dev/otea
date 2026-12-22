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

export type PageChange = 'same' | 'changed' | 'new';
export type PagePair = { after: number; before: number | null; change: PageChange };

// `before` and `after` are one signature per page: equal signatures are equal pages.
export function pairPages(
  before: readonly string[],
  after: readonly string[],
): { pages: PagePair[]; removed: number[] } {
  const n = before.length;
  const m = after.length;
  const width = m + 1;
  const table = new Uint16Array((n + 1) * width);
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      table[i * width + j] =
        before[i] === after[j]
          ? (table[(i + 1) * width + j + 1] ?? 0) + 1
          : Math.max(table[(i + 1) * width + j] ?? 0, table[i * width + j + 1] ?? 0);
    }
  }
  const pages: PagePair[] = [];
  const removed: number[] = [];
  // Between two matched pages, what is left of each side is paired in order.
  let olds: number[] = [];
  let news: number[] = [];
  const flush = () => {
    news.forEach((at, k) => {
      const old = olds[k];
      pages.push({
        after: at,
        before: old ?? null,
        change: old === undefined ? 'new' : 'changed',
      });
    });
    removed.push(...olds.slice(news.length));
    olds = [];
    news = [];
  };
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && before[i] === after[j]) {
      flush();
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
  flush();
  return { pages, removed };
}

// The changed and new pages first, each group in the document's order.
export const listOrder = (pages: readonly PagePair[]): PagePair[] => [
  ...pages.filter((p) => p.change !== 'same'),
  ...pages.filter((p) => p.change === 'same'),
];
