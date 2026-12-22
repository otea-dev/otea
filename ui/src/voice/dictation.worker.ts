// The speech model, in a worker of its own: read from the files already on this device, run by ONNX
// Runtime on the CPU (WebAssembly, served by Otea itself). Audio comes in and words go out; it asks
// nothing of the network but Otea's own runtime files.

import * as ort from 'onnxruntime-web';
import mjsUrl from 'onnxruntime-web/ort-wasm-simd-threaded.mjs?url';
import wasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url';
import { fromUrls } from 'parakeet.js';
import { MODELS, type ModelId } from './catalog.ts';
import type { FromWorker, ToWorker } from './protocol.ts';
import { DownloadError, readModel } from './store.ts';
import { type GenerationConfig, transcribe as whisper } from './whisper.ts';

const scope = self as unknown as {
  postMessage(message: FromWorker): void;
  onmessage: ((event: MessageEvent<ToWorker>) => void) | null;
};

type Run = (audio: Float32Array, lang: 'es' | 'en') => Promise<string>;

// Without isolation there is no shared memory, so one thread.
const threads = () =>
  self.crossOriginIsolated ? Math.min(8, navigator.hardwareConcurrency || 4) : 1;

async function loadParakeet(): Promise<Run> {
  const model = MODELS.parakeet;
  const files = await readModel(model);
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
      cpuThreads: threads(),
    });
    return async (audio) =>
      (await made.transcribe(audio, 16000, { enableProfiling: false })).utterance_text?.trim() ??
      '';
  } finally {
    URL.revokeObjectURL(words);
  }
}

async function loadWhisper(): Promise<Run> {
  const files = await readModel(MODELS.whisper);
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

async function load(id: ModelId): Promise<Run> {
  ort.env.wasm.wasmPaths = { mjs: mjsUrl, wasm: wasmUrl };
  ort.env.wasm.numThreads = threads();
  const run = id === 'parakeet' ? await loadParakeet() : await loadWhisper();
  // One pass over silence: a device that cannot run the model says so now, not mid-sentence.
  await run(new Float32Array(16000), 'es');
  return run;
}

let run: Run | null = null;
// One thing at a time, in the order asked.
let queue: Promise<void> = Promise.resolve();

scope.onmessage = ({ data }) => {
  queue = queue.then(async () => {
    try {
      if (data.type === 'load') {
        run = await load(data.model);
        scope.postMessage({ type: 'loaded', id: data.id });
      } else {
        if (!run) throw new Error('no model loaded');
        scope.postMessage({ type: 'text', id: data.id, text: await run(data.audio, data.lang) });
      }
    } catch (error) {
      const message = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
      const code = error instanceof DownloadError ? { code: error.code } : {};
      scope.postMessage({ type: 'error', id: data.id, message, ...code });
    }
  });
};
