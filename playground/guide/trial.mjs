// Proves the guide for agents: a small model that has only the guide is asked for a diagram, and then
// for one change to one, five times each and in each language. Every answer is read by Otea's own
// parser and by the page's, and what it kept of the file it was given is counted.
//
//   node playground/guide/trial.mjs <out dir> [en|es] [runs]
//
// It runs the `claude` command with no tools, none of this machine's instructions and an empty folder.
import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { compareDiagrams, readDiagramDoc } from '../../src/core/diagram.ts';
import { readDiagram } from '../format/diagram.ts';

const here = dirname(fileURLToPath(import.meta.url));
const [outDir, only, times = '5'] = process.argv.slice(2);
if (!outDir) throw new Error('usage: trial.mjs <out dir> [en|es] [runs]');
const out = resolve(outDir);
mkdirSync(out, { recursive: true });
const empty = mkdtempSync(join(tmpdir(), 'guide-trial-'));
const MODEL = 'haiku';

const KINDS =
  'client person phone service worker schedule store queue files external ai security'.split(' ');

const ASK = {
  en: {
    make: 'Draw how an online order is paid: the shopper pays on the store’s website, an orders service asks the bank to charge, the order is saved in a database, and a worker takes it from a queue and emails the receipt. Put the store’s own parts in a zone. Answer with the file.',
    change:
      'This is my diagram, orders.diagram.json. Change one thing: rename «Bank» to «Payment gateway», and put a retry queue between Payments and it. Answer with the file.',
  },
  es: {
    make: 'Dibuja cómo se cobra un pedido en línea: quien compra paga en la web de la tienda, un servicio de pedidos le pide al banco que cobre, el pedido se guarda en una base de datos, y un proceso lo toma de una cola y envía el recibo por correo. Pon las partes propias de la tienda en una zona. Responde con el archivo.',
    change:
      'Este es mi diagrama, pedidos.diagram.json. Cambia una cosa: la caja «Banco» ahora se llama «Pasarela de pagos», y pon una cola de reintentos entre Cobros y ella. Responde con el archivo.',
  },
};

// The diagram each change starts from, as a person would have it after arranging it: ids an agent
// would be tempted to rewrite, and where each box was put.
const given = (lang) => {
  const en = lang === 'en';
  const box = (id, label, kind, zone) => ({ id, label, kind, ...(zone ? { zone } : {}) });
  const arrow = (id, from, to, label) => ({ id, from, to, ...(label ? { label } : {}) });
  return {
    format: 1,
    title: en ? 'Paying an order' : 'Cobro de un pedido',
    zones: [{ id: 'z1', label: en ? 'The store' : 'La tienda' }],
    nodes: [
      box('n1', en ? 'Shopper' : 'Quien compra', 'person'),
      box('n2', en ? 'Website' : 'Web', 'client', 'z1'),
      box('n3', en ? 'Orders' : 'Pedidos', 'service', 'z1'),
      box('n4', en ? 'Payments' : 'Cobros', 'service', 'z1'),
      box('n5', en ? 'Bank' : 'Banco', 'external'),
      box('n6', en ? 'Order records' : 'Base de pedidos', 'store', 'z1'),
    ],
    edges: [
      arrow('e1', 'n1', 'n2', en ? 'buys' : 'compra'),
      arrow('e2', 'n2', 'n3'),
      arrow('e3', 'n3', 'n4', en ? 'charge' : 'cobrar'),
      arrow('e4', 'n4', 'n5', en ? 'checks' : 'valida'),
      arrow('e5', 'n3', 'n6', en ? 'saves' : 'guarda'),
    ],
    positions: {
      n1: { x: 0, y: 130 },
      n2: { x: 288, y: 130 },
      n3: { x: 576, y: 130 },
      n4: { x: 864, y: 40 },
      n5: { x: 1180, y: 40 },
      n6: { x: 864, y: 230 },
    },
  };
};

