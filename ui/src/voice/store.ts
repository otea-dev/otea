// A model on this device: downloaded from its public source only when asked, part by part (so a
// download that stops goes on where it was), each part kept in the browser's Cache API only once its
// SHA-256 is the pinned one. Nothing is ever sent but the request for a part.
import { bytesOf, type Model, type ModelFile, urlOf } from './catalog.ts';

export const MODEL_CACHE = 'otea-voice-models';

export type DownloadFailure = 'network' | 'corrupt' | 'full';

export class DownloadError extends Error {
  readonly code: DownloadFailure;
  constructor(code: DownloadFailure, options?: ErrorOptions) {
    super(`the model could not be downloaded: ${code}`, options);
    this.name = 'DownloadError';
    this.code = code;
  }
}

export interface Held {
  bytes: number;
  total: number;
  complete: boolean;
  // False where this page may not delete it (the computer's, from a phone).
  deletable?: boolean;
}

interface Part {
  url: string;
  key: string;
  from: number;
  length: number;
  hash: string;
}

function partsOf(model: Model, file: ModelFile): Part[] {
  const url = urlOf(model, file.name);
  return file.parts.map((hash, index) => ({
    url,
    key: `${url}?otea-part=${index}`,
    from: index * model.part,
    length: Math.min(model.part, file.bytes - index * model.part),
    hash,
  }));
}

const allParts = (model: Model): Part[] => model.files.flatMap((file) => partsOf(model, file));

async function keysIn(cache: Cache): Promise<Set<string>> {
  return new Set((await cache.keys()).map((request) => request.url));
}

export async function held(model: Model, store: CacheStorage = caches): Promise<Held> {
  const have = await keysIn(await store.open(MODEL_CACHE));
  const parts = allParts(model);
  const there = parts.filter((part) => have.has(part.key));
  return {
    bytes: there.reduce((sum, part) => sum + part.length, 0),
    total: bytesOf(model),
    complete: there.length === parts.length,
  };
}

async function sha256(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function readPart(
  part: Part,
  get: typeof fetch,
  signal: AbortSignal | undefined,
  onBytes: (bytes: number) => void,
): Promise<Uint8Array<ArrayBuffer>> {
  const bytes = new Uint8Array(part.length);
  let at = 0;
  try {
    const response = await get(part.url, {
      headers: { range: `bytes=${part.from}-${part.from + part.length - 1}` },
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      cache: 'no-store',
      ...(signal ? { signal } : {}),
    });
    // 200 is a whole file: right only when the part is the whole of it.
    if (!response.ok || !response.body) throw new DownloadError('network');
    const reader = response.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (at + value.length > part.length) throw new DownloadError('corrupt');
      bytes.set(value, at);
      at += value.length;
      onBytes(at);
    }
  } catch (error) {
    if (signal?.aborted || error instanceof DownloadError) throw error;
    throw new DownloadError('network', { cause: error });
  }
  if (at !== part.length) throw new DownloadError('network');
  return bytes;
}

export interface DownloadOptions {
  onProgress?: (loaded: number, total: number) => void;
  signal?: AbortSignal;
  fetch?: typeof fetch;
  caches?: CacheStorage;
}

export async function download(model: Model, options: DownloadOptions = {}): Promise<void> {
  const get = options.fetch ?? fetch.bind(globalThis);
  const cache = await (options.caches ?? caches).open(MODEL_CACHE);
  const have = await keysIn(cache);
  const total = bytesOf(model);
  let done = 0;
  for (const part of allParts(model)) {
    if (!have.has(part.key)) {
      // Stopped is stopped: asked before the part is fetched, and again before it is kept.
      options.signal?.throwIfAborted();
      const bytes = await readPart(part, get, options.signal, (at) =>
        options.onProgress?.(done + at, total),
      );
      if ((await sha256(bytes)) !== part.hash) throw new DownloadError('corrupt');
      options.signal?.throwIfAborted();
      try {
        await cache.put(part.key, new Response(bytes));
      } catch (error) {
        const full = error instanceof DOMException && error.name === 'QuotaExceededError';
        throw new DownloadError(full ? 'full' : 'network', { cause: error });
      }
    }
    done += part.length;
    options.onProgress?.(done, total);
  }
}

// The whole file, put together from its parts, each checked again: what was kept may have been
// damaged on the device since. Every part that is missing, short or not the pinned one is thrown
// away (so the next download fetches it) before this says the file is damaged.
export async function readFile(
  model: Model,
  name: string,
  store: CacheStorage = caches,
): Promise<Uint8Array<ArrayBuffer>> {
  const file = model.files.find((each) => each.name === name);
  if (!file) throw new Error(`${model.name} has no ${name}`);
  const cache = await store.open(MODEL_CACHE);
  const bytes = new Uint8Array(file.bytes);
  let damaged = false;
  for (const part of partsOf(model, file)) {
    const kept = await cache.match(part.key);
    const got = kept ? new Uint8Array(await kept.arrayBuffer()) : null;
    if (got && got.length === part.length && (await sha256(got)) === part.hash) {
      bytes.set(got, part.from);
    } else {
      damaged = true;
      await cache.delete(part.key);
    }
  }
  if (damaged) throw new DownloadError('corrupt');
  return bytes;
}

// Every file of the model, by name. All are looked at even when one is damaged, so that one more
// download puts them all right.
export async function readModel(
  model: Model,
  store: CacheStorage = caches,
): Promise<Record<string, Uint8Array<ArrayBuffer>>> {
  const read: Record<string, Uint8Array<ArrayBuffer>> = {};
  let failure: unknown;
  for (const file of model.files) {
    try {
      read[file.name] = await readFile(model, file.name, store);
    } catch (error) {
      failure = error;
    }
  }
  if (failure) throw failure;
  return read;
}

// Takes the model off the device, parts of an unfinished download and of an older pin included.
export async function remove(model: Model, store: CacheStorage = caches): Promise<void> {
  const cache = await store.open(MODEL_CACHE);
  const of = `https://huggingface.co/${model.repo}/resolve/`;
  for (const key of await keysIn(cache)) if (key.startsWith(of)) await cache.delete(key);
}
