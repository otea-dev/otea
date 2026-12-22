import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ModelId } from './catalog.ts';
import { remoteDictation } from './computer.ts';
import { createDictation, type Deps, IDLE_RELEASE_MS, type Owner } from './controller.ts';
import { EngineError } from './engine.ts';
import { RATE } from './live.ts';
import { DownloadError, download, remove } from './store.ts';
import { memoryCaches, smallModel, source } from './testing.ts';

function world(
  over: Partial<Deps> = {},
  // What tabs of one browser share: the storage, and the locks of the pages that are open.
  shared = { kept: new Map<string, string>(), locks: new Set<string>() },
) {
  let chunk: (samples: Float32Array) => void = () => undefined;
  let lost: () => void = () => undefined;
  const mic = { open: false, opened: 0 };
  const have = new Set<ModelId>();
  const { kept, locks } = shared;
  const calls: string[] = [];
  // The boxes of the page: in sight until a test says one went.
  const gone = new Set<object>();
  let looked: () => void = () => undefined;
  const deps: Deps = {
    seats: {
      seated: (id) => !gone.has(id),
      mounted: (id) => !gone.has(id),
      watch: (listener) => {
        looked = listener;
        return () => {
          looked = () => undefined;
        };
      },
    },
    engine: {
      load: async (model) => {
        calls.push(`load ${model}`);
      },
      transcribe: async () => 'Hola desde el micrófono.',
      release: () => {
        calls.push('release');
      },
    },
    hold: async (name) => void locks.add(name),
    alive: async () => new Set(locks),
    mic: async (onChunk, onLost) => {
      chunk = onChunk;
      lost = onLost;
      mic.open = true;
      mic.opened++;
      return {
        close: () => {
          mic.open = false;
        },
        ready: Promise.resolve(),
      };
    },
    held: async (model) => ({
      bytes: have.has(model) ? 100 : 0,
      total: 100,
      complete: have.has(model),
    }),
    download: async (model, { onProgress }) => {
      calls.push(`download ${model}`);
      onProgress?.(50, 100);
      have.add(model);
    },
    remove: async (model) => {
      have.delete(model);
    },
    online: () => true,
    storage: {
      getItem: (key) => kept.get(key) ?? null,
      setItem: (key, value) => void kept.set(key, value),
      removeItem: (key) => void kept.delete(key),
    },
    ...over,
  };
  const inserted: string[] = [];
  const owner: Owner = { id: {}, lang: 'es', insert: (words) => inserted.push(words) };
  const speak = () => chunk(new Float32Array(RATE).fill(0.2));
  return {
    dictation: createDictation(deps),
    deps,
    owner,
    inserted,
    mic,
    have,
    kept,
    locks,
    calls,
    speak,
    loseMic: () => lost(),
    shared,
    // The box of an owner leaves the page.
    leave: (id: object) => {
      gone.add(id);
      looked();
    },
  };
}

const settle = () => vi.advanceTimersByTimeAsync(1);

