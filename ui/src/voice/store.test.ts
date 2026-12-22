import { describe, expect, it } from 'vitest';
import { MODELS, urlOf } from './catalog.ts';
import { download, held, readFile, readModel, remove } from './store.ts';
import { memoryCaches, smallModel, source } from './testing.ts';

const ADDRESS = 'https://huggingface.co/someone/small/resolve/abc123';

describe('the model download', () => {
  const { model, bytes } = smallModel({ 'encoder.onnx': 'abcdefghij', 'vocab.txt': 'xyz' });

  it('asks the pinned revision for each part, and reads the file back whole', async () => {
    const { caches } = memoryCaches();
    const { fetch, asked } = source(bytes);
    const said: number[] = [];
    await download(model, { fetch, caches, onProgress: (loaded) => said.push(loaded) });
    expect(asked.map((a) => `${a.url} ${a.range}`)).toEqual([
      `${ADDRESS}/encoder.onnx bytes=0-3`,
      `${ADDRESS}/encoder.onnx bytes=4-7`,
      `${ADDRESS}/encoder.onnx bytes=8-9`,
      `${ADDRESS}/vocab.txt bytes=0-2`,
    ]);
    expect(asked.every((a) => a.method === 'GET' && a.body === null)).toBe(true);
    expect(said.at(-1)).toBe(13);
    expect(said).toEqual([...said].sort((a, b) => a - b));
    const read = await readFile(model, 'encoder.onnx', caches);
    expect(new TextDecoder().decode(read)).toBe('abcdefghij');
    expect(await held(model, caches)).toEqual({ bytes: 13, total: 13, complete: true });
  });

  it('goes on where it stopped: the parts it has are not asked for again', async () => {
    const { caches } = memoryCaches();
    const first = source(bytes);
    let calls = 0;
    const cut = ((input: string, init?: RequestInit) => {
      if (++calls === 3) return Promise.reject(new TypeError('network gone'));
      return first.fetch(input, init);
    }) as typeof fetch;
    await expect(download(model, { fetch: cut, caches })).rejects.toMatchObject({
      code: 'network',
    });
    expect(await held(model, caches)).toEqual({ bytes: 8, total: 13, complete: false });
    const second = source(bytes);
    await download(model, { fetch: second.fetch, caches });
    expect(second.asked.map((a) => a.range)).toEqual(['bytes=8-9', 'bytes=0-2']);
  });

  it('keeps nothing that does not have its hash', async () => {
    const { caches, stores } = memoryCaches();
    const { fetch } = source({ ...bytes, 'encoder.onnx': new TextEncoder().encode('abcdEVILij') });
    await expect(download(model, { fetch, caches })).rejects.toMatchObject({ code: 'corrupt' });
    expect([...(stores.get('otea-voice-models')?.keys() ?? [])]).toEqual([
      `${ADDRESS}/encoder.onnx?otea-part=0`,
    ]);
  });

  it.each([
    ['tampered with', new TextEncoder().encode('EVIL')],
    ['cut short', new TextEncoder().encode('ef')],
  ])('throws away a kept part that was %s, and downloads only it again', async (_name, bad) => {
    const { caches, stores } = memoryCaches();
    await download(model, { fetch: source(bytes).fetch, caches });
    const damaged = `${ADDRESS}/encoder.onnx?otea-part=1`;
    stores.get('otea-voice-models')?.set(damaged, bad);
    await expect(readModel(model, caches)).rejects.toMatchObject({ code: 'corrupt' });
    expect([...(stores.get('otea-voice-models')?.keys() ?? [])]).not.toContain(damaged);
    const again = source(bytes);
    await download(model, { fetch: again.fetch, caches });
    expect(again.asked.map((a) => a.range)).toEqual(['bytes=4-7']);
    const read = await readModel(model, caches);
    expect(new TextDecoder().decode(read['encoder.onnx'])).toBe('abcdefghij');
  });

  it('writes nothing once it was stopped, not even a part that had already arrived', async () => {
    const { caches, stores } = memoryCaches();
    const stop = new AbortController();
    await expect(
      download(model, {
        fetch: source(bytes).fetch,
        caches,
        signal: stop.signal,
        // Stopped with the part in hand, before it is kept.
        onProgress: () => stop.abort(),
      }),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(stores.get('otea-voice-models')?.size ?? 0).toBe(0);
  });

  it('says a full disk as that', async () => {
    const { fetch } = source(bytes);
    const full = {
      open: async () => ({
        match: async () => undefined,
        put: async () => {
          throw new DOMException('no room', 'QuotaExceededError');
        },
        keys: async () => [],
        delete: async () => false,
      }),
    } as unknown as CacheStorage;
    await expect(download(model, { fetch, caches: full })).rejects.toMatchObject({ code: 'full' });
  });

  it('is taken off the device whole', async () => {
    const { caches, stores } = memoryCaches();
    await download(model, { fetch: source(bytes).fetch, caches });
    await remove(model, caches);
    expect(stores.get('otea-voice-models')?.size).toBe(0);
  });
});

describe('the models offered', () => {
  it('each come from a pinned commit, with a hash for every part of every file', () => {
    for (const model of Object.values(MODELS)) {
      expect(model.revision).toMatch(/^[0-9a-f]{40}$/);
      for (const file of model.files) {
        expect(urlOf(model, file.name)).toBe(
          `https://huggingface.co/${model.repo}/resolve/${model.revision}/${file.name}`,
        );
        expect(file.parts).toHaveLength(Math.ceil(file.bytes / model.part));
        for (const hash of file.parts) expect(hash).toMatch(/^[0-9a-f]{64}$/);
      }
    }
  });
});
