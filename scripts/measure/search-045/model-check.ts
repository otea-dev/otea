// Is each model run as its card says? The card's own cross-lingual example: every query must be
// closest to its own passage (granite's card prints the numbers, 0.887, 0.958 and 0.911 on its
// diagonal, from the full-size weights).
//   node scripts/measure/search-045/model-check.ts
import { loadEmbedder, MODELS } from './embed.ts';
import { MODELS_DIR } from './engine-c.ts';

const queries = [
  'What is the tallest mountain in Japan?',
  'Wer hat das Lied Achy Breaky Heart geschrieben?',
  'ドイツの首都はどこですか？',
  '¿Cuál es la montaña más alta de Japón?',
];
const passages = [
  '富士山は、静岡県と山梨県にまたがる活火山で、標高3776.12 mで日本最高峰の独立峰である。',
  "Achy Breaky Heart is a country song written by Don Von Tress. Originally titled Don't Tell My Heart and performed by The Marcy Brothers in 1991.",
  'Berlin ist die Hauptstadt und ein Land der Bundesrepublik Deutschland. Die Stadt ist mit rund 3,7 Millionen Einwohnern die bevölkerungsreichste Kommune Deutschlands.',
];

for (const name of Object.keys(MODELS)) {
  const embedder = await loadEmbedder(MODELS_DIR, name);
  const held: Float32Array[] = [];
  for (const passage of passages) held.push(await embedder.passage(passage));
  console.log(name);
  for (const query of queries) {
    const vector = await embedder.query(query);
    console.log(
      `  ${held.map((each) => each.reduce((sum, v, i) => sum + v * (vector[i] ?? 0), 0).toFixed(3)).join(' ')}`,
    );
  }
  await embedder.release();
}
process.exit(0);
