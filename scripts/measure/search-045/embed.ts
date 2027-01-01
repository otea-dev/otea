// A small multilingual embedding model run by ONNX Runtime's WebAssembly (onnxruntime-web, as the
// product's dictation runs it), on the CPU, two threads at most. Only the model and its
// tokenizer.json are read from the models folder; none of the repository's code is loaded.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as ort from 'onnxruntime-web';
import { tokenizer } from './tokenize.ts';

export type ModelSpec = {
  dir: string;
  pooling: 'mean' | 'cls';
  queryPrefix: string;
  passagePrefix: string;
  // Tokens a piece may take (the model card's sequence length).
  maxTokens: number;
};

export const MODELS: Record<string, ModelSpec> = {
  'e5-small': {
    dir: 'e5-small',
    pooling: 'mean',
    queryPrefix: 'query: ',
    passagePrefix: 'passage: ',
    maxTokens: 512,
  },
  'minilm-l12': {
    dir: 'minilm-l12',
    pooling: 'mean',
    queryPrefix: '',
    passagePrefix: '',
    maxTokens: 128,
  },
  'granite-97m': {
    dir: 'granite-97m',
    pooling: 'cls',
    queryPrefix: '',
    passagePrefix: '',
    maxTokens: 512,
  },
};

// About how many characters a piece holds, well under every model's tokens.
const PIECE = 360;

// A long text in pieces, cut at the ends of sentences or lines.
export function pieces(text: string, size = PIECE): string[] {
  const parts = text.split(/(?<=[.!?\n])\s+/u);
  const out: string[] = [];
  let held = '';
  for (const part of parts) {
    for (let at = 0; at < part.length; at += size) {
      const cut = part.slice(at, at + size);
      if (held !== '' && held.length + cut.length + 1 > size) {
        out.push(held);
        held = '';
      }
      held = held === '' ? cut : `${held} ${cut}`;
    }
  }
  if (held !== '') out.push(held);
  return out.length > 0 ? out : [''];
}

export type Embedder = {
  query(text: string): Promise<Float32Array>;
  passage(text: string): Promise<Float32Array>;
  release(): Promise<void>;
};

export async function loadEmbedder(modelsDir: string, name: string): Promise<Embedder> {
  const spec = MODELS[name];
  if (!spec) throw new Error(`no model ${name}`);
  ort.env.wasm.numThreads = 2;
  const dir = join(modelsDir, spec.dir);
  const encode = tokenizer(JSON.parse(readFileSync(join(dir, 'tokenizer.json'), 'utf8')));
  const session = await ort.InferenceSession.create(readFileSync(join(dir, 'model.onnx')), {
    executionProviders: ['wasm'],
  });
  const run = async (text: string): Promise<Float32Array> => {
    const ids = encode(text, spec.maxTokens);
    const dims = [1, ids.length];
    const tensor = (values: number[]) =>
      new ort.Tensor('int64', BigInt64Array.from(values, BigInt), dims);
    const feeds: Record<string, ort.Tensor> = {
      input_ids: tensor(ids),
      attention_mask: tensor(ids.map(() => 1)),
    };
    if (session.inputNames.includes('token_type_ids'))
      feeds.token_type_ids = tensor(ids.map(() => 0));
    const out = await session.run(feeds);
    const hidden = out[session.outputNames[0] as string] as ort.Tensor;
    const data = hidden.data as Float32Array;
    const size = hidden.dims[2] as number;
    const vector = new Float32Array(size);
    const rows = spec.pooling === 'cls' ? 1 : ids.length;
    for (let row = 0; row < rows; row++)
      for (let i = 0; i < size; i++) vector[i] = (vector[i] ?? 0) + (data[row * size + i] ?? 0);
    const norm = Math.hypot(...vector) || 1;
    return vector.map((value) => value / norm);
  };
  return {
    query: (text) => run(spec.queryPrefix + text),
    passage: (text) => run(spec.passagePrefix + text),
    release: () => session.release(),
  };
}
