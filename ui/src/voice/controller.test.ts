import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ModelId } from './catalog.ts';
import { createDictation, type Deps, IDLE_RELEASE_MS, type Owner } from './controller.ts';
import { EngineError } from './engine.ts';
import { RATE } from './live.ts';
import { DownloadError } from './store.ts';

function world(over: Partial<Deps> = {}) {
  let chunk: (samples: Float32Array) => void = () => undefined;
  const mic = { open: false, opened: 0 };
  const have = new Set<ModelId>();
  const kept = new Map<string, string>();
  const calls: string[] = [];
  const deps: Deps = {
    engine: {
      load: async (model) => {
        calls.push(`load ${model}`);
      },
      transcribe: async () => 'Hola desde el micrófono.',
      release: () => {
        calls.push('release');
      },
    },
    mic: async (onChunk) => {
      chunk = onChunk;
      mic.open = true;
      mic.opened++;
      return {
        close: () => {
          mic.open = false;
        },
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
  return { dictation: createDictation(deps), deps, owner, inserted, mic, have, kept, calls, speak };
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
    w.kept.set('otea.voice.loading', 'parakeet');
    await w.dictation.press(w.owner);
    expect(w.dictation.state()).toMatchObject({ kind: 'error', code: 'memory', light: true });
    expect(w.calls).toEqual([]);
  });
});
