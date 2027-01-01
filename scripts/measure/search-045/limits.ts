// The limits of C, measured (.local/backlog/search-045/PLAN.md): with 5,000 messages, the process
// held to 2 cores (Zen 5c ones on a Ryzen AI 9 HX 375), and again "slowed" to the 2 hardware
// threads of one of them. Each step is a process of its own, at below-normal priority:
//   node limits.ts <step> --work <folder> --corpus <dev-corpus.json> [--affinity <mask>] [--model m]
//   steps: cores, make, index --from n --to m, search, one, report --proved windows
import { execFileSync } from 'node:child_process';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { constants, setPriority } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { parseArgs } from 'node:util';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    work: { type: 'string', default: '' },
    corpus: { type: 'string', default: '' },
    affinity: { type: 'string', default: '0' },
    model: { type: 'string', default: 'e5-small' },
    from: { type: 'string', default: '0' },
    to: { type: 'string', default: '0' },
    label: { type: 'string', default: '' },
    proved: { type: 'string', default: '' },
  },
});
const step = positionals[0];
try {
  setPriority(0, constants.priority.PRIORITY_BELOW_NORMAL);
} catch {
  // It runs at the caller's priority.
}
const startedHere = performance.now();
// Held to the cores of the mask (Windows): every thread of the process, those ONNX makes included.
const affinity = Number(values.affinity);
if (affinity > 0) {
  if (process.platform !== 'win32') throw new Error('--affinity is for Windows (use taskset)');
  execFileSync('powershell', [
    '-NoProfile',
    '-Command',
    `(Get-Process -Id ${process.pid}).ProcessorAffinity = ${affinity}`,
  ]);
}
// The time PowerShell took is the bench's, not the search's.
const held = performance.now() - startedHere;

const work = values.work ?? '';
const out = (name: string, value: unknown) => {
  writeFileSync(join(work, `${name}.json`), `${JSON.stringify(value, null, 1)}\n`);
  console.log(name, JSON.stringify(value));
};
const peakMB = () => process.resourceUsage().maxRSS / 1024;
const since = (from: number) => performance.now() - from;

const MESSAGES = 5000;

// A corpus of 5,000 messages and as many more items in proportion, out of copies of the given one.
function grown() {
  const base = JSON.parse(readFileSync(values.corpus ?? '', 'utf8'));
  const messages: { id: number; root: number; author: string; at: string; text: string }[] = [];
  const items: Record<string, unknown>[] = [];
  const most = Math.max(...base.messages.map((m: { id: number }) => m.id));
  for (let copy = 0; messages.length < MESSAGES; copy++) {
    for (const m of base.messages) {
      if (messages.length >= MESSAGES) break;
      messages.push({ ...m, id: m.id + copy * most, root: m.root + copy * most });
    }
    for (const item of base.items)
      if (items.length < Math.round((base.items.length * MESSAGES) / base.messages.length))
        items.push({ ...item, id: `${item.id}.${copy}` });
  }
  return { messages, items } as unknown as import('./data.ts').Corpus;
}

const QUERIES = [
  'invoice numbering restart',
  'numeración de facturas por año',
  'accountant prefix for invoices',
  'prefijo correlativo de las facturas',
  'how do we number invoices now',
  'cómo se numeran las facturas ahora',
];

async function vectorsOf() {
  const dir = join(work, values.model ?? '');
  const size = 384;
  const read = (kind: 'turns' | 'items') => {
    const names = JSON.parse(
      `[${readFileSync(join(dir, `${kind}.refs`), 'utf8').replace(/,$/, '')}]`,
    );
    const bytes = readFileSync(join(dir, `${kind}.f32`));
    const all = new Float32Array(bytes.buffer, bytes.byteOffset, bytes.length / 4);
    return names.map((ref: never, i: number) => ({
      ref,
      vector: all.subarray(i * size, (i + 1) * size),
    }));
  };
  return { turns: read('turns'), items: read('items') };
}

async function embed() {
  const { loadEmbedder } = await import('./embed.ts');
  const { MODELS_DIR, C } = await import('./engine-c.ts');
  return loadEmbedder(MODELS_DIR, values.model || C.model);
}

