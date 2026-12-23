// What only the real process, the real disk and the real builds show of dictation on the computer:
// the model's process over a damaged model, hung, left without its server, run from the npm
// package's build and from the desktop app's staged files, and what it leaves behind.
//
// The last case also transcribes with a real model where one is at hand:
// OTEA_VOICE_MODELS=<a voice folder> OTEA_VOICE_WAV=<16 kHz mono speech> npx vitest run <this file>
import { execFile, spawn } from 'node:child_process';
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
// @ts-expect-error: a build script, no types
import { stageVoice } from '../../desktop/scripts/stage-voice.mjs';
// @ts-expect-error: a build script, no types
import { buildCli } from '../../scripts/build-cli.mjs';
import { MODELS } from '../../ui/src/voice/catalog.ts';
import { workerEngine } from '../../ui/src/voice/engine.ts';
import { type RuntimeFiles, runtimeFiles, transcriberProcess } from './voice-local.ts';

const REPO = fileURLToPath(new URL('../..', import.meta.url));
const ORT = join(REPO, 'node_modules', 'onnxruntime-web', 'dist');
const NODE_ARGS = ['--disable-warning=ExperimentalWarning'];
const at = (path: string) => JSON.stringify(pathToFileURL(join(REPO, path)).href);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

let dir: string;
const started: number[] = [];
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'otea-voice-process-'));
});
afterEach(async () => {
  vi.useRealTimers();
  // Only processes a test started, by their ids.
  for (const pid of started.splice(0)) if (alive(pid)) process.kill(pid, 'SIGKILL');
  rmSync(dir, { recursive: true, force: true, maxRetries: 20 });
});

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function gone(pid: number): Promise<boolean> {
  const until = performance.now() + 15_000;
  while (alive(pid) && performance.now() < until) await sleep(50);
  return !alive(pid);
}

const write = (name: string, text: string) => {
  const path = join(dir, name);
  writeFileSync(path, text);
  return path;
};

// The runtime as the built UI carries it: under the names its build gives.
function builtRuntime(root: string): string {
  const assets = join(root, 'ui', 'dist', 'assets');
  mkdirSync(assets, { recursive: true });
  for (const [name, built] of [
    ['ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded-D5tvy2h2.mjs'],
    ['ort-wasm-simd-threaded.wasm', 'ort-wasm-simd-threaded-BjodUpCp.wasm'],
  ] as const) {
    copyFileSync(join(ORT, name), join(assets, built));
  }
  return join(root, 'ui', 'dist');
}

const installed = (): RuntimeFiles => ({
  mjs: pathToFileURL(join(ORT, 'ort-wasm-simd-threaded.mjs')).href,
  wasm: pathToFileURL(join(ORT, 'ort-wasm-simd-threaded.wasm')).href,
});

// A model on this computer with one part that is not the pinned one.
function damaged(voice: string): string {
  const folder = join(voice, ...MODELS.whisper.repo.split('/'), MODELS.whisper.revision);
  mkdirSync(folder, { recursive: true });
  const part = join(folder, `${encodeURIComponent('onnx/encoder_model_quantized.onnx')}.0`);
  writeFileSync(part, 'not the model');
  return part;
}

// The engine `otea serve` runs, over the real process, with the ids of the processes it starts.
function engineOver(voice: string, runtime: RuntimeFiles, program?: string) {
  const pids: number[] = [];
  const engine = workerEngine(() => {
    const worker = transcriberProcess(voice, runtime, program);
    if (worker.pid !== undefined) {
      pids.push(worker.pid);
      started.push(worker.pid);
    }
    return worker;
  });
  return { engine, pids };
}

