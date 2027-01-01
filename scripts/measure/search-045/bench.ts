// The bench: runs the engines over a corpus, questions and their phrasings, and prints the hits by
// kind and language, the paired differences and the decision: of steps 1 and 2, or, with D among
// the engines, of the confirmation.
//   node scripts/measure/search-045/bench.ts --corpus c.json --questions q.json --phrasings p.json
//     [--limits limits.json] [--out result.json] [--engines A,A+,B,C] [--without id,id]
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { constants, setPriority } from 'node:os';
import { parseArgs } from 'node:util';
import { type Engine, loadCorpus, loadPhrasings, loadQuestions, type Shown } from './data.ts';
import { engineA, engineAPlus } from './engine-a.ts';
import { B, engineB } from './engine-b.ts';
import { C, engineC } from './engine-c.ts';
import { D, engineD } from './engine-d.ts';
import {
  confirmD,
  isAnswered,
  isExact,
  isHit,
  type Limits,
  paired,
  rootsOf,
  step1,
  step2,
  unknownIds,
} from './score.ts';

const ENGINES: Record<string, Engine> = {
  A: engineA,
  'A+': engineAPlus,
  B: engineB,
  C: engineC,
  D: engineD,
};

try {
  setPriority(0, constants.priority.PRIORITY_BELOW_NORMAL);
} catch {
  // It runs at the caller's priority.
}

const { values } = parseArgs({
  options: {
    corpus: { type: 'string' },
    questions: { type: 'string' },
    phrasings: { type: 'string' },
    limits: { type: 'string' },
    out: { type: 'string' },
    engines: { type: 'string', default: 'A,A+,B,C' },
    without: { type: 'string', default: '' },
    misses: { type: 'boolean', default: false },
    // For tuning on the dev questions only: B.depth=5,C.model=granite-97m
    set: { type: 'string', default: '' },
  },
});
for (const pair of (values.set ?? '').split(',').filter(Boolean)) {
  const [path, value] = pair.split('=') as [string, string];
  const [engine, key] = path.split('.') as ['B' | 'C' | 'D', string];
  const held = { B, C, D }[engine] as Record<string, unknown>;
  if (held?.[key] === undefined) throw new Error(`no setting ${path}`);
  held[key] = typeof held[key] === 'string' ? value : JSON.parse(value);
  console.log(`SET ${path}=${value} (tuning run)`);
}
const need = (name: 'corpus' | 'questions' | 'phrasings') => {
  const path = values[name];
  if (!path) throw new Error(`--${name} <file> is needed`);
  return path;
};

const corpus = loadCorpus(need('corpus'));
const left = new Set((values.without ?? '').split(',').filter(Boolean));
const questions = loadQuestions(need('questions')).filter(({ id }) => !left.has(id));
const phrasings = new Map(loadPhrasings(need('phrasings')).map((each) => [each.id, each]));
const roots = rootsOf(corpus);
for (const question of questions) {
  if (!phrasings.has(question.id)) throw new Error(`no phrasings for ${question.id}`);
  const unknown = unknownIds(question, corpus);
  if (unknown.length > 0) throw new Error(`${question.id} names ids not in the corpus: ${unknown}`);
}

for (const name of ['corpus', 'questions', 'phrasings'] as const)
  console.log(
    `${name} ${need(name)} sha256 ${createHash('sha256')
      .update(readFileSync(need(name)))
      .digest('hex')}`,
  );
const answered = questions.filter(isAnswered);
console.log(
  `${corpus.messages.length} messages, ${corpus.items.length} items; ${answered.length} questions with an answer (${answered.filter(isExact).length} exact), ${questions.length - answered.length} never said`,
);

const names = (values.engines ?? '').split(',');
const shown = new Map<string, Map<string, Shown>>();
const hits = new Map<string, Map<string, boolean>>();
for (const name of names) {
  const engine = ENGINES[name];
  if (!engine) throw new Error(`no engine ${name}`);
  const of = new Map<string, Shown>();
  for (const question of questions) {
    const phrased = phrasings.get(question.id);
    const one = phrased?.one ?? '';
    const several = phrased?.several ?? [];
    const queries = name === 'A' ? [one] : name === 'D' ? [one, ...several] : several;
    of.set(question.id, await engine(corpus, queries));
  }
  shown.set(name, of);
  hits.set(name, new Map(questions.map((q) => [q.id, isHit(q, of.get(q.id) as Shown, roots)])));
}

