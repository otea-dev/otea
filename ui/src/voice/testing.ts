// What the dictation tests stand in for: the browser's Cache API, the model's public source (which
// answers byte ranges), a model of a few small files, and the device under the controller.
import { createHash } from 'node:crypto';
import { bytesOf, MODELS, type Model } from './catalog.ts';
import type { Deps } from './controller.ts';
import { EngineError } from './engine.ts';
import { RATE } from './live.ts';
import { mounted, seated, watchSeats } from './seats.ts';

// What makes a page one where the microphone can be used.
export function securePage(
  vi: { stubGlobal(name: string, value: unknown): unknown },
  secure: boolean,
) {
  vi.stubGlobal('isSecureContext', secure);
  vi.stubGlobal('AudioWorkletNode', class {});
  vi.stubGlobal('Worker', class {});
  vi.stubGlobal('caches', {});
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: secure ? { getUserMedia: () => Promise.reject() } : undefined,
  });
}

export type Wait = 'held' | 'alive' | 'mic' | 'setup' | 'load' | 'transcribe';

// A device with a model already downloaded once asked for, whose words are always the same.
export function fakeDictation() {
  let chunk: (samples: Float32Array) => void = () => undefined;
  let open = 0;
  let opened = 0;
  let refusals = 0;
  let failures = 0;
  let hang = false;
  let signal: AbortSignal | undefined;
  let have = true;
  let words = 'mundo entero.';
  const kept = new Map<string, string>();
  // The waits a test can hold open: the device answers only when it lets go.
  const gates = new Map<Wait, Promise<void>>();
  const at = (wait: Wait) => gates.get(wait) ?? Promise.resolve();
  const deps: Deps = {
    // Where the boxes are is read from the page itself.
    seats: { seated, mounted, watch: watchSeats },
    engine: {
      load: async () => {
        await at('load');
        if (failures-- > 0) throw new EngineError('stuck');
      },
      transcribe: async () => {
        await at('transcribe');
        return words;
      },
      release: () => undefined,
    },
    mic: async (onChunk) => {
      await at('mic');
      if (refusals-- > 0) throw new DOMException('no', 'NotAllowedError');
      chunk = onChunk;
      open++;
      opened++;
      let closed = false;
      return {
        close: () => {
          if (!closed) open--;
          closed = true;
        },
        // The audio graph being set up: the stream is already open.
        ready: at('setup'),
      };
    },
    held: async (id) => {
      await at('held');
      return { bytes: have ? bytesOf(MODELS[id]) : 0, total: bytesOf(MODELS[id]), complete: have };
    },
    download: (_id, options) => {
      signal = options.signal;
      if (hang) return new Promise(() => undefined);
      have = true;
      return Promise.resolve();
    },
    remove: async () => undefined,
    online: () => true,
    storage: {
      getItem: (key) => kept.get(key) ?? null,
      setItem: (key, value) => void kept.set(key, value),
      removeItem: (key) => void kept.delete(key),
    },
    hold: async () => undefined,
    alive: async () => {
      await at('alive');
      return new Set(['otea-voice-page-other']);
    },
  };
  return {
    deps,
    // Holds that wait open until the function returned is called.
    wait: (name: Wait) => {
      let go: () => void = () => undefined;
      gates.set(
        name,
        new Promise<void>((resolve) => {
          go = resolve;
        }),
      );
      return () => {
        gates.delete(name);
        go();
      };
    },
    // Another tab is loading the model: the controller asks which pages are alive.
    otherTabLoading: () => {
      kept.set('otea.voice.loading', JSON.stringify({ 'otea-voice-page-other': 'parakeet' }));
    },
    speak: () => chunk(new Float32Array(RATE).fill(0.2)),
    // What the model will say it heard from now on.
    hears: (next: string) => {
      words = next;
    },
    // Still speaking: more of the same phrase, enough for the model to hear it again.
    speakOn: () => chunk(new Float32Array(Math.round(RATE * 1.3)).fill(0.2)),
    // A pause: the phrase closes and its text is firm.
    pause: () => chunk(new Float32Array(RATE)),
    micOpen: () => open > 0,
    // The model is not on the device.
    missing: () => {
      have = false;
    },
    micOpened: () => opened,
    refuseMic: (times: number) => {
      refusals = times;
    },
    failLoad: (times: number) => {
      have = false;
      failures = times;
    },
    hangDownload: () => {
      have = false;
      hang = true;
    },
    downloading: () => signal,
  };
}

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
