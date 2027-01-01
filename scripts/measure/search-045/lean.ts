// The embedder to ship: a model folder (model.onnx and tokenizer.json) and an ONNX Runtime, the
// WebAssembly one by default. Nothing of the file's bytes or of the parsed JSON is held after the
// session is built. The model is e5-small's kind: "query: " and "passage: ", mean pooling.
//   const embedder = await load(folder);   // {query, passage, release}
// The runtime keeps its WebAssembly memory after release(): only ending the process gives all of it
// back, so run this in a process of its own.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type * as Ort from 'onnxruntime-web';
import { tokenizer } from './tokenize.ts';

export type Options = {
  // Another runtime with the same API, as onnxruntime-node.
  ort?: typeof Ort;
  threads?: number;
  queryPrefix?: string;
  passagePrefix?: string;
  pooling?: 'mean' | 'cls';
  maxTokens?: number;
  session?: Ort.InferenceSession.SessionOptions;
};

export type Embedder = {
  query(text: string): Promise<Float32Array>;
  passage(text: string): Promise<Float32Array>;
  release(): Promise<void>;
};

export async function load(folder: string, options: Options = {}): Promise<Embedder> {
  const ort = options.ort ?? (await import('onnxruntime-web'));
  const threads = options.threads ?? 2;
  const {
    queryPrefix = 'query: ',
    passagePrefix = 'passage: ',
    pooling = 'mean',
    maxTokens = 512,
  } = options;
  const native = options.ort !== undefined;
  if (!native) ort.env.wasm.numThreads = threads;
  // In a function of its own, so the parsed JSON is garbage once the table is built.
  const encode = (() =>
    tokenizer(JSON.parse(readFileSync(join(folder, 'tokenizer.json'), 'utf8'))))();
  const model = join(folder, 'model.onnx');
  const session = await ort.InferenceSession.create(
    // The native runtime reads the file itself; the WebAssembly one takes the bytes.
    (native ? model : readFileSync(model)) as string,
    {
      executionProviders: [native ? 'cpu' : 'wasm'],
      // The arena and the memory pattern keep buffers that one short text at a time has no use for.
      enableCpuMemArena: false,
      enableMemPattern: false,
      // Weights kept beside the model (cut.ts makes them so) are read straight into place.
      ...(!native && existsSync(join(folder, 'model.data'))
        ? {
            externalData: [{ path: 'model.data', data: readFileSync(join(folder, 'model.data')) }],
          }
        : {}),
      ...(native ? { intraOpNumThreads: threads, interOpNumThreads: 1 } : {}),
      ...options.session,
    },
  );
  const run = async (text: string): Promise<Float32Array> => {
    const ids = encode(text, maxTokens);
    const tensor = (values: number[]) =>
      new ort.Tensor('int64', BigInt64Array.from(values, BigInt), [1, ids.length]);
    const feeds: Record<string, Ort.Tensor> = {
      input_ids: tensor(ids),
      attention_mask: tensor(ids.map(() => 1)),
    };
    if (session.inputNames.includes('token_type_ids'))
      feeds.token_type_ids = tensor(ids.map(() => 0));
    const out = await session.run(feeds);
    const hidden = out[session.outputNames[0] as string] as Ort.Tensor;
    const data = hidden.data as Float32Array;
    const size = hidden.dims[2] as number;
    const vector = new Float32Array(size);
    const rows = pooling === 'cls' ? 1 : ids.length;
    for (let row = 0; row < rows; row++)
      for (let i = 0; i < size; i++) vector[i] = (vector[i] ?? 0) + (data[row * size + i] ?? 0);
    const norm = Math.hypot(...vector) || 1;
    return vector.map((value) => value / norm);
  };
  return {
    query: (text) => run(queryPrefix + text),
    passage: (text) => run(passagePrefix + text),
    release: () => session.release(),
  };
}
