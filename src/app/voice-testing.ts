// For the tests of dictation on the computer: "speech" whose words can be read back from the audio
// alone, and a transcriber that reads them. A word is a burst of a square wave whose height is its
// number, so a piece of audio lost, doubled or out of order shows in the text.
import type { ModelId } from '../../ui/src/voice/catalog.ts';
import type { Engine, WorkerLike } from '../../ui/src/voice/engine.ts';
import type { VoiceModels } from './voice-computer.ts';

const RATE = 16000;
const FRAME = 320;

const silence = (seconds: number) => new Float32Array(Math.round(seconds * RATE));

function burst(word: number): Float32Array {
  const out = new Float32Array(0.3 * RATE);
  for (let i = 0; i < out.length; i++) out[i] = (i % 2 === 0 ? word : -word) / 100;
  return out;
}

function joined(pieces: Float32Array[]): Float32Array {
  const out = new Float32Array(pieces.reduce((sum, piece) => sum + piece.length, 0));
  let at = 0;
  for (const piece of pieces) {
    out.set(piece, at);
    at += piece.length;
  }
  return out;
}

// Phrases of words numbered 10 to 90, a pause after each phrase.
export function speech(...phrases: number[][]): Float32Array {
  return joined([
    silence(0.5),
    ...phrases.flatMap((words) => [
      ...words.flatMap((word) => [burst(word), silence(0.1)]),
      silence(0.9),
    ]),
  ]);
}

export const said = (...words: number[]): string => words.map((n) => `palabra${n}`).join(' ');

export function wordsHeard(audio: Float32Array): string {
  const words: number[] = [];
  let run: number[] = [];
  const close = () => {
    // Under 100 ms is the cut edge of a word, not a word.
    if (run.length >= 5) {
      const middle = [...run].sort((a, b) => a - b)[run.length >> 1] ?? 0;
      words.push(Math.round(middle * 100));
    }
    run = [];
  };
  for (let at = 0; at + FRAME <= audio.length; at += FRAME) {
    let sum = 0;
    for (let i = at; i < at + FRAME; i++) sum += (audio[i] ?? 0) ** 2;
    const rms = Math.sqrt(sum / FRAME);
    if (rms > 0.05) run.push(rms);
    else close();
  }
  close();
  return said(...words);
}

export interface FakeEngine extends Engine {
  loaded: ModelId[];
  released: number;
}

export function fakeEngine(): FakeEngine {
  const made: FakeEngine = {
    loaded: [],
    released: 0,
    load: async (model) => {
      made.loaded.push(model);
    },
    transcribe: async (audio) => wordsHeard(audio),
    release: () => {
      made.released++;
    },
  };
  return made;
}

// A transcriber's worker, for the real `workerEngine` over it (which ends it, and what it was doing,
// when another model is asked for). `hold()` keeps the answers to audio until the call it returns.
export function fakeWorker() {
  const made = {
    loads: [] as ModelId[],
    ended: 0,
    held: null as Promise<void> | null,
    hold(): () => void {
      let free = () => {};
      made.held = new Promise<void>((resolve) => {
        free = resolve;
      });
      return () => {
        made.held = null;
        free();
      };
    },
    make(): WorkerLike {
      let gone = false;
      const worker: WorkerLike = {
        onmessage: null,
        onerror: null,
        terminate() {
          gone = true;
          made.ended++;
        },
        postMessage(message) {
          const answer = (data: unknown) => {
            if (!gone) worker.onmessage?.({ data } as never);
          };
          if (message.type === 'load') {
            made.loads.push(message.model);
            queueMicrotask(() => answer({ type: 'loaded', id: message.id }));
            return;
          }
          const text = wordsHeard(message.audio);
          void (made.held ?? Promise.resolve()).then(() =>
            answer({ type: 'text', id: message.id, text }),
          );
        },
      };
      return worker;
    },
  };
  return made;
}

// The models as if the computer had them.
export function fakeModels(complete = true): VoiceModels {
  let there = complete;
  return {
    held: async () => ({ bytes: there ? 100 : 0, total: 100, complete: there }),
    download: async (_model, options) => {
      options.onProgress?.(100, 100);
      there = true;
    },
    remove: async () => {
      there = false;
    },
  };
}