describe('dictation', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('asks first: no download, no microphone, until the person says yes', async () => {
    const w = world();
    await w.dictation.press(w.owner);
    expect(w.dictation.state()).toMatchObject({ kind: 'consent', model: 'parakeet' });
    expect(w.calls).toEqual([]);
    expect(w.mic.opened).toBe(0);
    await w.dictation.accept();
    expect(w.calls).toEqual(['download parakeet', 'load parakeet']);
    // Downloaded: it says so and waits; the microphone opens only on the next tap.
    expect(w.dictation.state()).toMatchObject({ kind: 'ready' });
    expect(w.mic.opened).toBe(0);
  });

  it('then one tap listens, and the words are handed over only when the person ends it', async () => {
    const w = world();
    w.have.add('parakeet');
    await w.dictation.press(w.owner);
    expect(w.dictation.state()).toMatchObject({ kind: 'listening' });
    expect(w.mic.open).toBe(true);
    w.speak();
    await settle();
    expect(w.dictation.state()).toMatchObject({
      kind: 'listening',
      parts: [{ text: 'Hola desde el micrófono.', firm: false }],
    });
    expect(w.inserted).toEqual([]);
    await w.dictation.stop();
    expect(w.inserted).toEqual(['Hola desde el micrófono.']);
    expect(w.mic.open).toBe(false);
    expect(w.dictation.state()).toEqual({ kind: 'idle' });
  });

  it('cancels without writing anything', async () => {
    const w = world();
    w.have.add('parakeet');
    await w.dictation.press(w.owner);
    w.speak();
    await settle();
    w.dictation.cancel();
    await settle();
    expect(w.inserted).toEqual([]);
    expect(w.mic.open).toBe(false);
    expect(w.dictation.state()).toEqual({ kind: 'idle' });
  });

  it('closes the microphone when the page hides, and keeps the words', async () => {
    const w = world();
    w.have.add('parakeet');
    await w.dictation.press(w.owner);
    w.speak();
    await w.dictation.pageHidden();
    expect(w.mic.open).toBe(false);
    expect(w.inserted).toEqual(['Hola desde el micrófono.']);
  });

  it('frees the model after a while without use', async () => {
    const w = world();
    w.have.add('parakeet');
    await w.dictation.press(w.owner);
    await w.dictation.stop();
    expect(w.calls).not.toContain('release');
    await vi.advanceTimersByTimeAsync(IDLE_RELEASE_MS + 1);
    expect(w.calls).toContain('release');
  });

  it("another box's microphone ends the first, whose words stay in its box", async () => {
    const w = world();
    w.have.add('parakeet');
    await w.dictation.press(w.owner);
    w.speak();
    const other: string[] = [];
    const second: Owner = { id: {}, lang: 'es', insert: (words) => other.push(words) };
    await w.dictation.press(second);
    expect(w.inserted).toEqual(['Hola desde el micrófono.']);
    expect(other).toEqual([]);
    expect(w.dictation.state()).toMatchObject({ kind: 'listening' });
    expect(w.dictation.owner()).toBe(second.id);
  });

  it.each([
    ['NotAllowedError', 'denied'],
    ['NotFoundError', 'nomic'],
  ])('says why there is no microphone (%s)', async (name, code) => {
    const w = world({
      mic: async () => {
        throw new DOMException('no', name);
      },
    });
    w.have.add('parakeet');
    await w.dictation.press(w.owner);
    expect(w.dictation.state()).toMatchObject({ kind: 'error', code });
  });

  it('says it needs a connection when the model is not here and there is none', async () => {
    const w = world({ online: () => false });
    await w.dictation.press(w.owner);
    expect(w.dictation.state()).toMatchObject({ kind: 'error', code: 'offline' });
    w.have.add('parakeet');
    await w.dictation.press(w.owner);
    expect(w.dictation.state()).toMatchObject({ kind: 'listening' });
  });

  it('a download that fails says why and goes on from where it was', async () => {
    let fail = true;
    const w = world({
      download: async () => {
        if (fail) throw new DownloadError('network');
      },
    });
    await w.dictation.press(w.owner);
    await w.dictation.accept();
    expect(w.dictation.state()).toMatchObject({ kind: 'error', code: 'network' });
    fail = false;
    await w.dictation.accept();
    expect(w.dictation.state()).toMatchObject({ kind: 'ready' });
  });

  it('a model that does not answer ends by itself and offers the light one', async () => {
    const w = world();
    w.have.add('parakeet');
    w.deps.engine.load = async () => {
      throw new EngineError('stuck');
    };
    await w.dictation.press(w.owner);
    await settle();
    expect(w.dictation.state()).toMatchObject({
      kind: 'error',
      code: 'stuck',
      model: 'parakeet',
      light: true,
    });
    expect(w.mic.open).toBe(false);
    await w.dictation.switchToLight();
    expect(w.dictation.state()).toMatchObject({ kind: 'consent', model: 'whisper' });
  });

  it('after a page that died while loading, says so instead of loading it again', async () => {
    const w = world();
    w.have.add('parakeet');
    // Another page was loading it and is gone: its lock went with it.
    w.kept.set('otea.voice.loading', JSON.stringify({ 'otea-voice-page-gone': 'parakeet' }));
    await w.dictation.press(w.owner);
    expect(w.dictation.state()).toMatchObject({ kind: 'error', code: 'memory', light: true });
    expect(w.calls).toEqual([]);
    // Trying again forgets that page.
    await w.dictation.retry();
    expect(w.dictation.state()).toMatchObject({ kind: 'listening' });
  });

  it('a page of this device that died loading says nothing of the computer’s model', async () => {
    const w = world({ where: 'computer' });
    w.have.add('parakeet');
    const died = JSON.stringify({ 'otea-voice-page-gone': 'parakeet' });
    w.kept.set('otea.voice.loading', died);
    await w.dictation.press(w.owner);
    expect(w.dictation.state()).toMatchObject({ kind: 'listening' });
    // This device did run out: it stays known for the day it listens itself again.
    expect(w.kept.get('otea.voice.loading')).toBe(died);
  });

  it('asking the computer to load its model ends no dictation that the computer hears', async () => {
    const w = world({ where: 'computer' });
    let cancelled = 0;
    w.deps.engine.load = async () => {
      throw new EngineError('unreachable');
    };
    w.deps.engine.listen = () => ({
      feed: () => undefined,
      stop: async () => 'Hola.',
      firm: () => '',
      cancel: () => {
        cancelled++;
      },
    });
    w.have.add('parakeet');
    await w.dictation.press(w.owner);
    await settle();
    expect(w.dictation.state()).toMatchObject({ kind: 'listening', loaded: true });
    expect(cancelled).toBe(0);
    await w.dictation.stop();
    expect(w.inserted).toEqual(['Hola.']);
  });

  it('a tab still loading the model is no lack of memory to another tab', async () => {
    const first = world();
    first.have.add('parakeet');
    first.deps.engine.load = () => new Promise(() => undefined);
    await first.dictation.press(first.owner);
    const second = world({}, first.shared);
    second.have.add('parakeet');
    await second.dictation.press(second.owner);
    expect(second.dictation.state()).toMatchObject({ kind: 'listening' });
    // The first tab dies while loading: now it is.
    first.locks.clear();
    const third = world({}, first.shared);
    third.have.add('parakeet');
    await third.dictation.press(third.owner);
    expect(third.dictation.state()).toMatchObject({ kind: 'error', code: 'memory' });
  });

  it('a microphone that goes away ends it, says so and keeps what was heard', async () => {
    const w = world();
    w.have.add('parakeet');
    await w.dictation.press(w.owner);
    w.speak();
    await settle();
    w.loseMic();
    await settle();
    expect(w.inserted).toEqual(['Hola desde el micrófono.']);
    expect(w.mic.open).toBe(false);
    expect(w.dictation.state()).toMatchObject({ kind: 'error', code: 'lost' });
  });

  it('a damaged model is downloaded again and used', async () => {
    const w = world();
    w.have.add('parakeet');
    let damaged = 1;
    w.deps.engine.load = async () => {
      if (damaged-- > 0) throw new EngineError('corrupt');
    };
    await w.dictation.press(w.owner);
    w.speak();
    await settle();
    expect(w.calls).toContain('download parakeet');
    await w.dictation.stop();
    expect(w.inserted).toEqual(['Hola desde el micrófono.']);
  });

  it('a damaged model with no connection is said to be damaged', async () => {
    const w = world({ online: () => false });
    w.have.add('parakeet');
    w.deps.engine.load = async () => {
      throw new EngineError('corrupt');
    };
    await w.dictation.press(w.owner);
    await settle();
    expect(w.calls).not.toContain('download parakeet');
    expect(w.dictation.state()).toMatchObject({ kind: 'error', code: 'corrupt' });
  });

  it('writes what was heard before the model it was heard with is deleted', async () => {
    const w = world();
    w.have.add('parakeet');
    await w.dictation.press(w.owner);
    await settle();
    w.speak();
    await settle();
    await w.dictation.remove('parakeet');
    expect(w.inserted).toEqual(['Hola desde el micrófono.']);
  });

  it.each([
    ['cancelled', (w: ReturnType<typeof world>) => w.dictation.cancel()],
    ['deleted', (w: ReturnType<typeof world>) => void w.dictation.remove('parakeet')],
  ])('stops the download of a damaged part when the model is %s', async (_name, stale) => {
    // Hashing a part is real work outside the fake clock.
    vi.useRealTimers();
    const settled = () => new Promise((resolve) => setTimeout(resolve, 50));
    const { model, bytes } = smallModel({ 'encoder.onnx': 'abcdefghij' });
    const { caches, stores } = memoryCaches();
    // What is on the device: the damaged part already thrown away.
    let answer: () => void = () => undefined;
    const slow = new Promise<void>((resolve) => {
      answer = resolve;
    });
    let loads = 0;
    const w = world({
      // A source that answers late and pays no attention to being stopped.
      download: (_id, { signal }) =>
        download(model, {
          caches,
          ...(signal ? { signal } : {}),
          fetch: (async (input: string, init?: RequestInit) => {
            await slow;
            return source(bytes).fetch(input, init);
          }) as typeof fetch,
        }),
      remove: () => remove(model, caches),
    });
    w.have.add('parakeet');
    w.deps.engine.load = async () => {
      if (loads++ === 0) throw new EngineError('corrupt');
    };
    await w.dictation.press(w.owner);
    await settled();
    stale(w);
    await settled();
    answer();
    await settled();
    expect([...(stores.get('otea-voice-models')?.keys() ?? [])]).toEqual([]);
    expect(loads).toBe(1);
    expect(w.mic.open).toBe(false);
  });

  it('deletes after a download in flight has ended, so that nothing is left', async () => {
    const order: string[] = [];
    let finish: () => void = () => undefined;
    const w = world({
      download: () =>
        new Promise<void>((resolve) => {
          finish = () => {
            order.push('download ended');
            resolve();
          };
        }),
      remove: async () => {
        order.push('removed');
      },
    });
    await w.dictation.press(w.owner);
    void w.dictation.accept();
    await settle();
    const removing = w.dictation.remove('parakeet');
    await settle();
    expect(order).toEqual([]);
    finish();
    await removing;
    expect(order).toEqual(['download ended', 'removed']);
  });

  it.each(['is cancelled', 'loses its box'])(
    'stops the stream at once while the audio is still being set up, when it %s',
    async (how) => {
      const w = world();
      w.have.add('parakeet');
      let open = false;
      w.deps.mic = async () => {
        open = true;
        return {
          close: () => {
            open = false;
          },
          // A worklet that never loads, a context that never resumes.
          ready: new Promise<void>(() => undefined),
        };
      };
      void w.dictation.press(w.owner);
      await settle();
      expect(open).toBe(true);
      expect(w.dictation.state()).toMatchObject({ kind: 'preparing' });
      if (how === 'is cancelled') w.dictation.cancel();
      else w.leave(w.owner.id);
      expect(open).toBe(false);
      expect(w.dictation.state()).toEqual({ kind: 'idle' });
    },
  );

  it('of the taps made while the last words are written, the newest one listens', async () => {
    const w = world();
    w.have.add('parakeet');
    await w.dictation.press(w.owner);
    let write: (text: string) => void = () => undefined;
    w.deps.engine.transcribe = () =>
      new Promise((resolve) => {
        write = resolve;
      });
    w.speak();
    await settle();
    const taps = ['second', 'third'].map((name) => ({
      name,
      id: { name },
      lang: 'es' as const,
      insert: () => undefined,
    }));
    const pressing = taps.map((tap) => w.dictation.press(tap));
    w.deps.engine.transcribe = async () => 'Listo.';
    write('Primero.');
    await settle();
    write('Primero.');
    await Promise.all(pressing);
    expect(w.dictation.state()).toMatchObject({ kind: 'listening' });
    expect(w.dictation.owner()).toBe(taps[1]?.id);
    expect(w.mic.opened).toBe(2);
  });

  it('a model being checked after its download is not released by an earlier timer', async () => {
    const w = world();
    await w.dictation.press(w.owner);
    await w.dictation.pageHidden();
    w.dictation.pageShown();
    w.deps.engine.load = () => new Promise(() => undefined);
    void w.dictation.accept();
    await vi.advanceTimersByTimeAsync(IDLE_RELEASE_MS + 1);
    expect(w.dictation.state()).toMatchObject({ kind: 'checking' });
    expect(w.calls).not.toContain('release');
  });

  it('a retry that was cancelled while it waited opens nothing', async () => {
    const w = world();
    w.have.add('parakeet');
    w.kept.set('otea.voice.loading', JSON.stringify({ 'otea-voice-page-gone': 'parakeet' }));
    await w.dictation.press(w.owner);
    let answer: () => void = () => undefined;
    w.deps.alive = () =>
      new Promise((resolve) => {
        answer = () => resolve(new Set());
      });
    const retrying = w.dictation.retry();
    w.dictation.cancel();
    answer();
    await retrying;
    expect(w.mic.opened).toBe(0);
    expect(w.dictation.state()).toEqual({ kind: 'idle' });
  });

  // The computer as computer.ts reaches it, unable to write what was said for one reason.
  const computerThat = (why: string) => (path: string, init: RequestInit) => {
    const answer = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
    if (path === '/api/voice/sessions') {
      // The answer takes a moment: the person speaks meanwhile.
      return new Promise<Response>((resolve, reject) => {
        setTimeout(() => {
          if (why === 'unreachable') reject(new TypeError('fetch failed'));
          else if (why === 'busy' || why === 'taken') {
            resolve(answer({ error: { code: `voice_${why}` } }, 409));
          } else resolve(answer({ session: 's' }, 201));
        }, 10);
      });
    }
    if (path.includes('/audio')) {
      const received = (init.body as Uint8Array).length / 2;
      return Promise.resolve(answer({ received, from: 0, parts: [], error: why }));
    }
    return Promise.resolve(answer({}));
  };
  const spokenTo = async (why: string) => {
    const w = world();
    w.have.add('parakeet');
    const { engine } = remoteDictation({ request: computerThat(why), lostMs: 0 });
    Object.assign(w.deps, { where: 'computer', engine });
    await w.dictation.press(w.owner);
    w.speak();
    await vi.advanceTimersByTimeAsync(500);
    return w;
  };

  it.each(['memory', 'stuck', 'failed'])(
    'a computer that says %s offers the light model, and the next tap listens',
    async (why) => {
      const w = await spokenTo(why);
      expect(w.dictation.state()).toMatchObject({ kind: 'error', code: why, light: true });
      expect(w.dictation.state()).not.toHaveProperty('kept');
      await w.dictation.press(w.owner);
      expect(w.dictation.state()).toMatchObject({ kind: 'listening' });
      expect(w.mic.opened).toBe(2);
    },
  );

  it.each(['unreachable', 'busy', 'taken'])(
    'keeps the audio when a later try can write it: %s',
    async (why) => {
      const w = await spokenTo(why);
      expect(w.dictation.state()).toMatchObject({ kind: 'error', code: why, kept: 'all' });
    },
  );

  it('hears what the microphone still holds when it stops, before the words are asked for', async () => {
    const w = world();
    w.have.add('parakeet');
    let fed = 0;
    w.deps.engine.listen = () => ({
      feed: (chunk) => {
        fed += chunk.length;
      },
      stop: async () => `${fed} samples`,
      firm: () => '',
      cancel: () => undefined,
    });
    const open = w.deps.mic;
    w.deps.mic = async (onChunk, ...rest) => ({
      ...(await open(onChunk, ...rest)),
      flush: async () => {
        await null;
        onChunk(new Float32Array(300));
      },
    });
    await w.dictation.press(w.owner);
    w.speak();
    await w.dictation.stop();
    expect(w.inserted).toEqual([`${RATE + 300} samples`]);
    expect(w.mic.open).toBe(false);
  });

  it('a box that only asks for the model never opens the microphone', async () => {
    const w = world();
    let fail = true;
    w.deps.engine.load = async () => {
      if (fail) throw new EngineError('stuck');
    };
    const settings: Owner = { id: {}, lang: 'es', offerOnly: true, insert: () => undefined };
    await w.dictation.offer('parakeet', settings);
    await w.dictation.accept();
    fail = false;
    await w.dictation.retry();
    expect(w.dictation.state()).toMatchObject({ kind: 'ready' });
    fail = true;
    w.have.delete('whisper');
    await w.dictation.offer('parakeet', settings);
    await w.dictation.switchToLight();
    expect(w.mic.opened).toBe(0);
    expect(w.dictation.state()).toMatchObject({ kind: 'consent', model: 'whisper' });
  });
});