if (step === 'cores') {
  // A fixed loop on the held cores: which are the slower ones, and by how much.
  const from = performance.now();
  let x = 0;
  for (let i = 0; i < 4e8; i++) x = (x + i * 31) % 1000003;
  console.log(`affinity ${affinity}: ${since(from).toFixed(0)} ms (${x})`);
} else if (step === 'make') {
  mkdirSync(work, { recursive: true });
  const corpus = grown();
  const { buildIndex } = await import('./engine-b.ts');
  const from = performance.now();
  buildIndex(corpus, join(work, 'index.db')).close();
  writeFileSync(join(work, 'corpus.json'), JSON.stringify(corpus));
  out('make', {
    messages: corpus.messages.length,
    items: corpus.items.length,
    textIndexSeconds: since(from) / 1000,
  });
} else if (step === 'index') {
  const corpus = JSON.parse(readFileSync(join(work, 'corpus.json'), 'utf8'));
  const { pieces } = await import('./embed.ts');
  const { itemTexts } = await import('./data.ts');
  const dir = join(work, values.model ?? '');
  mkdirSync(dir, { recursive: true });
  const embedder = await embed();
  const add = async (kind: string, ref: unknown, text: string) => {
    const vector = await embedder.passage(text);
    appendFileSync(join(dir, `${kind}.refs`), `${JSON.stringify(ref)},`);
    appendFileSync(join(dir, `${kind}.f32`), new Uint8Array(vector.buffer));
  };
  const [first, last] = [Number(values.from), Number(values.to)];
  const from = performance.now();
  for (const { root, text } of corpus.messages.slice(first, last))
    for (const piece of pieces(text)) await add('turns', root, piece);
  // The items go with the last part.
  if (last >= corpus.messages.length)
    for (const item of corpus.items) {
      const { title, body } = itemTexts(item);
      for (const piece of pieces([...new Set(body)].join('\n')))
        await add('items', item.id, `${title}\n${piece}`);
    }
  out(`index-${values.model}-${first}`, { seconds: since(from) / 1000, peakMB: peakMB() });
} else if (step === 'search') {
  const ready = performance.now();
  const { lexicalListsIn } = await import('./engine-b.ts');
  const { searchVectors } = await import('./engine-c.ts');
  const db = new DatabaseSync(join(work, 'index.db'), { readOnly: true });
  const vectors = await vectorsOf();
  const embedder = await embed();
  const once = (queries: string[]) =>
    searchVectors(embedder, vectors, lexicalListsIn(db, queries), queries);
  await once(QUERIES);
  // Cold: from the process's start (Node's own included, the holding to cores not) to the answer.
  const cold = (performance.now() - held) / 1000;
  const coldWork = since(ready) / 1000;
  const warm: number[] = [];
  for (let i = 0; i < 5; i++) {
    const from = performance.now();
    await once(QUERIES);
    warm.push(since(from) / 1000);
  }
  // After what is no longer held is collected (node --expose-gc): what the process keeps.
  globalThis.gc?.();
  const rssMB = process.memoryUsage().rss / 1048576;
  await embedder.release();
  globalThis.gc?.();
  out(`search-${values.model}${values.label}`, {
    coldSeconds: cold,
    coldWorkSeconds: coldWork,
    warmSeconds: warm.sort()[2],
    warmWorstSeconds: warm.at(-1),
    rssWhileMB: rssMB,
    peakMB: peakMB(),
    rssAfterReleaseMB: process.memoryUsage().rss / 1048576,
  });
} else if (step === 'one') {
  const text =
    'Rufino says invoices should not restart each year. Use a continuous numbering with prefix F26 from now on.';
  const ready = performance.now();
  const embedder = await embed();
  const { indexWords } = await import('./engine-b.ts');
  const db = new DatabaseSync(':memory:');
  db.exec(`ATTACH '${join(work, 'index.db').replaceAll("'", "''")}' AS disk`);
  const index = async (id: number) => {
    await embedder.passage(text);
    // Rolled back: the measured index stays as it was made.
    db.exec('BEGIN');
    for (const table of ['turns', 'said'])
      db.prepare(`INSERT INTO disk.${table} (ref, at, title, body) VALUES (?, '', '', ?)`).run(
        String(id),
        indexWords(text).join(' '),
      );
    db.exec('ROLLBACK');
  };
  await index(1);
  const cold = since(ready) / 1000;
  const from = performance.now();
  await index(2);
  out(`one-${values.model}${values.label}`, {
    coldSeconds: cold,
    warmSeconds: since(from) / 1000,
    peakMB: peakMB(),
  });
} else if (step === 'report') {
  const read = (name: string) => JSON.parse(readFileSync(join(work, `${name}.json`), 'utf8'));
  const { MODELS_DIR, C } = await import('./engine-c.ts');
  const { MODELS } = await import('./embed.ts');
  const model = values.model || C.model;
  const size = (path: string) => (existsSync(path) ? statSync(path).size : 0) / 1e6;
  const files = join(MODELS_DIR, MODELS[model]?.dir ?? '');
  // The plan's limits are judged on the 2 slow cores; the "slowed" runs are said beside them.
  const search = read(`search-${model}`);
  const one = read(`one-${model}`);
  const proved = (values.proved ?? '').split(',');
  const limits = {
    searchSeconds: Math.max(search.coldSeconds, search.warmWorstSeconds),
    indexMessageSeconds: one.coldSeconds,
    downloadMB: size(join(files, 'model.onnx')) + size(join(files, 'tokenizer.json')),
    // The peak, loading included: a cold search loads.
    memoryMB: search.peakMB,
    // The product would run the model in a process of its own, as dictation does: ending it gives
    // everything back. Releasing the session alone does not.
    freedAfter: true,
    proved: {
      windows: proved.includes('windows'),
      macos: proved.includes('macos'),
      linux: proved.includes('linux'),
    },
  };
  const disk = {
    indexDbMB: size(join(work, 'index.db')),
    vectorsMB: size(join(work, model, 'turns.f32')) + size(join(work, model, 'items.f32')),
  };
  out('disk', disk);
  out('limits', limits);
} else {
  throw new Error(`no step ${step}`);
}
process.exit(0);
