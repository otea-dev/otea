// The speech model, in a worker of its own: read from the files already on this device, run by ONNX
// Runtime on the CPU (WebAssembly, served by Otea itself). Audio comes in and words go out; it asks
// nothing of the network but Otea's own runtime files.

import mjsUrl from 'onnxruntime-web/ort-wasm-simd-threaded.mjs?url';
import wasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url';
import type { FromWorker, ToWorker } from './protocol.ts';
import { loadModel, type Run } from './runtime.ts';
import { DownloadError, readModel } from './store.ts';

const scope = self as unknown as {
  postMessage(message: FromWorker): void;
  onmessage: ((event: MessageEvent<ToWorker>) => void) | null;
};

// Without isolation there is no shared memory, so one thread.
const threads = () =>
  self.crossOriginIsolated ? Math.min(8, navigator.hardwareConcurrency || 4) : 1;

let run: Run | null = null;
// One thing at a time, in the order asked.
let queue: Promise<void> = Promise.resolve();

scope.onmessage = ({ data }) => {
  queue = queue.then(async () => {
    try {
      if (data.type === 'load') {
        run = await loadModel(data.model, {
          read: (model) => readModel(model),
          threads: threads(),
          wasm: { mjs: mjsUrl, wasm: wasmUrl },
        });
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
