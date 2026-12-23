// Writes ui/src/voice/files.ts: the size and the SHA-256 of every part of every file a dictation
// model downloads, at the revision Otea pins. The browser checks each part as it arrives.
//
//   node scripts/voice-files.mjs <cache folder>
//
// The files are downloaded into the folder (and kept there for the next run), and each whole file
// must have the SHA-256 Hugging Face itself publishes for it (large files) before its parts are
// hashed. Change a revision here, run this, and review the diff.
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const PART = 16 * 1024 * 1024;

const MODELS = [
  {
    id: 'parakeet',
    repo: 'ysdede/parakeet-tdt-0.6b-v3-onnx',
    revision: 'e5356bf6e24bdb7a269536b0e9e7869bc034b893',
    files: ['encoder-model.int8.onnx', 'decoder_joint-model.int8.onnx', 'vocab.txt'],
  },
  {
    id: 'whisper',
    repo: 'onnx-community/whisper-base',
    revision: '27a07b4b52b3a4c5886134bb4320e93e1a4bbc7c',
    files: [
      'onnx/encoder_model_quantized.onnx',
      'onnx/decoder_model_merged_quantized.onnx',
      'vocab.json',
      'generation_config.json',
    ],
  },
];

const cache = process.argv[2];
if (!cache) {
  console.error('usage: node scripts/voice-files.mjs <cache folder>');
  process.exit(2);
}

async function published(model) {
  const response = await fetch(
    `https://huggingface.co/api/models/${model.repo}/tree/${model.revision}?recursive=true`,
  );
  if (!response.ok) throw new Error(`tree of ${model.repo}: ${response.status}`);
  return new Map((await response.json()).map((file) => [file.path, file]));
}

async function hashes(path) {
  const whole = createHash('sha256');
  const parts = [];
  let part = createHash('sha256');
  let inPart = 0;
  let bytes = 0;
  for await (const chunk of createReadStream(path)) {
    whole.update(chunk);
    bytes += chunk.length;
    let at = 0;
    while (at < chunk.length) {
      const take = Math.min(PART - inPart, chunk.length - at);
      part.update(chunk.subarray(at, at + take));
      at += take;
      inPart += take;
      if (inPart === PART) {
        parts.push(part.digest('hex'));
        part = createHash('sha256');
        inPart = 0;
      }
    }
  }
  if (inPart > 0) parts.push(part.digest('hex'));
  return { whole: whole.digest('hex'), bytes, parts };
}

const out = [];
for (const model of MODELS) {
  const tree = await published(model);
  const files = [];
  for (const name of model.files) {
    const known = tree.get(name);
    if (!known) throw new Error(`${model.repo}@${model.revision} has no ${name}`);
    const dir = join(cache, model.id);
    mkdirSync(dir, { recursive: true });
    const path = join(dir, name.split('/').at(-1));
    if (!existsSync(path)) {
      const url = `https://huggingface.co/${model.repo}/resolve/${model.revision}/${name}`;
      console.error(`downloading ${url}`);
      const response = await fetch(url);
      if (!response.ok) throw new Error(`${url}: ${response.status}`);
      await pipeline(Readable.fromWeb(response.body), createWriteStream(path));
    }
    const got = await hashes(path);
    if (got.bytes !== known.size) throw new Error(`${name}: ${got.bytes} bytes, not ${known.size}`);
    if (known.lfs && got.whole !== known.lfs.oid) {
      throw new Error(`${name}: SHA-256 ${got.whole} is not the published ${known.lfs.oid}`);
    }
    files.push({ name, bytes: got.bytes, parts: got.parts });
  }
  out.push({ id: model.id, repo: model.repo, revision: model.revision, files });
}

const body = out
  .map(
    (model) => `  ${model.id}: {
    repo: '${model.repo}',
    revision: '${model.revision}',
    files: [
${model.files
  .map(
    (file) => `      {
        name: '${file.name}',
        bytes: ${file.bytes},
        parts: [
${file.parts.map((hash) => `          '${hash}',`).join('\n')}
        ],
      },`,
  )
  .join('\n')}
    ],
  },`,
  )
  .join('\n');

writeFileSync(
  new URL('../ui/src/voice/files.ts', import.meta.url),
  `// Written by scripts/voice-files.mjs: do not edit by hand.
// The SHA-256 of each part of ${PART} bytes of every file, at the pinned revision.

export const PART = ${PART};

export const FILES = {
${body}
} as const;
`,
);
console.error('wrote ui/src/voice/files.ts');
