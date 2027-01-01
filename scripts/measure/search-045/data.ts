// The shapes the search bench reads, the loaders and the fusion every engine with several phrasings
// shares. See .local/backlog/search-045/PLAN.md for the rules of the test.
import { readFileSync } from 'node:fs';

export type Message = { id: number; root: number; author: string; at: string; text: string };

export type Item = {
  id: string;
  title: string;
  fields: Record<string, unknown>;
  notes: (string | { text?: string })[];
  state: string;
  at: string;
};

export type Corpus = { messages: Message[]; items: Item[] };

export type Ref = number | string;

export type Question = {
  id: string;
  kind: string;
  lang: string;
  question: string;
  // Ids of messages or items that answer. Empty for what was never said.
  answers: Ref[];
  // Every part that must be shown (an entry that is a list is met by any of it); `true` means all of
  // `answers`.
  needs?: unknown;
  superseded?: unknown;
};

export type Phrasings = { id: string; one: string; several: string[] };

// What an engine shows: the turns (by root) and the items, at most five of each.
export type Shown = { turns: number[]; items: string[] };

export type Engine = (corpus: Corpus, queries: string[]) => Promise<Shown>;

export const AT_MOST = 5;

// The k of reciprocal rank fusion (Cormack et al.), not tuned.
export const RRF_K = 60;

// Reciprocal rank fusion of ranked lists, ties to the better best rank and then the earlier list.
export function fuse<T>(lists: readonly (readonly T[])[], weights?: readonly number[]): T[] {
  const seen = new Map<T, { score: number; best: number; first: number }>();
  lists.forEach((list, which) => {
    const weight = weights?.[which] ?? 1;
    list.forEach((id, rank) => {
      const kept = seen.get(id) ?? { score: 0, best: rank, first: which };
      kept.score += weight / (RRF_K + rank + 1);
      kept.best = Math.min(kept.best, rank);
      seen.set(id, kept);
    });
  });
  return [...seen.entries()]
    .sort(([, a], [, b]) => b.score - a.score || a.best - b.best || a.first - b.first)
    .map(([id]) => id);
}

export const itemTexts = (item: Item): { title: string; body: string[] } => ({
  title: item.title,
  body: [
    ...Object.values(item.fields ?? {}).filter((value) => typeof value === 'string'),
    ...(item.notes ?? []).map((note) => (typeof note === 'string' ? note : (note.text ?? ''))),
  ].filter((text) => text !== ''),
});

const json = (path: string) => JSON.parse(readFileSync(path, 'utf8'));

// A list, or a file that holds it under a key.
const list = (value: unknown, key: string) =>
  (Array.isArray(value) ? value : (value as Record<string, unknown>)[key]) as unknown[];

export function loadCorpus(path: string): Corpus {
  const corpus = json(path) as Corpus;
  if (!Array.isArray(corpus.messages) || !Array.isArray(corpus.items))
    throw new Error(`${path} is no corpus`);
  return corpus;
}

export const loadQuestions = (path: string) => list(json(path), 'questions') as Question[];

export const loadPhrasings = (path: string) => list(json(path), 'phrasings') as Phrasings[];
