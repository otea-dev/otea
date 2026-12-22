// Dictation transcribed by the person's own computer (the one that runs `otea serve`), as the page
// sees it: the same Engine as the model in the page (engine.ts), which here takes the audio as it
// comes. The audio goes in pieces and the words come back with each answer. Nothing heard is let go
// until the computer has written it firm: a lost request is sent again, and a computer that lost the
// dictation (restarted, or gave it up) is given that audio again. When the dictation is given up for
// something a later try can get past (the computer away, busy, or taken by another window), that
// audio stays for the page to ask again. Audio is held here only in memory, ten minutes of it at most.
import type { ModelId } from './catalog.ts';
import {
  type Engine,
  EngineError,
  type EngineFailure,
  type Listening,
  type ListeningEvents,
} from './engine.ts';
import { type Part, RATE } from './live.ts';
import { DownloadError } from './store.ts';
import {
  type ComputerView,
  type Ended,
  type Heard,
  MAX_PIECE,
  type ModelState,
  toPcm,
} from './wire.ts';

export interface RemoteOptions {
  // A request to the computer, by its API path (`/api/voice/...`).
  request(path: string, init: RequestInit): Promise<Response>;
  // How long between two pieces of audio, and before trying again.
  pieceMs?: number;
  retryMs?: number;
  // How long the computer may not answer before the dictation is given up.
  lostMs?: number;
  // The most audio held, in samples.
  keep?: number;
}

export interface Remote {
  engine: Engine;
  held(model: ModelId): Promise<ModelState & { deletable: boolean }>;
  download(
    model: ModelId,
    options: { onProgress?: (loaded: number, total: number) => void; signal?: AbortSignal },
  ): Promise<void>;
  remove(model: ModelId): Promise<void>;
}

// The computer answered, and said no.
class Refused extends Error {
  readonly code: string;
  readonly received: number | undefined;
  constructor(code: string, received?: number) {
    super(`the computer refused: ${code}`);
    this.code = code;
    this.received = received;
  }
}

const NO_SESSION = 'voice_no_session';
// The longest a computer that is there takes to say so.
const ANSWER_MS = 2_000;