const ask = (prompt) =>
  new Promise((done, fail) => {
    const child = execFile(
      'claude',
      [
        '-p',
        '--model',
        MODEL,
        '--safe-mode',
        '--tools',
        '',
        '--no-session-persistence',
        '--system-prompt',
        'You are a helpful assistant.',
        '--output-format',
        'json',
      ],
      { cwd: empty, maxBuffer: 8e6, timeout: 240_000 },
      (error, stdout) => (error ? fail(error) : done(JSON.parse(stdout))),
    );
    child.stdin.end(prompt);
  });

// The file in an answer: its fenced block, or the answer itself.
const fileIn = (text) => /```(?:json)?\s*\n([\s\S]*?)```/.exec(text)?.[1] ?? text;

// What both programs make of it, and what of the closed lists it left.
function read(source) {
  const otea = readDiagramDoc(source, 'x.diagram.json');
  const page = readDiagram(source);
  if (!otea.ok) return { otea: otea.why, page: page.ok ? 'ok' : page.why };
  const raw = JSON.parse(source);
  const ids = [...(raw.zones ?? []), ...raw.nodes].map((n) => n.id);
  return {
    otea: 'ok',
    page: page.ok ? 'ok' : page.why,
    boxes: otea.doc.nodes.length,
    arrows: otea.doc.edges.length,
    zones: otea.doc.zones.length,
    looksDropped: otea.doc.looksDropped?.length ?? 0,
    unknownKinds: otea.doc.nodes.filter((n) => n.kind && !KINDS.includes(n.kind)).length,
    renamedByPage: page.ok
      ? ids.filter((id) => !page.diagram.nodes.concat(page.diagram.zones).some((n) => n.id === id))
          .length
      : ids.length,
  };
}

function kept(before, source) {
  const after = JSON.parse(source);
  const doc = readDiagramDoc(source, 'x.diagram.json').doc;
  const was = readDiagramDoc(JSON.stringify(before), 'x.diagram.json').doc;
  const same = (list, key) => list.filter((a) => (after[key] ?? []).some((b) => b.id === a.id));
  // The arrow from Payments to the bank is the one the change may replace.
  const stay = before.edges.filter((e) => e.id !== 'e4');
  return {
    boxIds: `${same(before.nodes, 'nodes').length}/${before.nodes.length}`,
    zoneIds: `${same(before.zones, 'zones').length}/${before.zones.length}`,
    arrowIds: `${same(stay, 'edges').length}/${stay.length}`,
    places: `${before.nodes.filter((n) => isDeepStrictEqual(after.positions?.[n.id], before.positions[n.id])).length}/${before.nodes.length}`,
    newBoxPlaced: Object.keys(after.positions ?? {}).filter((id) => !before.positions[id]).length,
    changes: compareDiagrams(was, doc).map((c) => `${c.change} ${c.what} ${c.id}`),
  };
}

const results = [];
for (const lang of only ? [only] : ['en', 'es']) {
  const guide = readFileSync(join(here, `guide.${lang}.md`), 'utf8');
  const before = given(lang);
  writeFileSync(join(out, `${lang}-given.diagram.json`), `${JSON.stringify(before, null, 2)}\n`);
  for (const task of ['make', 'change']) {
    const extra =
      task === 'change' ? `\n\n\`\`\`json\n${JSON.stringify(before, null, 2)}\n\`\`\`` : '';
    const prompt = `${guide}\n---\n\n${ASK[lang][task]}${extra}\n`;
    writeFileSync(join(out, `${lang}-${task}-prompt.txt`), prompt);
    const runs = await Promise.all(
      Array.from({ length: Number(times) }, async (_, i) => {
        const answer = await ask(prompt);
        const name = `${lang}-${task}-${i + 1}`;
        writeFileSync(join(out, `${name}-answer.md`), answer.result);
        const source = fileIn(answer.result);
        writeFileSync(join(out, `${name}.diagram.json`), source);
        const got = read(source);
        return {
          run: name,
          model: Object.keys(answer.modelUsage ?? {}).join(', '),
          ...got,
          ...(task === 'change' && got.otea === 'ok' ? { kept: kept(before, source) } : {}),
        };
      }),
    );
    results.push(...runs);
    for (const r of runs) console.log(JSON.stringify(r));
  }
}
writeFileSync(join(out, 'results.json'), `${JSON.stringify(results, null, 2)}\n`);
