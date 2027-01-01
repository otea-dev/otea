// Before any model run: the world reads through the product's own commands as the corpus does, and
// `otea search` there gives what the bench's engines A and D give. The proof of each arm's program.
//   SLOT=1 node check-world.ts
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadCorpus, loadPhrasings } from '../data.ts';
import { engineA } from '../engine-a.ts';
import { engineD } from '../engine-d.ts';

const { DATA, OUT, SLOT } = await import('./lib.mjs');
const corpus = loadCorpus(join(DATA, 'blind', 'corpus.json'));
const phrasings = loadPhrasings(join(DATA, 'dev-phrasings.json'));
const lot = <T>(list: readonly T[], key: (each: T) => string | number, n: number) =>
  [...list]
    .map((each) => ({
      each,
      at: createHash('sha256')
        .update(`check-world:${key(each)}`)
        .digest('hex'),
    }))
    .sort((a, b) => a.at.localeCompare(b.at))
    .slice(0, n)
    .map(({ each }) => each);
const flat = (text: string) => text.replace(/\s+/g, ' ').trim();
const out: Record<string, unknown> = { slot: SLOT };
const bad: string[] = [];

for (const arm of ['now', 'new']) {
  process.env.ARM = arm;
  // A module per arm: lib reads the arm as it loads.
  const lib = await import(`./lib.mjs?${arm}`);
  lib.checkPackage();
  lib.restore();
  const as = ['--as', 'nova'];
  const otea = (args: string[]) => lib.otea(args) as string;
  otea([
    'profile',
    '--role',
    'assistant',
    ...as,
    ...['--model', 'm', '--effort', 'low', '--harness', 'claude-code'],
  ]);

  let messages = 0;
  for (const each of lot(corpus.messages, (m) => m.id, 20)) {
    const said = flat(
      otea(['conversation', '--since', String(each.id - 1), '--limit', '1', ...as]),
    );
    const who = each.author === 'person' ? 'person' : 'assistant assistant';
    const head = `[${each.id}] ${who}, ${each.at.slice(0, 10)} ${each.at.slice(11, 16)} UTC`;
    if (said.includes(head) && said.includes(flat(each.text))) messages += 1;
    else bad.push(`${arm} message ${each.id}: ${said.slice(0, 500)}`);
  }
  let items = 0;
  const label: Record<string, string> = {
    done: 'Done',
    dropped: 'Dropped',
    review: 'Do it (in review)',
  };
  for (const each of lot(corpus.items, (i) => i.id, 10)) {
    const shown = flat(otea(['show', each.id, '--full', ...as]));
    const wanted = [
      `${each.id} ${each.title}`,
      `state: ${label[each.state] ?? 'Do it'}`,
      `What to do: ${each.fields.description}`,
      ...(each.fields['What I did'] ? [`What I did: ${each.fields['What I did']}`] : []),
      ...each.notes.map((note) => `${typeof note === 'string' ? note : note.text}`),
    ];
    const missing = wanted.filter((text) => !shown.includes(flat(text)));
    if (missing.length === 0) items += 1;
    else
      bad.push(`${arm} item ${each.id} misses ${JSON.stringify(missing)}: ${shown.slice(0, 600)}`);
  }

  const search = (queries: string[]) => {
    const found = JSON.parse(otea(['search', ...queries, ...as, '--json']));
    return {
      turns: found.turns.map((t: { turn: number }) => t.turn),
      items: found.items.map((i: { id: string }) => i.id),
    };
  };
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  let a = 0;
  let d = 0;
  let refused = '';
  for (const phrased of lot(phrasings, (p) => p.id, 5)) {
    const queries = [phrased.one, ...phrased.several];
    const wantA = await engineA(corpus, [phrased.one]);
    const wantD = await engineD(corpus, queries);
    const one = search([phrased.one]);
    if (same(one, wantA)) a += 1;
    else bad.push(`${arm} A ${phrased.id} ${JSON.stringify({ got: one, want: wantA })}`);
    try {
      const several = search(queries);
      if (arm === 'new' && same(several, wantD)) d += 1;
      else bad.push(`${arm} D ${phrased.id} ${JSON.stringify({ got: several, want: wantD })}`);
    } catch (error) {
      // 0.43.0 takes one search and refuses more.
      refused = String(error).match(/"message":"([^}]*)"}/)?.[1] ?? String(error).slice(0, 300);
      if (arm === 'new') bad.push(`new refused ${phrased.id}: ${refused}`);
    }
  }
  out[arm] = {
    bin: lib.BIN,
    version: lib.VERSION,
    messages: `${messages}/20`,
    items: `${items}/10`,
    searchA: `${a}/5`,
    ...(arm === 'new' ? { severalEqualD: `${d}/5` } : { severalRefused: refused }),
  };
  lib.restore();
}
out.bad = bad;
writeFileSync(join(OUT, `check-world-${SLOT}.json`), `${JSON.stringify(out, null, 1)}\n`);
console.log(JSON.stringify(out, null, 1).slice(0, 5000));
process.exit(0);
