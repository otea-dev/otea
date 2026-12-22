// The speech model itself, run by ONNX Runtime on the CPU (WebAssembly): the same code in the
// page's worker (dictation.worker.ts) and in the computer's transcriber (src/app/voice-transcriber.ts).
// Where its files come from and how many threads it takes are the caller's.
import * as ort from 'onnxruntime-web';
import { fromUrls } from 'parakeet.js';
import { MODELS, type Model, type ModelId } from './catalog.ts';
import { type GenerationConfig, transcribe as whisper } from './whisper.ts';

export type Run = (audio: Float32Array, lang: 'es' | 'en') => Promise<string>;

export interface RuntimeOptions {
  // Every file of the model by name, checked (store.ts readModel).
  read(model: Model): Promise<Record<string, Uint8Array<ArrayBuffer>>>;
  threads: number;
  // Where ONNX Runtime's loader and its WebAssembly are.
  wasm: { mjs: string; wasm: string };
}

async function loadParakeet({ read, threads }: RuntimeOptions): Promise<Run> {
  const model = MODELS.parakeet;
  const files = await read(model);
  const [encoder, decoder, vocab] = model.files.map((f) => files[f.name]);
  const words = URL.createObjectURL(new Blob([vocab as Uint8Array<ArrayBuffer>]));
  try {
    const made = await fromUrls({
      // ONNX Runtime takes the bytes where it takes a URL: no second copy through a blob.
      encoderUrl: encoder as unknown as string,
      decoderUrl: decoder as unknown as string,
      tokenizerUrl: words,
      backend: 'wasm',
      preprocessorBackend: 'js',
      cpuThreads: threads,
    });
    return async (audio) =>
      (await made.transcribe(audio, 16000, { enableProfiling: false })).utterance_text?.trim() ??
      '';
  } finally {
    URL.revokeObjectURL(words);
  }
}

async function loadWhisper({ read }: RuntimeOptions): Promise<Run> {
  const files = await read(MODELS.whisper);
  const bytes = (name: string) => files[name] as Uint8Array<ArrayBuffer>;
  const text = (name: string) => new TextDecoder().decode(bytes(name));
  const session = (name: string) =>
    ort.InferenceSession.create(bytes(name), { executionProviders: ['wasm'] });
  const words: string[] = [];
  const vocabulary = JSON.parse(text('vocab.json')) as Record<string, number>;
  for (const [word, id] of Object.entries(vocabulary)) words[id] = word;
  const loaded = {
    Tensor: ort.Tensor as unknown as Parameters<typeof whisper>[0]['Tensor'],
    encoder: await session('onnx/encoder_model_quantized.onnx'),
    decoder: await session('onnx/decoder_model_merged_quantized.onnx'),
    config: JSON.parse(text('generation_config.json')) as GenerationConfig,
    words,
  };
  return (audio, lang) => whisper(loaded, audio, lang);
}

export async function loadModel(id: ModelId, options: RuntimeOptions): Promise<Run> {
  ort.env.wasm.wasmPaths = options.wasm;
  ort.env.wasm.numThreads = options.threads;
  const run = id === 'parakeet' ? await loadParakeet(options) : await loadWhisper(options);
  // One pass over silence: a device that cannot run the model says so now, not mid-sentence.
  await run(new Float32Array(16000), 'es');
  return run;
}