const share = (of: typeof answered, name: string) => {
  const found = of.filter((q) => hits.get(name)?.get(q.id)).length;
  return `${found}/${of.length} ${((100 * found) / of.length).toFixed(1)}`;
};
const groups = (key: 'kind' | 'lang') => [...new Set(answered.map((q) => q[key]))].sort();
console.log(`\nhits: ${names.join(' | ')}`);
console.log(`all: ${names.map((name) => share(answered, name)).join(' | ')}`);
for (const key of ['kind', 'lang'] as const)
  for (const group of groups(key))
    console.log(
      `${key} ${group}: ${names
        .map((name) =>
          share(
            answered.filter((q) => q[key] === group),
            name,
          ),
        )
        .join(' | ')}`,
    );

const never = questions.filter((q) => !isAnswered(q));
if (never.length > 0)
  console.log(
    `never said, mean shown (turns + items): ${names
      .map((name) => {
        const count = never.reduce((sum, q) => {
          const s = shown.get(name)?.get(q.id);
          return sum + (s?.turns.length ?? 0) + (s?.items.length ?? 0);
        }, 0);
        return (count / never.length).toFixed(1);
      })
      .join(' | ')}`,
  );

const line = (label: string, p: ReturnType<typeof paired>) =>
  console.log(
    `${label}: ${p.diff.toFixed(2)} of 100 [${p.low.toFixed(2)}, ${p.high.toFixed(2)}], gained ${p.gained}, lost ${p.lost}, exact lost ${p.exactLost} of ${p.exact}`,
  );
console.log('\npaired differences (95% bootstrap)');
for (let i = 0; i < names.length; i++)
  for (let j = i + 1; j < names.length; j++) {
    const [from, to] = [names[i] as string, names[j] as string];
    line(`${to} - ${from}`, paired(questions, hits.get(to) as never, hits.get(from) as never));
  }

let decision: unknown;
const a = hits.get('A');
const aPlus = hits.get('A+');
const b = hits.get('B');
const c = hits.get('C');
const d = hits.get('D');
if (a && d) {
  // Steps 1 and 2 are closed (PLAN.md): only D against A decides; B and C are read beside it.
  const confirmed = confirmD(questions, a, d);
  line('\nD - A', confirmed.overA);
  console.log(
    `confirmation (5 more of 100, interval over 0, at most 1 exact lost): D ${confirmed.goes ? 'GOES ON to step 3' : "does NOT go on; today's search stays"}`,
  );
  decision = { confirmation: confirmed };
} else if (a && aPlus && b) {
  const first = step1(questions, a, aPlus, b);
  console.log(
    `\nstep 1: B over A+ is ${first.bOverAPlus.diff.toFixed(2)} of 100 (3 needed), so ${first.pick} is put against A; winner: ${first.winner}`,
  );
  line(`${first.pick} - A`, first.pickOverA);
  if (first.otherOverA)
    line(`${first.pick} failed, so ${first.pick === 'B' ? 'A+' : 'B'} - A`, first.otherOverA);
  decision = { step1: first };
  if (c) {
    const winner = { A: a, 'A+': aPlus, B: b }[first.winner];
    const limits = values.limits
      ? (JSON.parse(readFileSync(values.limits, 'utf8')) as Limits)
      : undefined;
    const second = step2(questions, winner, c, limits);
    line(`step 2: C - ${first.winner}`, second.overWinner);
    console.log(
      `step 2: hit rule (10 of 100, interval over 0, at most 1 exact lost): ${second.hitRule ? 'met' : 'not met'}; limits not met or not proved: ${second.limitsFailed.join('; ') || 'none'}`,
    );
    console.log(`step 2: C ${second.enters ? 'ENTERS' : 'does NOT enter'}`);
    decision = { step1: first, step2: second };
  }
}

if (values.misses)
  for (const question of answered)
    console.log(
      `${question.id} ${question.kind} ${question.lang}: ${names.map((name) => (hits.get(name)?.get(question.id) ? 'hit' : '---')).join(' ')}`,
    );

if (values.out)
  writeFileSync(
    values.out,
    `${JSON.stringify(
      {
        decision,
        questions: questions.map((q) => ({
          id: q.id,
          kind: q.kind,
          lang: q.lang,
          engines: Object.fromEntries(
            names.map((name) => [
              name,
              { hit: hits.get(name)?.get(q.id), ...shown.get(name)?.get(q.id) },
            ]),
          ),
        })),
      },
      null,
      1,
    )}\n`,
  );
process.exit(0);
