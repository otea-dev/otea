// The computer's transcriber as `otea serve` runs it: the models in the Otea home, and the model in
// a process of its own (voice-transcriber.ts), started at low priority when something is dictated
// and ended after a while with no use, or when it does not answer in time (ui/src/voice/engine.ts).
import { fork } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { availableParallelism, constants, setPriority } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { type WorkerLike, workerEngine } from '../../ui/src/voice/engine.ts';
import { type ComputerVoice, computerVoice } from './voice-computer.ts';
import { diskModels } from './voice-models.ts';

export interface RuntimeFiles {
  mjs: string;
  wasm: string;
}

// ONNX Runtime's loader and WebAssembly: the ones the built UI already carries for the page, else
// (a checkout with no build) the installed package's.
export function runtimeFiles(uiDir: string): RuntimeFiles | undefined {
  try {
    const assets = join(uiDir, 'assets');
    const names = readdirSync(assets);
    const asset = (end: string) => {
      const name = names.find(
        (each) => /^ort-wasm-simd-threaded-[\w-]+\./.test(each) && each.endsWith(end),
      );
      return name && pathToFileURL(join(assets, name)).href;
    };
    const mjs = asset('.mjs');
    const wasm = asset('.wasm');
    if (mjs && wasm) return { mjs, wasm };
  } catch {
    // no built UI: the package below
  }
  try {
    const { resolve } = createRequire(import.meta.url);
    const installed = (name: string) => pathToFileURL(resolve(`onnxruntime-web/${name}`)).href;
    return {
      mjs: installed('ort-wasm-simd-threaded.mjs'),
      wasm: installed('ort-wasm-simd-threaded.wasm'),
    };
  } catch {
    return undefined;
  }
}

// The process's program: the bundle beside this file (the npm package and the desktop app carry
// one), else the source (a checkout).
function program(): string {
  const built = fileURLToPath(new URL('./voice-transcriber.js', import.meta.url));
  if (existsSync(built)) return built;
  return fileURLToPath(new URL('./voice-transcriber.ts', import.meta.url));
}

// Half the cores, eight at most: the person goes on using the computer.
export const voiceThreads = (cores = availableParallelism()): number =>
  Math.min(8, Math.max(1, Math.ceil(cores / 2)));

// The process as `workerEngine` speaks to it; its id, and the program it runs, for the tests.
export function transcriberProcess(
  dir: string,
  runtime: RuntimeFiles,
  run: string = program(),
): WorkerLike & { pid: number | undefined } {
  const child = fork(run, [], {
    // Nothing it could print is kept: only the pipe to here.
    stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
    serialization: 'advanced',
    execArgv: ['--disable-warning=ExperimentalWarning'],
    // No console window on Windows (`fork` hands it to `spawn`; its types leave it out).
    ...{ windowsHide: true },
    env: {
      ...process.env,
      OTEA_VOICE_DIR: dir,
      OTEA_VOICE_MJS: runtime.mjs,
      OTEA_VOICE_WASM: runtime.wasm,
      OTEA_VOICE_THREADS: String(voiceThreads()),
    },
  });
  try {
    if (child.pid !== undefined) setPriority(child.pid, constants.priority.PRIORITY_BELOW_NORMAL);
  } catch {
    // It runs at the server's priority.
  }
  let ended = false;
  const failed = (message: string) => {
    if (ended) return;
    ended = true;
    worker.onerror?.({ message } as ErrorEvent);
  };
  const worker: WorkerLike & { pid: number | undefined } = {
    pid: child.pid,
    postMessage(message) {
      child.send(message, (error) => error && failed(error.message));
    },
    terminate() {
      ended = true;
      child.kill('SIGKILL');
    },
    onmessage: null,
    onerror: null,
  };
  child.on('message', (data) => worker.onmessage?.({ data } as never));
  child.on('error', (error) => failed(error.message));
  child.on('exit', (code, signal) => failed(`the transcriber ended (${signal ?? code})`));
  return worker;
}

export function localVoice(home: string, uiDir: string): ComputerVoice | undefined {
  const runtime = runtimeFiles(uiDir);
  if (!runtime) return undefined;
  const dir = join(home, 'voice');
  return computerVoice({
    models: diskModels(dir),
    engine: workerEngine(() => transcriberProcess(dir, runtime)),
  });
}
