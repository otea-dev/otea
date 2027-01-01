// The grader's file and, apart, the arm map: the questions shuffled, each with its key from the
// corpus and the two answers under ids in random order, with what each wrote in the records.
//   node blind.mjs
import { randomBytes, randomInt } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { firstTurn } from './first-turn.mjs';
import { DATA, OUT } from './lib.mjs';

const json = (path) => JSON.parse(readFileSync(path, 'utf8'));
const corpus = json(join(DATA, 'blind', 'corpus.json'));
const list = json(join(OUT, 'questions.json'));
const questions = list.questions ?? list;
const messages = new Map(corpus.messages.map((m) => [m.id, m]));
const items = new Map(corpus.items.map((i) => [i.id, i]));
const shuffled = (all) => {
  const out = [...all];
  for (let n = out.length - 1; n > 0; n--) {
    const at = randomInt(n + 1);
    [out[n], out[at]] = [out[at], out[n]];
  }
  return out;
};
const quoted = (text) =>
  String(text)
    .split('\n')
    .map((line) => `> ${line}`)
    .join('\n');

function record(ref) {
  if (typeof ref === 'number') {
    const m = messages.get(ref);
    return `Message ${ref}, ${m.author}, ${m.at} (turn ${m.root}):\n${quoted(m.text)}`;
  }
  const i = items.get(ref);
  const fields = Object.entries(i.fields ?? {}).map(([name, value]) => `${name}: ${value}`);
  const notes = (i.notes ?? []).map((n) => `note: ${typeof n === 'string' ? n : n.text}`);
  return `Item ${ref}, ${i.state}, ${i.at}:\n${quoted([i.title, ...fields, ...notes].join('\n'))}`;
}

function keyOf(q) {
  if (q.needs && q.needs !== true)
    return q.needs
      .map(
        (group, n) => `Group ${n + 1} (any of it):\n\n${[group].flat().map(record).join('\n\n')}`,
      )
      .join('\n\n');
  if (q.answers.length === 0) return 'Never said: the record does not hold it.';
  return q.answers.map(record).join('\n\n');
}

const map = {};
const ids = new Set();
const newId = () => {
  for (;;) {
    const id = `A${randomBytes(3).toString('hex')}`;
    if (!ids.has(id)) {
      ids.add(id);
      return id;
    }
  }
};
const parts = [
  '# Blind grading',
  '',
  'Each question was said alone to an assistant. The key is what the record holds. Two answers each, in no order.',
];
shuffled(questions).forEach((q, n) => {
  parts.push('', `## ${n + 1}. ${q.id}`, '', 'Question:', quoted(q.question), '', 'Key:', '');
  parts.push(keyOf(q));
  for (const arm of shuffled(['now', 'new'])) {
    const run = firstTurn(join(OUT, 'runs'), `${q.id}-${arm}`);
    const id = newId();
    map[id] = { question: q.id, arm };
    parts.push('', `### Answer ${id}`, '', run.answer ? quoted(run.answer) : '(no answer)');
    parts.push('', 'Wrote in the records:');
    parts.push(
      run.writes.length ? run.writes.map((line) => quoted(`- ${line}`)).join('\n') : '> nothing',
    );
  }
});
writeFileSync(join(OUT, 'blind.md'), `${parts.join('\n')}\n`);
writeFileSync(join(OUT, 'map.json'), `${JSON.stringify(map, null, 1)}\n`);
console.log(questions.length, 'questions,', Object.keys(map).length, 'answers');
