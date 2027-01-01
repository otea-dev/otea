// The cost of a candidate (candidates.ts), each step a process of its own, at below-normal
// priority. Seconds are counted from the process's start where said.
//   node --expose-gc measure.ts <step> --models <folder> --name <candidate> --work <folder>
//     --data <folder with dev-corpus.json> [--affinity <mask, Windows only>] [--from n --to m]
//   steps: prepare (the 5,000 messages and their text index, once), one, index, search
import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { constants, setPriority } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { parseArgs } from 'node:util';
import { candidate } from './candidates.ts';
import { type Corpus, itemTexts, loadCorpus } from './data.ts';
import { pieces } from './embed.ts';
import { buildIndex, indexWords, lexicalListsIn } from './engine-b.ts';
import { searchVectors } from './engine-c.ts';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    models: { type: 'string', default: '' },
    name: { type: 'string', default: 'e5-small@today' },
    work: { type: 'string', default: '' },
    data: { type: 'string', default: '' },
    affinity: { type: 'string', default: '0' },
    from: { type: 'string', default: '0' },
    to: { type: 'string', default: '5000' },
  },
});
const step = positionals[0];
try {
  setPriority(0, constants.priority.PRIORITY_BELOW_NORMAL);
} catch {
  // It runs at the caller's priority.
}
const holding = performance.now();
const affinity = Number(values.affinity);
if (affinity > 0) {
  if (process.platform !== 'win32') throw new Error('--affinity is for Windows (use taskset)');
  execFileSync('powershell', [
    '-NoProfile',
    '-Command',
    `(Get-Process -Id ${process.pid}).ProcessorAffinity = ${affinity}`,
  ]);
}
// The time PowerShell took is the bench's, not the candidate's.
const held = performance.now() - holding;
const started = () => (performance.now() - held) / 1000;
const since = (from: number) => (performance.now() - from) / 1000;

const work = values.work ?? '';
const name = values.name ?? '';
const out = (label: string, value: Record<string, unknown>) => {
  writeFileSync(join(work, `${label}.json`), `${JSON.stringify(value)}\n`);
  console.log(label, JSON.stringify(value));
};
const peakMB = () => Math.round(process.resourceUsage().maxRSS / 1024);
const rssMB = async () => {
  // Twice, with a turn of the loop between: what the first frees is given back.
  globalThis.gc?.();
  await new Promise((done) => setTimeout(done, 200));
  globalThis.gc?.();
  return Math.round(process.memoryUsage().rss / 1048576);
};
const safe = name.replaceAll(/[^A-Za-z0-9.-]/g, '_');
const corpusFile = join(work, 'corpus.json');
const indexFile = join(work, 'index.db');

const MESSAGES = 5000;
const QUERIES = [
  'invoice numbering restart',
  'numeración de facturas por año',
  'accountant prefix for invoices',
  'prefijo correlativo de las facturas',
  'how do we number invoices now',
  'cómo se numeran las facturas ahora',
];
const MESSAGE =
  'Rufino says invoices should not restart each year. Use a continuous numbering with prefix F26 from now on.';

