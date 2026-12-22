// The speech model on this computer, in a process of its own (voice-local.ts starts it): the same
// models and the same ONNX Runtime WebAssembly as the page's worker (ui/src/voice/runtime.ts), so no
// native package. A process, not a thread of the server: its priority can be lowered on every
// system, ending it gives all its memory back, and a model that hangs is killed without touching the
// server. Audio comes in and words go out, by the pipe to the server only; it writes and prints
// nothing.
import { Worker } from 'node:worker_threads';
import * as ort from 'onnxruntime-web';
import type { FromWorker, ToWorker } from '../../ui/src/voice/protocol.ts';
import { loadModel, type Run } from '../../ui/src/voice/runtime.ts';
import { DownloadError, readModel } from '../../ui/src/voice/store.ts';
import { diskCache } from './voice-models.ts';

const {
  OTEA_VOICE_DIR: dir = '',
  OTEA_VOICE_MJS: mjs = '',
  OTEA_VOICE_WASM: wasm = '',
  OTEA_VOICE_THREADS: threads = '1',
} = process.env;

// A server that is gone (closed, crashed, killed) must not leave a model working and holding its
// memory. A thread of its own watches it: a model at work gives this one's no turn, so the pipe's
// end is not heard until it is done.
new Worker(
  `const { workerData: server } = require('node:worker_threads');
   setInterval(() => {
     try {
       if (process.ppid === server) return void process.kill(server, 0);
     } catch {}
     process.kill(process.pid, 'SIGKILL');
   }, 1000);`,
  { eval: true, workerData: process.ppid },
).unref();

// The smallest model there is (one number in, the same number out).
const NOTHING =
  'CAg6NwoQCgF4EgF5IghJZGVudGl0eRIBZ1oPCgF4EgoKCAgBEgQKAggBYg8KAXkSCgoICAESBAoCCAFCAhAN';

// Starts the runtime by itself: one that cannot load says so before 650 MB are read for it.
async function startRuntime(): Promise<void> {
  ort.env.wasm.wasmPaths = { mjs, wasm };
  ort.env.wasm.numThreads = Number(threads);
  const session = await ort.InferenceSession.create(Buffer.from(NOTHING, 'base64'), {
    executionProviders: ['wasm'],
  });
  await session.release();
}

let run: Run | null = null;
// One thing at a time, in the order asked.
let queue: Promise<void> = Promise.resolve();

const answer = (message: FromWorker) => {
  if (process.connected) process.send?.(message);
};

process.on('message', (data: ToWorker) => {
  queue = queue.then(async () => {
    try {
      if (data.type === 'load') {
        await startRuntime();
        run = await loadModel(data.model, {
          read: (model) => readModel(model, diskCache(dir)),
          threads: Number(threads),
          wasm: { mjs, wasm },
        });
        answer({ type: 'loaded', id: data.id });
      } else {
        if (!run) throw new Error('no model loaded');
        answer({ type: 'text', id: data.id, text: await run(data.audio, data.lang) });
      }
    } catch (error) {
      const message = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
      const code = error instanceof DownloadError ? { code: error.code } : {};
      answer({ type: 'error', id: data.id, message, ...code });
    }
  });
});

// The server is gone: nobody to answer.
process.on('disconnect', () => process.exit(0));