describe('the model in its own process', () => {
  it('says a damaged part is corrupt, throws it away, and is ended and gone', async () => {
    const part = damaged(dir);
    const { engine, pids } = engineOver(dir, installed());

    await expect(engine.load('whisper')).rejects.toMatchObject({ code: 'corrupt' });

    expect(existsSync(part)).toBe(false);
    expect(await gone(pids[0] as number)).toBe(true);
  });

  it('says it failed, before reading any model, where the runtime cannot load', async () => {
    const part = damaged(dir);
    const nowhere = pathToFileURL(join(dir, 'nowhere')).href;
    const { engine } = engineOver(dir, { mjs: `${nowhere}.mjs`, wasm: `${nowhere}.wasm` });

    await expect(engine.load('whisper')).rejects.toMatchObject({ code: 'failed' });

    expect(existsSync(part)).toBe(true);
    engine.release();
  });

  it('ends one that does not answer', async () => {
    const hung = write('hung.mjs', "process.on('message', () => { for (;;) {} });\n");
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const { engine, pids } = engineOver(dir, installed(), hung);
    const loading = engine.load('whisper').then(
      () => 'loaded',
      (error: { code: string }) => error.code,
    );

    await vi.advanceTimersByTimeAsync(90_000);
    vi.useRealTimers();

    expect(await loading).toBe('stuck');
    expect(await gone(pids[0] as number)).toBe(true);
  });

  it('ends by itself when its server is gone, in the middle of its work too', async () => {
    // The transcriber, then a piece of work that never gives the thread back.
    const busy = write(
      'busy.mjs',
      `await import(${at('src/app/voice-transcriber.ts')});
       process.on('message', () => { for (;;) {} });
       process.send('ready');\n`,
    );
    // It stands for the server. Detached: what ends the child must be the child itself, not what a
    // system does with the children of a process that dies.
    const server = write(
      'server.mjs',
      `import { fork } from 'node:child_process';
       const child = fork(${JSON.stringify(busy)}, [], {
         detached: true,
         windowsHide: true,
         stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
         execArgv: ${JSON.stringify(NODE_ARGS)},
       });
       child.once('message', () => {
         child.send({ type: 'load', id: 1, model: 'whisper' });
         setTimeout(() => console.log(child.pid), 500);
       });\n`,
    );
    const parent = spawn(process.execPath, [...NODE_ARGS, server], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    started.push(parent.pid as number);
    const child = await new Promise<number>((resolve, reject) => {
      parent.stdout.once('data', (data: Buffer) => resolve(Number(data.toString().trim())));
      parent.once('exit', () => reject(new Error('the server ended early')));
    });
    started.push(child);
    expect(alive(child)).toBe(true);

    parent.kill('SIGKILL');

    expect(await gone(child)).toBe(true);
  });
});

describe('the builds that carry it', () => {
  it("runs from the npm package's build, with the runtime under its built names", async () => {
    write('package.json', '{"type":"module"}');
    await buildCli(join(dir, 'dist', 'cli'));
    const runtime = runtimeFiles(builtRuntime(dir)) as RuntimeFiles;
    expect(runtime.wasm).toContain('ort-wasm-simd-threaded-BjodUpCp.wasm');
    const voice = join(dir, 'voice');
    damaged(voice);
    const { engine, pids } = engineOver(
      voice,
      runtime,
      join(dir, 'dist', 'cli', 'voice-transcriber.js'),
    );

    // 'corrupt' comes only once the runtime has loaded.
    await expect(engine.load('whisper')).rejects.toMatchObject({ code: 'corrupt' });
    expect(await gone(pids[0] as number)).toBe(true);
  });

  it("runs from the desktop app's staged files, with no package installed", async () => {
    write('package.json', '{"type":"module"}');
    cpSync(join(REPO, 'src'), join(dir, 'src'), {
      recursive: true,
      filter: (path) => !/\.test\.ts$|[\\/]test-setup\.ts$/.test(path),
    });
    await stageVoice(REPO, dir);
    const ui = builtRuntime(dir);
    const voice = join(dir, 'voice');
    damaged(voice);
    const driver = write(
      'driver.mjs',
      `const { transcriberProcess, runtimeFiles } = await import('./src/app/voice-local.ts');
       const { workerEngine } = await import('./ui/src/voice/engine.ts');
       const engine = workerEngine(() =>
         transcriberProcess(${JSON.stringify(voice)}, runtimeFiles(${JSON.stringify(ui)})));
       console.log(await engine.load('whisper').then(() => 'loaded', (error) => error.code));
       engine.release();\n`,
    );

    const { stdout } = await promisify(execFile)(process.execPath, [...NODE_ARGS, driver], {
      cwd: dir,
      timeout: 40_000,
    });

    expect(stdout.trim()).toBe('corrupt');
  });
});

describe('what the process leaves behind', () => {
  const listing = (folder: string): string[] =>
    existsSync(folder)
      ? readdirSync(folder, { recursive: true, encoding: 'utf8' })
          .map((name) => {
            const made = statSync(join(folder, name));
            return `${name} ${made.isDirectory() ? 'dir' : `${made.size} ${made.mtimeMs}`}`;
          })
          .sort()
      : [];

  async function run(models: string | undefined, wav: string | undefined) {
    const folders = ['home', 'temp', 'work', 'user'].map((name) => {
      const folder = join(dir, name);
      mkdirSync(folder);
      return folder;
    }) as [string, string, string, string];
    const [home, temp, work, user] = folders;
    const voice = models ?? join(home, 'voice');
    const runtime = installed();
    // The audio goes to the real process and, with a model, comes back as words.
    const driver = write(
      'driver.mjs',
      `const { computerVoice } = await import(${at('src/app/voice-computer.ts')});
       const { diskModels } = await import(${at('src/app/voice-models.ts')});
       const { transcriberProcess } = await import(${at('src/app/voice-local.ts')});
       const { workerEngine } = await import(${at('ui/src/voice/engine.ts')});
       const { speech } = await import(${at('src/app/voice-testing.ts')});
       const { readFileSync } = await import('node:fs');
       const [voiceDir, wav] = ${JSON.stringify([voice, wav ?? ''])};
       const engine = workerEngine(() =>
         transcriberProcess(voiceDir, ${JSON.stringify(runtime)}));
       if (wav) {
         const pcm = readFileSync(wav);
         const data = pcm.indexOf('data') + 8;
         const audio = new Float32Array((pcm.length - data) >> 1);
         for (let i = 0; i < audio.length; i++) audio[i] = pcm.readInt16LE(data + i * 2) / 32768;
         const voice = computerVoice({ models: diskModels(voiceDir), engine });
         const id = await voice.open('desk', 'parakeet', 'es');
         for (let at = 0; at < audio.length; at += 16000) {
           voice.hear('desk', id, at, audio.subarray(at, at + 16000));
         }
         const { text } = await voice.end('desk', id, audio.length);
         if (text.split(' ').length < 20) process.exit(3);
         voice.close();
       } else {
         const audio = speech([41, 42, 43]);
         await engine.load('whisper').catch(() => {});
         await engine.transcribe(audio, 'es').catch(() => {});
         engine.release();
       }\n`,
    );
    const before = { folders: [home, temp, work, user].map(listing), models: listing(voice) };

    const { stdout, stderr } = await promisify(execFile)(process.execPath, [...NODE_ARGS, driver], {
      cwd: work,
      timeout: 120_000,
      env: {
        ...process.env,
        OTEA_HOME: home,
        TMP: temp,
        TEMP: temp,
        TMPDIR: temp,
        HOME: user,
        USERPROFILE: user,
      },
    });

    expect({ stdout, stderr }).toEqual({ stdout: '', stderr: '' });
    expect({
      folders: [home, temp, work, user].map(listing),
      models: listing(voice),
    }).toEqual(before);
  }

  it('writes nothing in the Otea home, the temp folder or its own, and prints nothing', async () => {
    await run(undefined, undefined);
  });

  const { OTEA_VOICE_MODELS: models, OTEA_VOICE_WAV: wav } = process.env;
  it.runIf(models && wav)(
    'the same while a real model transcribes speech',
    async () => {
      expect(readFileSync(wav as string).length).toBeGreaterThan(32_000);
      await run(models, wav);
    },
    150_000,
  );
});