if (step === 'prepare') {
  // 5,000 messages and as many more items in proportion, out of copies of the dev corpus.
  mkdirSync(work, { recursive: true });
  const base = loadCorpus(join(values.data ?? '', 'dev-corpus.json'));
  const messages: Corpus['messages'] = [];
  const items: Corpus['items'] = [];
  const most = Math.max(...base.messages.map((m) => m.id));
  const manyItems = Math.round((base.items.length * MESSAGES) / base.messages.length);
  for (let copy = 0; messages.length < MESSAGES; copy++) {
    for (const m of base.messages) {
      if (messages.length >= MESSAGES) break;
      messages.push({ ...m, id: m.id + copy * most, root: m.root + copy * most });
    }
    for (const item of base.items)
      if (items.length < manyItems) items.push({ ...item, id: `${item.id}.${copy}` });
  }
  rmSync(indexFile, { force: true });
  buildIndex({ messages, items }, indexFile).close();
  writeFileSync(corpusFile, JSON.stringify({ messages, items }));
  console.log(`${messages.length} messages, ${items.length} items`);
} else if (step === 'one') {
  const embedder = await candidate(values.models ?? '', name);
  const loadSeconds = started();
  const db = new DatabaseSync(':memory:');
  db.exec(`ATTACH '${indexFile.replaceAll("'", "''")}' AS disk`);
  const add = async (id: number) => {
    await embedder.passage(MESSAGE);
    // Rolled back: the measured index stays as it was made.
    db.exec('BEGIN');
    for (const table of ['turns', 'said'])
      db.prepare(`INSERT INTO disk.${table} (ref, at, title, body) VALUES (?, '', '', ?)`).run(
        String(id),
        indexWords(MESSAGE).join(' '),
      );
    db.exec('ROLLBACK');
  };
  await add(1);
  const coldMessageSeconds = started();
  const message: number[] = [];
  const query: number[] = [];
  for (let i = 0; i < 7; i++) {
    let from = performance.now();
    await add(2 + i);
    message.push(since(from));
    from = performance.now();
    await embedder.query(QUERIES[i % QUERIES.length] as string);
    query.push(since(from));
  }
  const middle = (all: number[]) => all.sort((a, b) => a - b)[3];
  const restMB = await rssMB();
  await embedder.release();
  out(`one-${safe}`, {
    loadSeconds,
    coldMessageSeconds,
    messageSeconds: middle(message),
    querySeconds: middle(query),
    restMB,
    afterReleaseMB: await rssMB(),
    peakMB: peakMB(),
  });
} else if (step === 'index') {
  const corpus = loadCorpus(corpusFile);
  const turns = join(work, `${safe}.turns`);
  const itemsFile = join(work, `${safe}.items`);
  const [first, last] = [Number(values.from), Number(values.to)];
  if (first === 0)
    for (const file of [turns, itemsFile])
      for (const end of ['refs', 'f32']) rmSync(`${file}.${end}`, { force: true });
  const embedder = await candidate(values.models ?? '', name);
  const add = async (file: string, ref: unknown, text: string) => {
    const vector = await embedder.passage(text);
    appendFileSync(`${file}.refs`, `${JSON.stringify(ref)},`);
    appendFileSync(`${file}.f32`, new Uint8Array(vector.buffer));
  };
  const from = performance.now();
  for (const { root, text } of corpus.messages.slice(first, last))
    for (const piece of pieces(text)) await add(turns, root, piece);
  // The items go with the last part.
  if (last >= corpus.messages.length)
    for (const item of corpus.items) {
      const { title, body } = itemTexts(item);
      for (const piece of pieces([...new Set(body)].join('\n')))
        await add(itemsFile, item.id, `${title}\n${piece}`);
    }
  out(`index-${safe}-${first}`, { seconds: since(from), peakMB: peakMB() });
} else if (step === 'search') {
  const read = (kind: 'turns' | 'items') => {
    const file = join(work, `${safe}.${kind}`);
    const refs = JSON.parse(`[${readFileSync(`${file}.refs`, 'utf8').replace(/,$/, '')}]`);
    const bytes = readFileSync(`${file}.f32`);
    const all = new Float32Array(bytes.buffer, bytes.byteOffset, bytes.length / 4);
    return refs.map((ref: never, i: number) => ({
      ref,
      vector: all.subarray(i * 384, (i + 1) * 384),
    }));
  };
  const db = new DatabaseSync(indexFile, { readOnly: true });
  const vectors = { turns: read('turns'), items: read('items') };
  const embedder = await candidate(values.models ?? '', name);
  const once = () => searchVectors(embedder, vectors, lexicalListsIn(db, QUERIES), QUERIES);
  await once();
  // Cold: from the process's start to the first answer, the model loaded on the way.
  const coldSeconds = started();
  const warm: number[] = [];
  for (let i = 0; i < 5; i++) {
    const from = performance.now();
    await once();
    warm.push(since(from));
  }
  warm.sort((a, b) => a - b);
  out(`search-${safe}`, {
    coldSeconds,
    warmSeconds: warm[2],
    warmWorstSeconds: warm[4],
    restMB: await rssMB(),
    peakMB: peakMB(),
  });
} else {
  throw new Error(`no step ${step}`);
}
process.exit(0);
