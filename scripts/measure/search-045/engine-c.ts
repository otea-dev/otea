// C: B's lists joined (never replaced) with the lists of a local embedding model: each message and
// each item embedded, long ones in pieces; a turn or item stands at its closest piece.
import { fileURLToPath } from 'node:url';
import { AT_MOST, type Corpus, type Engine, fuse, itemTexts, type Shown } from './data.ts';
import { type Embedder, loadEmbedder, pieces } from './embed.ts';
import { lexicalLists } from './engine-b.ts';

// What tuning on the dev questions may move, and only that.
export const C = {
  model: 'e5-small',
  // How deep each phrasing's dense list goes into the fusion, and its weight against B's.
  depth: 20,
  weight: 1,
};

export const MODELS_DIR =
  process.env.SEARCH_MODELS ??
  fileURLToPath(new URL('../../../../../../.local/backlog/search-045/models', import.meta.url));

export type Piece<T> = { ref: T; vector: Float32Array };

export type Vectors = { turns: Piece<number>[]; items: Piece<string>[] };

export async function indexVectors(embedder: Embedder, corpus: Corpus): Promise<Vectors> {
  const turns: Piece<number>[] = [];
  for (const { root, text } of corpus.messages)
    for (const piece of pieces(text))
      turns.push({ ref: root, vector: await embedder.passage(piece) });
  const items: Piece<string>[] = [];
  for (const item of corpus.items) {
    const { title, body } = itemTexts(item);
    // Each piece carries the item's title, so a piece of a note says what it is about.
    for (const piece of pieces([...new Set(body)].join('\n')))
      items.push({ ref: item.id, vector: await embedder.passage(`${title}\n${piece}`) });
  }
  return { turns, items };
}

export function nearest<T>(query: Float32Array, held: Piece<T>[], most: number): T[] {
  const best = new Map<T, number>();
  for (const { ref, vector } of held) {
    let score = 0;
    for (let i = 0; i < query.length; i++) score += (query[i] as number) * (vector[i] as number);
    if (score > (best.get(ref) ?? -Infinity)) best.set(ref, score);
  }
  return [...best]
    .sort((a, b) => b[1] - a[1])
    .slice(0, most)
    .map(([ref]) => ref);
}

export async function searchVectors(
  embedder: Embedder,
  vectors: Vectors,
  lexical: { turns: number[][]; items: string[][] },
  queries: string[],
): Promise<Shown> {
  const dense: { turns: number[][]; items: string[][] } = { turns: [], items: [] };
  for (const query of queries) {
    const vector = await embedder.query(query);
    dense.turns.push(nearest(vector, vectors.turns, C.depth));
    dense.items.push(nearest(vector, vectors.items, C.depth));
  }
  const joined = <T>(words: T[][], meaning: T[][]) =>
    fuse([...words, ...meaning], [...words.map(() => 1), ...meaning.map(() => C.weight)]).slice(
      0,
      AT_MOST,
    );
  return {
    turns: joined(lexical.turns, dense.turns),
    items: joined(lexical.items, dense.items),
  };
}

const embedders = new Map<string, Promise<Embedder>>();
const indexed = new WeakMap<Corpus, Map<string, Promise<Vectors>>>();

export const engineC: Engine = async (corpus, queries) => {
  const embedder = embedders.get(C.model) ?? loadEmbedder(MODELS_DIR, C.model);
  embedders.set(C.model, embedder);
  const byModel = indexed.get(corpus) ?? new Map<string, Promise<Vectors>>();
  indexed.set(corpus, byModel);
  const vectors = byModel.get(C.model) ?? indexVectors(await embedder, corpus);
  byModel.set(C.model, vectors);
  return searchVectors(await embedder, await vectors, lexicalLists(corpus, queries), queries);
};
