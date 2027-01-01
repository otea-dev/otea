// The measurement on a machine with nothing prepared: fetches e5-small from its public source,
// checks its hashes, cuts it, measures today's and the cut one, and compares vectors and results on
// the dev questions with the Windows reference. onnxruntime-node is measured too when ORT_NODE
// names a folder it was installed in.
//   node scripts/measure/search-045/ci.ts --work <folder>
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { arch, cpus, platform, release, totalmem } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

const { values } = parseArgs({ options: { work: { type: 'string', default: 'search-work' } } });
const work = values.work ?? '';
const here = import.meta.dirname;
const data = join(here, 'data');
const models = join(work, 'models');
const source = 'https://huggingface.co/intfloat/multilingual-e5-small/resolve';
const revision = '614241f622f53c4eeff9890bdc4f31cfecc418b3';
const FILES = [
  [
    'model.onnx',
    'onnx/model_qint8_avx512_vnni.onnx',
    'dd476dd0c2514e9b9be83aeb3853fac0763e0bdf4a71645407587d77c48a2d88',
  ],
  [
    'tokenizer.json',
    'onnx/tokenizer.json',
    '0b44a9d7b51c3c62626640cda0e2c2f70fdacdc25bbbd68038369d14ebdf4c39',
  ],
] as const;
// What the cut gave on Windows.
const CUT = {
  'model.onnx': '070cabbb8e7d6adb3dbd129c7157b8ce5558563008ddb7a87e3c6be04062c3b2',
  'model.data': '8f81d0bb40246e4f425baed523ef27cb8dccb0359ed6f585109a0d7603ff71a0',
  'tokenizer.json': '75aa884f39b5a74d250ffd70d7aba0eb75911c611cfe8680e127c7c5e28750d0',
} as const;

const sha = (path: string) => createHash('sha256').update(readFileSync(path)).digest('hex');

console.log(
  `${platform()} ${release()} ${arch()}, ${cpus().length} CPUs ${cpus()[0]?.model}, ${(totalmem() / 2 ** 30).toFixed(0)} GB, node ${process.version}`,
);

const from = join(models, 'e5-small');
mkdirSync(from, { recursive: true });
for (const [name, path, hash] of FILES) {
  const target = join(from, name);
  if (!existsSync(target)) {
    const answer = await fetch(`${source}/${revision}/${path}`);
    if (!answer.ok) throw new Error(`${path}: ${answer.status}`);
    writeFileSync(target, new Uint8Array(await answer.arrayBuffer()));
  }
  if (sha(target) !== hash) throw new Error(`${name} is not the file expected: ${sha(target)}`);
  console.log(`${name} fetched, hash right`);
}

const node = (args: string[]) =>
  execFileSync(process.execPath, args, { stdio: ['ignore', 'inherit', 'inherit'] });
const to = join(models, 'e5-small-es-en');
node([join(here, 'cut.ts'), '--from', from, '--to', to]);
for (const [name, hash] of Object.entries(CUT))
  console.log(`cut ${name}: ${sha(join(to, name)) === hash ? 'the same as' : 'NOT as'} on Windows`);

const names = ['e5-small@today', 'e5-small-es-en@web'];
if (process.env.ORT_NODE) names.push('e5-small@node', 'e5-small-es-en@node');
const measured = join(work, 'measured');
for (const name of names) {
  try {
    node([
      join(here, 'all.ts'),
      ...['--models', models, '--data', data, '--work', measured, '--names', name],
    ]);
  } catch (error) {
    console.log(`${name} could not be measured: ${(error as Error).message.split('\n')[0]}`);
  }
}
// The chosen one's memory while it searches varies from run to run: its search and first indexing
// again, as it is and with a smaller young generation for the process that holds it.
for (const flags of [[], ['--max-semi-space-size=4']]) {
  console.log(`repeated, ${flags[0] ?? 'as it is'}`);
  const step = (what: string) =>
    node([
      '--expose-gc',
      ...flags,
      join(here, 'measure.ts'),
      what,
      ...['--models', models, '--work', measured, '--name', 'e5-small-es-en@web'],
    ]);
  step('index');
  for (let i = 0; i < 3; i++) step('search');
}
for (const name of names) {
  try {
    node([
      join(here, 'quality.ts'),
      ...['--data', data, '--models', models, '--reference', join(data, 'reference-windows.json')],
      // Today's first: the differences are told against it.
      ...['--names', name === names[0] ? name : `${names[0]},${name}`],
    ]);
  } catch (error) {
    console.log(`${name} quality could not be run: ${(error as Error).message.split('\n')[0]}`);
  }
}
