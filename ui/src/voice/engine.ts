// The page's side of the dictation worker. The model runs in a worker so that the page stays alive,
// and every call has a deadline: a model that does not answer is ended by itself (the worker is
// terminated, which frees its memory), and so is one that ran out of memory. The next call starts a
// fresh worker.
//
// The computer's transcriber (computer.ts) is an Engine too, which takes the audio as it comes
// (`listen`) instead of one clip at a time.
import type { ModelId } from './catalog.ts';
import type { Part } from './live.ts';
import type { FromWorker, ToWorker } from './protocol.ts';

// 'corrupt': a part of the model on the device was damaged, and was thrown away. 'unreachable': the
// computer that transcribes did not answer. 'busy': it is taking other dictations. 'taken': another
// window of this device took the dictation over. 'cpu': the processor cannot run the models.
export type EngineFailure =
  'stuck' | 'memory' | 'corrupt' | 'failed' | 'unreachable' | 'busy' | 'taken' | 'cpu';

export class EngineError extends Error {
  readonly code: EngineFailure;
  constructor(code: EngineFailure, message = `dictation model: ${code}`) {
    super(message);
    this.name = 'EngineError';
    this.code = code;
  }
}

// One dictation as the controller drives it: what a LiveSession does (live.ts).
export interface Listening {
  feed(chunk: Float32Array): void;
  // All that was said, once the last of it is written.
  stop(): Promise<string>;
  // What to keep if it breaks.
  firm(): string;
  cancel(): void;
  // After it broke, whether there is audio the transcriber never wrote. Held for another try, where
  // one can get past what broke it: all of it, or only the last ('cut'). Else it is 'gone'. `again`
  // gives the held audio to the transcriber once more and returns all that was said.
  unheard?(): 'all' | 'cut' | 'gone' | null;
  again?(): Promise<string>;
  // While stop() is waited for: whether the transcriber does not answer, so that the words cannot
  // be expected.
  stalled?(): Promise<boolean>;
}

export interface ListeningEvents {
  onText(parts: Part[]): void;
  onError(error: unknown): void;
}

export interface Engine {
  load(model: ModelId): Promise<void>;
  transcribe(audio: Float32Array, lang: 'es' | 'en'): Promise<string>;
  // Ends the worker: the model's memory is given back.
  release(): void;
  // A transcriber that makes the words itself from the audio as it comes. Without it, the
  // controller runs a LiveSession over `transcribe`.
  listen?: ((model: ModelId, lang: 'es' | 'en', events: ListeningEvents) => Listening) | undefined;
}

// A phone loads Parakeet from its cache in about 4 s; these are several times what a slow one needs.
export const LOAD_LIMIT_MS = 90_000;
const RUN_LIMIT_MS = 30_000;
// Per second of audio, past the first limit (a long phrase on a slow device).
const RUN_PER_SECOND_MS = 3_000;

const OUT_OF_MEMORY = /memory|bad_alloc|allocation failed|RangeError|Aborted\(\)/i;

export interface WorkerLike {
  postMessage(message: ToWorker, transfer?: Transferable[]): void;
  terminate(): void;
  // `data` is a FromWorker (Node's MessageEvent, which the computer's process also speaks as, takes
  // no type).
  onmessage: ((event: MessageEvent) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
}

type Call =
  | Omit<Extract<ToWorker, { type: 'load' }>, 'id'>
  | Omit<Extract<ToWorker, { type: 'transcribe' }>, 'id'>;

interface Pending {
  resolve: (message: FromWorker) => void;
  reject: (error: EngineError) => void;
  timer: ReturnType<typeof setTimeout>;
}

export function workerEngine(make: () => WorkerLike): Engine {
  let worker: WorkerLike | null = null;
  let loading: { model: ModelId; done: Promise<void> } | null = null;
  let next = 1;
  const pending = new Map<number, Pending>();

  const end = (error: EngineError) => {
    worker?.terminate();
    worker = null;
    loading = null;
    for (const call of pending.values()) {
      clearTimeout(call.timer);
      call.reject(error);
    }
    pending.clear();
  };

  const failureOf = (message: string) =>
    new EngineError(OUT_OF_MEMORY.test(message) ? 'memory' : 'failed', message);

  const start = (): WorkerLike => {
    if (worker) return worker;
    const made = make();
    made.onmessage = (event) => {
      const data = event.data as FromWorker;
      const call = pending.get(data.id);
      if (!call) return;
      // A worker that failed once is not asked again: its memory goes with it.
      if (data.type === 'error') {
        const damaged = data.code === 'corrupt';
        return end(damaged ? new EngineError('corrupt', data.message) : failureOf(data.message));
      }
      pending.delete(data.id);
      clearTimeout(call.timer);
      call.resolve(data);
    };
    made.onerror = (event) => end(failureOf(event.message ?? 'the dictation worker failed'));
    worker = made;
    return made;
  };

  const call = (message: Call, limit: number, transfer: Transferable[] = []) =>
    new Promise<FromWorker>((resolve, reject) => {
      const id = next++;
      const timer = setTimeout(() => end(new EngineError('stuck')), limit);
      pending.set(id, { resolve, reject, timer });
      try {
        start().postMessage({ ...message, id } as ToWorker, transfer);
      } catch (error) {
        end(failureOf(String(error)));
      }
    });

  return {
    load(model) {
      if (loading?.model === model) return loading.done;
      // Another model: the one in memory goes first.
      if (loading) end(new EngineError('failed', 'another model was asked for'));
      const done = call({ type: 'load', model }, LOAD_LIMIT_MS).then(() => undefined);
      loading = { model, done };
      return done;
    },
    async transcribe(audio, lang) {
      const seconds = audio.length / 16000;
      const limit = RUN_LIMIT_MS + seconds * RUN_PER_SECOND_MS;
      const answer = await call({ type: 'transcribe', audio, lang }, limit, [audio.buffer]);
      return answer.type === 'text' ? answer.text : '';
    },
    release() {
      end(new EngineError('failed', 'released'));
    },
  };
}
