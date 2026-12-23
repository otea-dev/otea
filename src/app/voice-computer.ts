// Dictation transcribed on this computer for the person's desk and paired phones: the models it has,
// and the dictations going on. Audio arrives in pieces (src/server/voice-api.ts) and goes through
// the page's own live session (ui/src/voice/live.ts), which holds only what is not written firm yet;
// the model runs in a process of its own (voice-transcriber.ts). The audio and the words are kept in
// memory only, for as long as they are needed: nothing of them is written, logged or sent on.
//
// Limits: one dictation per device, two devices at once (the model takes one clip at a time, so at
// most one waits), audio no faster than a few times speech, half an hour each. One nothing arrives
// for is ended. While one is under way the model in memory stays, and a second device dictates with
// it, whichever it chose. A new window of a device takes its dictation over, and the old one is told.
// The model is given back after a while with no use.
import { randomUUID } from 'node:crypto';
import type { ModelId } from '../../ui/src/voice/catalog.ts';
import { type Engine, EngineError, type EngineFailure } from '../../ui/src/voice/engine.ts';
import { LiveSession, type Part, RATE } from '../../ui/src/voice/live.ts';
import { hasSimd } from '../../ui/src/voice/simd.ts';
import { DownloadError, type Held } from '../../ui/src/voice/store.ts';
import type { ComputerView, Ended, Heard } from '../../ui/src/voice/wire.ts';

export interface VoiceModels {
  held(model: ModelId): Promise<Held>;
  download(
    model: ModelId,
    options: { signal?: AbortSignal; onProgress?: (loaded: number, total: number) => void },
  ): Promise<void>;
  remove(model: ModelId): Promise<void>;
}

export type VoiceRefusal =
  | 'voice_no_session'
  // Another window of the same device took the dictation over.
  | 'voice_taken'
  | 'voice_gap'
  | 'voice_busy'
  | 'voice_rate'
  | 'voice_too_long'
  | 'voice_model_missing';

export class VoiceRefused extends Error {
  readonly code: VoiceRefusal;
  // With a gap: the samples the computer has.
  readonly received: number | undefined;
  constructor(code: VoiceRefusal, received?: number) {
    super(code);
    this.code = code;
    this.received = received;
  }
}

// The page that asks (the same for all its dictations of one tap), and whether it asks again after
// the computer lost the one it had: that takes no other window's dictation.
export interface Window {
  page: string;
  again: boolean;
}

export interface ComputerVoice {
  view(): Promise<Omit<ComputerView, 'deletable'>>;
  // Loads the model, or says why it could not. While another is dictating with a different one, that
  // one stays and is used.
  load(model: ModelId): Promise<EngineFailure | undefined>;
  // Starts a download, which goes on by itself: the person's yes was given.
  download(model: ModelId): void;
  stop(model: ModelId): void;
  remove(model: ModelId): Promise<void>;
  // `owner` is the desk or one paired device: a dictation is its own.
  open(owner: string, model: ModelId, lang: 'es' | 'en', from?: Window): Promise<string>;
  hear(owner: string, id: string, at: number, samples: Float32Array): Heard;
  // Once the words being worked out are there, or after `limit`: what `hear` said, as it is then.
  words(owner: string, id: string, limit: number): Promise<Heard>;
  end(owner: string, id: string, at: number): Promise<Ended>;
  cancel(owner: string, id: string): void;
  // A revoked device: its dictation and audio go at once.
  forget(owner: string): void;
  close(): void;
}

export interface ComputerOptions {
  models: VoiceModels;
  engine: Engine;
  now?: () => number;
  // Whether this processor can run the models.
  simd?: () => boolean;
}

const MODEL_IDS: readonly ModelId[] = ['parakeet', 'whisper'];
// Nothing arrived for this long: the phone slept, closed or lost the network.
const SILENT_MS = 15_000;
// The words of an ended dictation, for a page that did not get the answer.
const ENDED_KEPT_MS = 60_000;
// With no dictation, the model's memory is given back.
const IDLE_RELEASE_MS = 3 * 60_000;
const SWEEP_MS = 2_000;
// How long a window is still told its dictation was taken over.
const TAKEN_KEPT_MS = 10 * 60_000;
const AT_ONCE = 2;
const LONGEST = 30 * 60 * RATE;
// Audio a device may send ahead (a backlog after a cut), and how fast that room comes back.
const AHEAD = 120 * RATE;
const PER_SECOND = 4 * RATE;
const OPENS_PER_MINUTE = 30;

interface Dictation {
  id: string;
  owner: string;
  page: string | undefined;
  model: ModelId;
  // Dropped before its words were all written: what it has is not the whole of it.
  dropped: VoiceRefusal | undefined;
  // Told of new words or a failure.
  waiting: (() => void)[];
  // A clip of its audio is at the model.
  working: number;
  live: LiveSession;
  received: number;
  parts: Part[];
  error: EngineFailure | undefined;
  lastAt: number;
  // Set once the page said it ended; `done` once its words are written.
  ended: Promise<Ended> | undefined;
  done: boolean;
}

