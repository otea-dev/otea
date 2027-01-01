// The numbers of the runs by arm, and results.json with each run's. Nothing about the answers.
//   node numbers.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { firstTurn } from './first-turn.mjs';
import { OUT } from './lib.mjs';

const list = JSON.parse(readFileSync(join(OUT, 'questions.json'), 'utf8'));
const runs = {};
for (const { id } of list.questions ?? list)
  for (const arm of ['now', 'new'])
    runs[`${id}-${arm}`] = firstTurn(join(OUT, 'runs'), `${id}-${arm}`);
writeFileSync(join(OUT, 'results.json'), `${JSON.stringify(runs, null, 1)}\n`);
const stat = (all) => {
  const v = [...all].sort((a, b) => a - b);
  const sum = v.reduce((s, x) => s + x, 0);
  const median = (v[(v.length - 1) >> 1] + v[v.length >> 1]) / 2;
  return `mean ${(sum / v.length).toFixed(3)}, median ${median.toFixed(3)}, min ${v[0].toFixed(3)}, max ${v.at(-1).toFixed(3)}, sum ${sum.toFixed(2)}`;
};
for (const arm of ['now', 'new']) {
  const mine = Object.entries(runs)
    .filter(([name]) => name.endsWith(`-${arm}`))
    .map(([, run]) => run);
  console.log(arm, mine.length, 'runs,', mine.filter((r) => r.answer).length, 'with an answer');
  for (const key of [
    'cost',
    'seconds',
    'tokens',
    'commands',
    'searchCommands',
    'searches',
    'queries',
  ])
    console.log(' ', key, stat(mine.map((r) => r[key])));
  console.log('  whole run cost', stat(mine.map((r) => r.whole.cost)));
  console.log('  whole run seconds', stat(mine.map((r) => r.whole.seconds)));
  console.log(
    `  runs with later turns ${mine.filter((r) => r.laterTurns).length}, refusals in the first turn ${mine.reduce((s, r) => s + r.refused, 0)}, no search ${mine.filter((r) => !r.searches).length}`,
  );
}
