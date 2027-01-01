// Each candidate against today's e5-small, on the dev set only: how far its vectors are, how often
// its token ids are the same text, and what the dev questions find (with the text index, as engine C
// does, and by meaning alone), with the bench's scorer.
//   node quality.ts --data <folder with dev-*.json> --models <folder> --names e5-small,other
//     [--save reference.json] [--reference another-system's.json]
import { readFileSync, writeFileSync } from 'node:fs';
import { constants, setPriority } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { candidate } from './candidates.ts';
import { loadCorpus, loadPhrasings, loadQuestions, type Shown } from './data.ts';
import { lexicalLists } from './engine-b.ts';
import { indexVectors, searchVectors, type Vectors } from './engine-c.ts';
import { isAnswered, isHit, paired, rootsOf } from './score.ts';

setPriority(0, constants.priority.PRIORITY_BELOW_NORMAL);
const { values } = parseArgs({
  options: {
    data: { type: 'string' },
    models: { type: 'string' },
    names: { type: 'string', default: 'e5-small' },
    save: { type: 'string' },
    reference: { type: 'string' },
  },
});
const data = values.data ?? '';
const corpus = loadCorpus(join(data, 'dev-corpus.json'));
const questions = loadQuestions(join(data, 'dev-questions.json'));
const phrasings = new Map(
  loadPhrasings(join(data, 'dev-phrasings.json')).map((each) => [each.id, each]),
);
const roots = rootsOf(corpus);
const answered = questions.filter(isAnswered);
const none = { turns: [], items: [] };

type Run = {
  vectors: Vectors;
  queries: Float32Array[];
  joined: Map<string, Shown>;
  alone: Map<string, Shown>;
  aloneOne: Map<string, Shown>;
};
const runs = new Map<string, Run>();
for (const name of (values.names ?? '').split(',')) {
  const embedder = await candidate(values.models ?? '', name);
  const queries: Float32Array[] = [];
  const asked = {
    ...embedder,
    query: async (text: string) => {
      const vector = await embedder.query(text);
      queries.push(vector);
      return vector;
    },
  };
  const vectors = await indexVectors(embedder, corpus);
  const run: Run = { vectors, queries, joined: new Map(), alone: new Map(), aloneOne: new Map() };
  for (const question of questions) {
    const { one = '', several = [] } = phrasings.get(question.id) ?? {};
    run.joined.set(
      question.id,
      await searchVectors(asked, vectors, lexicalLists(corpus, several), several),
    );
    run.alone.set(question.id, await searchVectors(embedder, vectors, none, several));
    run.aloneOne.set(question.id, await searchVectors(embedder, vectors, none, [one]));
  }
  runs.set(name, run);
  await embedder.release();
}

const base = runs.values().next().value as Run;
const baseName = runs.keys().next().value as string;
const flat = (run: Run) => [
  ...run.vectors.turns.map((p) => p.vector),
  ...run.vectors.items.map((p) => p.vector),
  ...run.queries,
];
const report: Record<string, unknown> = {};
for (const [name, run] of runs) {
  const out: Record<string, unknown> = {};
  const [mine, theirs] = [flat(run), flat(base)];
  if (mine[0]?.length === theirs[0]?.length) {
    const cosines = mine
      .map((vector, i) => vector.reduce((sum, v, j) => sum + v * (theirs[i]?.[j] ?? 0), 0))
      .sort((a, b) => a - b);
    out.cosine = {
      texts: cosines.length,
      mean: cosines.reduce((a, b) => a + b, 0) / cosines.length,
      p5: cosines[Math.floor(cosines.length * 0.05)],
      min: cosines[0],
      identical: cosines.filter((c) => c > 0.99999).length,
    };
  }
  for (const way of ['joined', 'alone', 'aloneOne'] as const) {
    const hits = (of: Run) =>
      new Map(questions.map((q) => [q.id, isHit(q, of[way].get(q.id) as Shown, roots)]));
    const found = hits(run);
    const against = paired(questions, found, hits(base));
    const same = questions.filter(
      (q) => JSON.stringify(run[way].get(q.id)) === JSON.stringify(base[way].get(q.id)),
    ).length;
    out[way] = {
      found: `${answered.filter((q) => found.get(q.id)).length}/${answered.length}`,
      gained: against.gained,
      lost: against.lost,
      sameShown: `${same}/${questions.length}`,
    };
  }
  report[name] = out;
  console.log(name, `against ${baseName}`, JSON.stringify(out));
}

// Against another system's run of the same candidate: every 4th vector, and everything shown.
const WAYS = ['joined', 'alone', 'aloneOne'] as const;
type Reference = Record<string, { vectors: string; shown: Record<string, string> }>;
const sampled = (run: Run) => flat(run).filter((_, i) => i % 4 === 0);
const shownOf = (run: Run) =>
  Object.fromEntries(
    WAYS.map((way) => [way, JSON.stringify(questions.map((q) => run[way].get(q.id)))]),
  );
if (values.save) {
  const held: Reference = {};
  for (const [name, run] of runs)
    held[name] = {
      vectors: Buffer.concat(sampled(run).map((v) => Buffer.from(v.buffer))).toString('base64'),
      shown: shownOf(run),
    };
  writeFileSync(values.save, `${JSON.stringify(held)}\n`);
}
if (values.reference) {
  const held = JSON.parse(readFileSync(values.reference, 'utf8')) as Reference;
  for (const [name, run] of runs) {
    const theirs = held[name];
    if (!theirs) continue;
    const bytes = Buffer.from(theirs.vectors, 'base64');
    const mine = sampled(run);
    let widest = 0;
    let least = 1;
    mine.forEach((vector, i) => {
      let cosine = 0;
      vector.forEach((value, j) => {
        const other = bytes.readFloatLE((i * vector.length + j) * 4);
        widest = Math.max(widest, Math.abs(value - other));
        cosine += value * other;
      });
      least = Math.min(least, cosine);
    });
    const here = shownOf(run);
    const same = WAYS.map((way) => {
      const [a, b] = [
        JSON.parse(here[way] ?? '[]'),
        JSON.parse(theirs.shown[way] ?? '[]'),
      ] as unknown[][];
      const equal = a?.filter((s, i) => JSON.stringify(s) === JSON.stringify(b?.[i])).length;
      return `${way} ${equal}/${a?.length}`;
    });
    console.log(
      `${name} against the reference: ${mine.length * 384 * 4 === bytes.length ? mine.length : 'a different count of'} vectors, widest difference ${widest.toExponential(2)}, least cosine ${least.toFixed(9)}; shown alike: ${same.join(', ')}`,
    );
  }
}
process.exit(0);