interface Budget {
  room: number;
  at: number;
  opens: number[];
}

const codeOf = (error: unknown): EngineFailure =>
  error instanceof EngineError ? error.code : 'failed';

export function computerVoice({
  models,
  engine,
  now = Date.now,
  simd = hasSimd,
}: ComputerOptions): ComputerVoice {
  const sessions = new Map<string, Dictation>();
  const budgets = new Map<string, Budget>();
  const downloading = new Map<
    ModelId,
    { loaded: number; total: number; abort: AbortController; done: Promise<void> }
  >();
  const failed: ComputerView['failed'] = {};
  let sweeping: ReturnType<typeof setInterval> | undefined;
  let releasing: ReturnType<typeof setTimeout> | undefined;
  let closed = false;

  const taken = new Map<string, { owner: string; at: number }>();

  const unfinished = () => [...sessions.values()].filter((each) => !each.done);
  const busy = () => unfinished().length > 0;

  const tell = (dictation: Dictation) => {
    for (const resolve of dictation.waiting.splice(0)) resolve();
  };

  const releaseWhenIdle = () => {
    clearTimeout(releasing);
    if (closed || busy()) return;
    releasing = setTimeout(() => engine.release(), IDLE_RELEASE_MS);
    releasing.unref?.();
  };

  const drop = (dictation: Dictation, why: VoiceRefusal = 'voice_no_session') => {
    if (!dictation.done) dictation.dropped = why;
    dictation.live.cancel();
    tell(dictation);
    sessions.delete(dictation.id);
    if (sessions.size === 0) {
      clearInterval(sweeping);
      sweeping = undefined;
    }
    // One already ended started the count then: forgetting its words does not restart it.
    if (!dictation.done) releaseWhenIdle();
  };

  const sweep = () => {
    for (const each of sessions.values()) {
      const idle = now() - each.lastAt;
      // While its last words are being written it is not silent: the model has its own time limit.
      if (each.ended ? each.done && idle > ENDED_KEPT_MS : idle > SILENT_MS) drop(each);
    }
  };

  const budgetOf = (owner: string): Budget => {
    let budget = budgets.get(owner);
    if (!budget) {
      budget = { room: AHEAD, at: now(), opens: [] };
      budgets.set(owner, budget);
    }
    return budget;
  };

  const find = (owner: string, id: string): Dictation => {
    sweep();
    if (taken.get(id)?.owner === owner) throw new VoiceRefused('voice_taken');
    const dictation = sessions.get(id);
    if (!dictation || dictation.owner !== owner) throw new VoiceRefused('voice_no_session');
    return dictation;
  };

  const stop = (model: ModelId) => downloading.get(model)?.abort.abort();

  const heard = (dictation: Dictation): Heard => ({
    received: dictation.received,
    from: dictation.live.pendingFrom(),
    parts: dictation.parts,
    ...(dictation.error ? { error: dictation.error } : {}),
  });

  return {
    async view() {
      const [parakeet, whisper] = await Promise.all(MODEL_IDS.map((model) => models.held(model)));
      return {
        models: { parakeet: parakeet as Held, whisper: whisper as Held },
        downloading: Object.fromEntries(
          [...downloading].map(([model, { loaded, total }]) => [model, { loaded, total }]),
        ),
        failed: { ...failed },
        ...(simd() ? {} : { cpu: false as const }),
      };
    },

    async load(model) {
      const { complete } = await models.held(model);
      // Loading another would end what the model in memory is doing for someone.
      if (unfinished().some((each) => each.model !== model)) return undefined;
      if (!complete) throw new VoiceRefused('voice_model_missing');
      clearTimeout(releasing);
      try {
        await engine.load(model);
        return undefined;
      } catch (error) {
        return codeOf(error);
      } finally {
        releaseWhenIdle();
      }
    },

    download(model) {
      if (closed || !simd() || downloading.has(model)) return;
      const abort = new AbortController();
      const going = { loaded: 0, total: 0, abort, done: Promise.resolve() };
      downloading.set(model, going);
      delete failed[model];
      going.done = models
        .download(model, {
          signal: abort.signal,
          onProgress: (loaded, total) => Object.assign(going, { loaded, total }),
        })
        .catch((error: unknown) => {
          if (!abort.signal.aborted) {
            failed[model] = error instanceof DownloadError ? error.code : 'network';
          }
        })
        .finally(() => downloading.delete(model));
    },

    stop,

    async remove(model) {
      const going = downloading.get(model)?.done;
      stop(model);
      // A download that was stopped may still be keeping a part: it ends first.
      await going;
      delete failed[model];
      await models.remove(model);
      // A dictation under way goes on with what is in memory, which goes once nobody dictates.
      if (!busy()) engine.release();
    },

    async open(owner, asked, lang, from) {
      const { complete } = await models.held(asked);
      // Nothing is awaited from here on: two that open together see each other.
      sweep();
      const budget = budgetOf(owner);
      budget.opens = budget.opens.filter((at) => now() - at < 60_000);
      if (budget.opens.length >= OPENS_PER_MINUTE) throw new VoiceRefused('voice_rate');
      // A device's own unfinished one is replaced; one already writing its last words finishes.
      const own = unfinished().filter((each) => each.owner === owner && !each.ended);
      // Asking again for a lost dictation is no tap: it takes no other window's.
      if (from?.again && own.some((each) => each.page !== from.page)) {
        throw new VoiceRefused('voice_taken');
      }
      const staying = unfinished().filter((each) => !own.includes(each));
      if (staying.filter((each) => each.owner !== owner).length >= AT_ONCE) {
        throw new VoiceRefused('voice_busy');
      }
      // The model in memory is the one in use, whichever this one chose.
      const model = staying[0]?.model ?? asked;
      if (!complete && model === asked) throw new VoiceRefused('voice_model_missing');
      budget.opens.push(now());
      for (const [id, each] of taken) if (now() - each.at > TAKEN_KEPT_MS) taken.delete(id);
      for (const each of own) {
        if (each.page !== undefined && each.page === from?.page) drop(each);
        else {
          taken.set(each.id, { owner, at: now() });
          drop(each, 'voice_taken');
        }
      }
      clearTimeout(releasing);
      const dictation: Dictation = {
        id: randomUUID(),
        owner,
        page: from?.page,
        model,
        dropped: undefined,
        waiting: [],
        working: 0,
        received: 0,
        parts: [],
        error: undefined,
        lastAt: now(),
        ended: undefined,
        done: false,
        live: new LiveSession({
          eager: true,
          transcribe: async (clip) => {
            dictation.working++;
            try {
              await engine.load(model);
              return await engine.transcribe(clip, lang);
            } finally {
              dictation.working--;
            }
          },
          onText: (parts) => {
            dictation.parts = parts;
            tell(dictation);
          },
          onError: (error) => {
            dictation.error = codeOf(error);
            tell(dictation);
          },
        }),
      };
      sessions.set(dictation.id, dictation);
      sweeping ??= setInterval(sweep, SWEEP_MS);
      sweeping.unref?.();
      // Loaded while the person already speaks; a failure is said with the next piece.
      engine.load(model).catch((error: unknown) => {
        dictation.error = codeOf(error);
      });
      return dictation.id;
    },

    hear(owner, id, at, samples) {
      const dictation = find(owner, id);
      if (dictation.ended) throw new VoiceRefused('voice_no_session');
      if (at > dictation.received) throw new VoiceRefused('voice_gap', dictation.received);
      // A piece sent again (its answer was lost) is taken once.
      const fresh = samples.subarray(Math.min(samples.length, dictation.received - at));
      const budget = budgetOf(owner);
      const since = (now() - budget.at) / 1000;
      budget.room = Math.min(AHEAD, budget.room + Math.max(0, since) * PER_SECOND);
      budget.at = now();
      if (fresh.length > budget.room) throw new VoiceRefused('voice_rate');
      if (dictation.received + fresh.length > LONGEST) throw new VoiceRefused('voice_too_long');
      budget.room -= fresh.length;
      dictation.lastAt = now();
      if (fresh.length > 0) {
        dictation.live.feed(fresh);
        dictation.received += fresh.length;
      }
      return heard(dictation);
    },

    async words(owner, id, limit) {
      const dictation = find(owner, id);
      if (dictation.working > 0) {
        let timer: ReturnType<typeof setTimeout> | undefined;
        await new Promise<void>((resolve) => {
          timer = setTimeout(resolve, limit);
          dictation.waiting.push(resolve);
        });
        clearTimeout(timer);
      }
      // Gone or taken meanwhile: said, as any later piece would be told.
      return heard(find(owner, id));
    },

    end(owner, id, at) {
      const dictation = find(owner, id);
      if (at > dictation.received) {
        return Promise.reject(new VoiceRefused('voice_gap', dictation.received));
      }
      dictation.ended ??= dictation.live
        .stop()
        .then(
          (text): Ended => ({ text }),
          (error: unknown): Ended => ({ text: dictation.live.firm(), error: codeOf(error) }),
        )
        .finally(() => {
          // The audio goes now; the words stay a moment, for a page that asks again.
          dictation.live.cancel();
          dictation.done = true;
          dictation.lastAt = now();
          releaseWhenIdle();
        });
      // Dropped while it was being written: what came out is not the whole, so it is not the answer.
      return dictation.ended.then((result) => {
        if (dictation.dropped) throw new VoiceRefused(dictation.dropped);
        return result;
      });
    },

    cancel(owner, id) {
      drop(find(owner, id));
    },

    forget(owner) {
      for (const each of sessions.values()) if (each.owner === owner) drop(each);
    },

    close() {
      closed = true;
      for (const { abort } of downloading.values()) abort.abort();
      for (const each of sessions.values()) drop(each);
      clearTimeout(releasing);
      engine.release();
    },
  };
}
