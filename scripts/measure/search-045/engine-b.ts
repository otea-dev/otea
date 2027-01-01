// B: a BM25 index (FTS5 of node:sqlite) over turns and items. Accents are folded, plurals of both
// languages are cut the same way in the index and in the query, and a code such as W-0931 or
// F26-0187 is also one word. Each phrasing is ranked on its own and the lists are fused.
import { DatabaseSync } from 'node:sqlite';
import { AT_MOST, type Corpus, type Engine, fuse, itemTexts, type Shown } from './data.ts';

// What tuning on the dev questions may move, and only that.
export const B = {
  // How deep each phrasing's list goes into the fusion.
  depth: 20,
  // bm25 weight of the title column against the body.
  titleWeight: 2,
  // A query word of this many letters also matches the words it starts.
  prefixFrom: 5,
  // Also rank each message on its own (a turn stands at its best message) beside the whole turn.
  messages: true,
};

const STOP = new Set(
  (
    'a al algo como con cual cuando de del donde el ella en era es esa ese eso esta este esto fue ' +
    'ha hay la las le les lo los me mi mas no nos o para pero por que quien se si sin sobre son su ' +
    'sus te tu un una uno unos unas y ya yo ' +
    'about an and any are as at be been but by can did do does for from had has have how i if in ' +
    'into is it its me my of on or our so that the their them then there these they this to us ' +
    'was we were what when where which who why will with would you your'
  ).split(' '),
);

const folded = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

// One stem for a singular and its plural, in either language: the final s, then the final e, then
// z as c and y as i (luz/luces, company/companies, plate/plates, clase/clases).
export function stem(word: string): string {
  if (word.length <= 2 || /\p{N}/u.test(word)) return word;
  let out = word;
  if (out.length > 3 && out.endsWith('s') && !out.endsWith('ss')) out = out.slice(0, -1);
  if (out.length > 3 && out.endsWith('e')) out = out.slice(0, -1);
  if (out.length > 2 && out.endsWith('z')) out = `${out.slice(0, -1)}c`;
  if (out.length > 3 && out.endsWith('y')) out = `${out.slice(0, -1)}i`;
  return out;
}

const CODE = /[\p{L}\p{N}]+(?:[-_/.][\p{L}\p{N}]+)+/gu;

// The words a text is indexed by: its words' stems, and each code also whole.
export function indexWords(text: string): string[] {
  const low = folded(text);
  const words = low
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word !== '')
    .map(stem);
  for (const [code] of low.matchAll(CODE))
    if (/\p{N}/u.test(code) && /\p{L}/u.test(code)) words.push(code.replace(/[-_/.]/g, ''));
  return words;
}

// The FTS5 query of a phrasing: any of its telling words. A code is asked whole and as a phrase of
// its parts, never as its loose parts.
export function matchOf(query: string): string | undefined {
  const terms: string[] = [];
  let rest = folded(query);
  for (const [code] of rest.matchAll(CODE)) {
    if (!/\p{N}/u.test(code) || !/\p{L}/u.test(code)) continue;
    const parts = code.split(/[-_/.]/);
    terms.push(`"${parts.join('')}"`, `"${parts.map(stem).join(' ')}"`);
    rest = rest.replace(code, ' ');
  }
  const all = rest.split(/[^\p{L}\p{N}]+/u).filter((word) => word !== '');
  const telling = all.filter((word) => !STOP.has(word));
  for (const word of telling.length > 0 || terms.length > 0 ? telling : all) {
    const cut = stem(word);
    terms.push(word.length >= B.prefixFrom ? `"${cut}"*` : `"${cut}"`);
  }
  return terms.length > 0 ? [...new Set(terms)].join(' OR ') : undefined;
}

type Doc = { ref: string; title: string; body: string; at: string };

function table(db: DatabaseSync, name: string, docs: Doc[]) {
  db.exec(
    `CREATE VIRTUAL TABLE ${name} USING fts5(ref UNINDEXED, at UNINDEXED, title, body, tokenize = 'unicode61')`,
  );
  const insert = db.prepare(`INSERT INTO ${name} (ref, at, title, body) VALUES (?, ?, ?, ?)`);
  db.exec('BEGIN');
  for (const doc of docs)
    insert.run(doc.ref, doc.at, indexWords(doc.title).join(' '), indexWords(doc.body).join(' '));
  db.exec('COMMIT');
}

export function buildIndex(corpus: Corpus, path = ':memory:'): DatabaseSync {
  const db = new DatabaseSync(path);
  const turns = new Map<number, Corpus['messages']>();
  for (const message of [...corpus.messages].sort((a, b) => a.id - b.id))
    turns.set(message.root, [...(turns.get(message.root) ?? []), message]);
  // A turn's title is its first message.
  table(
    db,
    'turns',
    [...turns].map(([root, [first, ...rest]]) => ({
      ref: String(root),
      at: first?.at ?? '',
      title: first?.text ?? '',
      body: rest.map(({ text }) => text).join('\n'),
    })),
  );
  table(
    db,
    'said',
    corpus.messages.map(({ root, at, text }) => ({
      ref: String(root),
      at,
      title: '',
      body: text,
    })),
  );
  table(
    db,
    'items',
    corpus.items.map((item) => {
      const { title, body } = itemTexts(item);
      return { ref: item.id, at: item.at, title, body: body.join('\n') };
    }),
  );
  return db;
}

const made = new WeakMap<Corpus, DatabaseSync>();

function index(corpus: Corpus): DatabaseSync {
  const kept = made.get(corpus) ?? buildIndex(corpus);
  made.set(corpus, kept);
  return kept;
}

// The refs of a table that match, best first, each once.
function ranked(db: DatabaseSync, name: string, match: string): string[] {
  const rows = db
    .prepare(
      `SELECT ref FROM ${name} WHERE ${name} MATCH ? ORDER BY bm25(${name}, 0, 0, ?, 1), at DESC LIMIT 200`,
    )
    .all(match, B.titleWeight) as { ref: string }[];
  return [...new Set(rows.map(({ ref }) => ref))];
}

// The lists B gives for each phrasing, before fusion: C joins its own to them.
export function lexicalLists(
  corpus: Corpus,
  queries: string[],
): { turns: number[][]; items: string[][] } {
  return lexicalListsIn(index(corpus), queries);
}

export function lexicalListsIn(
  db: DatabaseSync,
  queries: string[],
): { turns: number[][]; items: string[][] } {
  const turns: number[][] = [];
  const items: string[][] = [];
  for (const query of queries) {
    const match = matchOf(query);
    if (match === undefined) continue;
    const whole = ranked(db, 'turns', match);
    const list = B.messages ? fuse([whole, ranked(db, 'said', match)]) : whole;
    turns.push(list.slice(0, B.depth).map(Number));
    items.push(ranked(db, 'items', match).slice(0, B.depth));
  }
  return { turns, items };
}

export const engineB: Engine = async (corpus, queries): Promise<Shown> => {
  const lists = lexicalLists(corpus, queries);
  return {
    turns: fuse(lists.turns).slice(0, AT_MOST),
    items: fuse(lists.items).slice(0, AT_MOST),
  };
};
