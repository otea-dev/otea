// What the dictation tests stand in for: the browser's Cache API, the model's public source (which
// answers byte ranges) and a model of a few small files.
import { createHash } from 'node:crypto';
import type { Model } from './catalog.ts';

export function memoryCaches() {
  const stores = new Map<string, Map<string, Uint8Array>>();
  const open = (name: string) => {
    let store = stores.get(name);
    if (!store) {
      store = new Map();
      stores.set(name, store);
    }
    const map = store;
    return Promise.resolve({
      match: (key: string) => {
        const kept = map.get(key);
        return Promise.resolve(kept ? new Response(kept.slice()) : undefined);
      },
      put: async (key: string, response: Response) => {
        map.set(key, new Uint8Array(await response.arrayBuffer()));
      },
      delete: (key: string) => Promise.resolve(map.delete(key)),
      keys: () => Promise.resolve([...map.keys()].map((url) => ({ url }))),
    });
  };
  return { caches: { open } as unknown as CacheStorage, stores };
}

const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

export const PART_BYTES = 4;

export function smallModel(files: Record<string, string>): {
  model: Model;
  bytes: Record<string, Uint8Array>;
} {
  const bytes = Object.fromEntries(
    Object.entries(files).map(([name, text]) => [name, new TextEncoder().encode(text)]),
  );
  const model: Model = {
    id: 'parakeet',
    name: 'Small',
    repo: 'someone/small',
    revision: 'abc123',
    part: PART_BYTES,
    licence: 'CC-BY-4.0',
    licenceUrl: 'https://example.test/licence',
    pageUrl: 'https://huggingface.co/someone/small',
    files: Object.entries(bytes).map(([name, data]) => ({
      name,
      bytes: data.length,
      parts: Array.from({ length: Math.ceil(data.length / PART_BYTES) }, (_, i) =>
        sha(data.subarray(i * PART_BYTES, (i + 1) * PART_BYTES)),
      ),
    })),
  };
  return { model, bytes };
}

export interface Asked {
  url: string;
  method: string;
  range: string | null;
  body: unknown;
}

// The public source: every request is written down.
export function source(bytes: Record<string, Uint8Array>, asked: Asked[] = []) {
  const fetch = (input: string | URL | Request, init: RequestInit = {}) => {
    const url = String(input);
    const range = new Headers(init.headers).get('range');
    asked.push({ url, method: init.method ?? 'GET', range, body: init.body ?? null });
    const name = Object.keys(bytes).find((file) => url.endsWith(`/${file}`));
    const data = name ? bytes[name] : undefined;
    if (!data) return Promise.resolve(new Response('', { status: 404 }));
    const [, from, to] = /bytes=(\d+)-(\d+)/.exec(range ?? '') ?? [];
    const part = from === undefined ? data : data.subarray(Number(from), Number(to) + 1);
    return Promise.resolve(new Response(part.slice(), { status: from === undefined ? 200 : 206 }));
  };
  return { fetch: fetch as typeof globalThis.fetch, asked };
}