const FAILURES: Partial<Record<string, EngineFailure>> = {
  voice_busy: 'busy',
  voice_taken: 'taken',
  voice_model_missing: 'corrupt',
};
const failureOf = (code: string): EngineFailure => FAILURES[code] ?? 'failed';

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export function remoteDictation(options: RemoteOptions): Remote {
  // Short: the computer closes a phrase on the piece that brings its pause.
  const pieceMs = options.pieceMs ?? 100;
  const retryMs = options.retryMs ?? 500;
  const lostMs = options.lostMs ?? 20_000;
  const keep = options.keep ?? 10 * 60 * RATE;

  // One request. No answer (or a door with nothing behind it) is 'unreachable'.
  async function call<T>(path: string, init: RequestInit, limit = 10_000): Promise<T> {
    let response: Response;
    let body: unknown;
    try {
      response = await options.request(path, { ...init, signal: AbortSignal.timeout(limit) });
      body = await response.json().catch(() => undefined);
    } catch (error) {
      throw new EngineError('unreachable', String(error));
    }
    if ([502, 503, 504].includes(response.status)) throw new EngineError('unreachable');
    if (!response.ok) {
      const refusal = (body as { error?: { code?: string; details?: { received?: number } } })
        ?.error;
      throw new Refused(refusal?.code ?? String(response.status), refusal?.details?.received);
    }
    return body as T;
  }

  const json = (body: unknown): RequestInit => ({
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

  // Tried again while the computer does not answer, for as long as `lostMs`.
  async function patiently<T>(what: () => Promise<T>): Promise<T> {
    const since = Date.now();
    for (;;) {
      try {
        return await what();
      } catch (error) {
        const unanswered = error instanceof EngineError && error.code === 'unreachable';
        if (!unanswered || Date.now() - since >= lostMs) throw error;
        await pause(retryMs);
      }
    }
  }

  const named = async <T>(what: () => Promise<T>): Promise<T> => {
    try {
      return await what();
    } catch (error) {
      throw error instanceof Refused ? new EngineError(failureOf(error.code), error.code) : error;
    }
  };

  const view = () => call<ComputerView>('/api/voice', { method: 'GET' });

  function listen(model: ModelId, lang: 'es' | 'en', events: ListeningEvents): Listening {
    // The audio from sample `first` on, in the chunks the microphone gave.
    let chunks: Float32Array[] = [];
    let first = 0;
    let total = 0;
    // The computer's dictation and the sample its own first one is.
    let session: { id: string; base: number } | null = null;
    // Which tap this is, and whether the computer had it before: asking again takes no other
    // window's dictation.
    const page = Math.random().toString(36).slice(2);
    let had = false;
    let sent = 0;
    let from = 0;
    // Firm words of dictations the computer lost, and the parts of the one it has.
    let before: Part[] = [];
    let parts: Part[] = [];
    let failure: EngineError | null = null;
    // Whether what it failed for can be got past later: only then is the audio worth holding.
    let passing = false;
    // Audio not written that no later try could write.
    let gone = false;
    let over = false;
    let ending = false;
    // Audio that was never written firm was let go to make room for what came after it.
    let cut = false;
    let downSince: number | null = null;
    let wake = () => {};

    const rest = (ms: number) =>
      new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, ms);
        wake = () => {
          clearTimeout(timer);
          resolve();
        };
      });

    const slice = (start: number, end: number): Float32Array => {
      const out = new Float32Array(end - start);
      let at = first;
      for (const chunk of chunks) {
        const lo = Math.max(start, at);
        const hi = Math.min(end, at + chunk.length);
        if (hi > lo) out.set(chunk.subarray(lo - at, hi - at), lo - start);
        at += chunk.length;
        if (at >= end) break;
      }
      return out;
    };
    const forget = (until: number) => {
      while (chunks[0] && first + chunks[0].length <= until) {
        first += chunks[0].length;
        chunks.shift();
      }
    };
    // The computer's dictation is left, its firm words kept: another one starts where the audio
    // still wanted does.
    const restart = () => {
      before = [...before, ...parts.filter((part) => part.firm)];
      parts = [];
      session = null;
      from = Math.max(from, first);
    };
    const words = (all: Part[]) => all.map((part) => part.text).join(' ');
    const drop = (id: string) =>
      void call(`/api/voice/sessions/${id}/cancel`, json({})).catch(() => undefined);
    const heardBy = (error: EngineFailure | undefined) => {
      if (error) throw new EngineError(error);
    };

    // One exchange with the computer; the text once it is all said, else null.
    const exchange = async (): Promise<string | null> => {
      // What it has not been given was let go: it cannot go on from where it was.
      if (session && first > sent) {
        drop(session.id);
        restart();
      }
      if (!session) {
        from = Math.max(from, first);
        const opened = await call<{ session: string }>(
          '/api/voice/sessions',
          json({ model, lang, page, again: had }),
        );
        if (over) {
          drop(opened.session);
          return '';
        }
        had = true;
        session = { id: opened.session, base: from };
        sent = from;
      }
      const { id, base } = session;
      // An empty piece asks for the words still being worked out when there is no more audio.
      if (total > sent || (!ending && sent - from > RATE / 2)) {
        const piece = toPcm(slice(sent, Math.min(total, sent + MAX_PIECE)));
        const heard = await call<Heard>(
          `/api/voice/sessions/${id}/audio?at=${sent - base}`,
          { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: piece },
          15_000,
        );
        if (over) return '';
        sent = base + heard.received;
        from = base + heard.from;
        forget(from);
        parts = heard.parts;
        events.onText([...before, ...parts]);
        heardBy(heard.error);
      } else if (ending) {
        const ended = await call<Ended>(
          `/api/voice/sessions/${id}/end`,
          json({ at: total - base }),
          120_000,
        );
        heardBy(ended.error);
        return [words(before), ended.text].filter(Boolean).join(' ');
      }
      return null;
    };

    const run = async (): Promise<string> => {
      while (!over) {
        const began = Date.now();
        try {
          const text = await exchange();
          downSince = null;
          if (text !== null) return text;
          // A backlog, or the end, goes without waiting. Pieces start this far apart: an answer
          // that waited for words has used the time already.
          if (!ending && total - sent < MAX_PIECE) {
            await rest(Math.max(0, pieceMs - (Date.now() - began)));
          }
        } catch (error) {
          if (over) break;
          if (error instanceof Refused && error.code === NO_SESSION) {
            restart();
            continue;
          }
          if (error instanceof Refused && error.code === 'voice_gap' && session) {
            sent = session.base + (error.received ?? 0);
            continue;
          }
          const later =
            (error instanceof Refused && error.code === 'voice_rate') ||
            (error instanceof EngineError && error.code === 'unreachable');
          downSince ??= Date.now();
          if (later && Date.now() - downSince < lostMs) {
            await rest(retryMs);
            continue;
          }
          failure =
            error instanceof EngineError
              ? error
              : new EngineError(error instanceof Refused ? failureOf(error.code) : 'failed');
          // Memory, a model that is stuck, missing or failed would be the same on the next try.
          passing = later || failure.code === 'busy' || failure.code === 'taken';
          gone = !passing && unwritten();
          // A damaged model is downloaded again, and that dictation started over.
          if (failure.code === 'corrupt') chunks = [];
          if (session) drop(session.id);
          // While it is being ended, stop() says it.
          if (!ending) events.onError(failure);
          throw failure;
        }
      }
      return '';
    };

    // Held audio that no firm word stands for yet: more than a breath of it.
    const unwritten = () => total - Math.max(from, first) > RATE / 2 && chunks.length > 0;
    let done = run();
    done.catch(() => undefined);

    return {
      feed(chunk) {
        if (over || failure || ending) return;
        chunks.push(chunk.slice());
        total += chunk.length;
        while (chunks[0] && total - first > keep) {
          first += chunks[0].length;
          chunks.shift();
          cut ||= first > from;
        }
      },
      stop() {
        ending = true;
        wake();
        return done;
      },
      // With the computer lost, the provisional words too: nothing heard is let go.
      firm: () => words([...before, ...parts].filter((part) => failure !== null || part.firm)),
      cancel() {
        if (over) return;
        over = true;
        chunks = [];
        wake();
        if (session && !failure) drop(session.id);
      },
      unheard() {
        if (!failure || over) return null;
        if (!passing) return gone ? 'gone' : null;
        return unwritten() ? (cut ? 'cut' : 'all') : null;
      },
      // A request just failed, or nothing comes back when it is asked whether it is there. One that
      // is only slow at the words answers that.
      stalled: () =>
        downSince !== null
          ? Promise.resolve(true)
          : Promise.race([
              view().then(
                () => false,
                () => true,
              ),
              pause(ANSWER_MS).then(() => true),
            ]),
      // Asked by the person, as a tap is: it takes the computer over from another window.
      again() {
        restart();
        had = false;
        failure = null;
        downSince = null;
        ending = true;
        done = run();
        done.catch(() => undefined);
        return done;
      },
    };
  }

  return {
    engine: {
      load: (model) =>
        named(async () => {
          const answer = await patiently(() =>
            call<{ error?: EngineFailure }>('/api/voice/load', json({ model }), 100_000),
          );
          if (answer.error) throw new EngineError(answer.error);
        }),
      transcribe: () => Promise.reject(new EngineError('failed', 'the computer takes the audio')),
      // The computer gives its model's memory back by itself.
      release: () => {},
      listen,
    },
    held: (model) =>
      named(async () => {
        const { models, deletable, cpu } = await view();
        if (cpu === false) throw new EngineError('cpu');
        return { ...models[model], deletable };
      }),
    download: (model, { onProgress, signal }) =>
      named(async () => {
        const stop = () =>
          void call(`/api/voice/models/${model}/stop`, json({})).catch(() => undefined);
        signal?.throwIfAborted();
        await call(`/api/voice/models/${model}/download`, json({}));
        signal?.addEventListener('abort', stop, { once: true });
        try {
          for (;;) {
            signal?.throwIfAborted();
            const now = await patiently(view);
            signal?.throwIfAborted();
            const going = now.downloading[model];
            if (going) onProgress?.(going.loaded, going.total);
            else if (now.models[model].complete) return;
            else throw new DownloadError(now.failed[model] ?? 'network');
            await pause(pieceMs * 2);
          }
        } finally {
          signal?.removeEventListener('abort', stop);
        }
      }),
    remove: (model) =>
      named(async () => {
        await call(`/api/voice/models/${model}/delete`, json({}));
      }),
  };
}
