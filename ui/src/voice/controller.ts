// Dictation, one at a time on a page: what it is doing, and what happens on each tap. The boxes it
// writes in are owners: each says how words go into it. Words are handed over only to their owner's
// box, never sent anywhere; audio goes from the microphone to the model on this device and is gone.
import { useSyncExternalStore } from 'react';
import { bytesOf, DEFAULT_MODEL, isModel, LIGHT_MODEL, MODELS, type ModelId } from './catalog.ts';
import { type Engine, EngineError, workerEngine } from './engine.ts';
import { LiveSession, type Part } from './live.ts';
import { type Mic, openMic } from './recorder.ts';
import { DownloadError, download, type Held, held, remove } from './store.ts';

export type Failure =
  | 'denied'
  | 'nomic'
  | 'offline'
  | 'network'
  | 'corrupt'
  | 'full'
  | 'stuck'
  | 'memory'
  | 'lost'
  | 'failed'
  | 'empty';

export type State =
  | { kind: 'idle' }
  | { kind: 'consent'; model: ModelId; held: number; total: number }
  | { kind: 'downloading'; model: ModelId; loaded: number; total: number }
  | { kind: 'checking'; model: ModelId }
  | { kind: 'ready'; model: ModelId }
  | { kind: 'listening'; model: ModelId; parts: Part[]; loaded: boolean; since: number }
  | { kind: 'finishing'; model: ModelId; parts: Part[] }
  | { kind: 'error'; code: Failure; model: ModelId; light: boolean };

export interface Owner {
  id: object;
  lang: 'es' | 'en';
  // Asks for a model, never for the microphone (the settings, where there is no box to write in).
  offerOnly?: boolean;
  // Called each time listening starts: the box notes where its caret is and what it holds.
  begin?(): void;
  insert(words: string): void;
}

export interface Deps {
  engine: Engine;
  mic(onChunk: (samples: Float32Array) => void, onLost: () => void): Promise<Mic>;
  // A lock of this page's, held until it goes (a closed tab, a dead one).
  hold(name: string): Promise<void>;
  // The names of the locks held now, or null where the browser cannot say.
  alive(): Promise<Set<string> | null>;
  held(model: ModelId): Promise<Held>;
  download(
    model: ModelId,
    options: { onProgress?: (loaded: number, total: number) => void; signal?: AbortSignal },
  ): Promise<void>;
  remove(model: ModelId): Promise<void>;
  online(): boolean;
  storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
}

export const IDLE_RELEASE_MS = 3 * 60_000;
export const HIDDEN_RELEASE_MS = 30_000;

const CHOICE = 'otea.voice.model';
// The pages loading a model now, each under the name of the lock it holds: one that is marked and
// no longer holds its lock was taken down by the load. A tab still loading is not.
const LOADING = 'otea.voice.loading';

export function createDictation(deps: Deps) {
  let state: State = { kind: 'idle' };
  let owner: Owner | null = null;
  const listeners = new Set<() => void>();
  let mic: Mic | null = null;
  let session: LiveSession | null = null;
  let abort: AbortController | null = null;
  let release: ReturnType<typeof setTimeout> | undefined;
  let starting = false;
  // Each new doing: what an older one finds when it comes back is not its own any more.
  let turn = 0;
  // Changes on the device (a download, a removal): what the settings read again.
  let stored = 0;

  const set = (next: State) => {
    state = next;
    for (const listener of listeners) listener();
  };

  const chosen = (): ModelId => {
    const kept = deps.storage.getItem(CHOICE);
    return isModel(kept) ? kept : DEFAULT_MODEL;
  };

  const releaseAfter = (ms: number) => {
    clearTimeout(release);
    release = setTimeout(() => deps.engine.release(), ms);
  };

  const fail = (code: Failure, model: ModelId) =>
    set({
      kind: 'error',
      code,
      model,
      light: model !== LIGHT_MODEL && (code === 'stuck' || code === 'memory' || code === 'failed'),
    });

  const closeMic = () => {
    mic?.close();
    mic = null;
  };

  const page = `otea-voice-page-${Math.random().toString(36).slice(2)}`;
  let holding: Promise<void> | null = null;
  let repair: Promise<void> | null = null;

  const marked = (): Record<string, ModelId> => {
    try {
      const kept: unknown = JSON.parse(deps.storage.getItem(LOADING) ?? '{}');
      return typeof kept === 'object' && kept !== null ? (kept as Record<string, ModelId>) : {};
    } catch {
      return {};
    }
  };
  const mark = (name: string, model?: ModelId) => {
    const all = marked();
    if (model) all[name] = model;
    else delete all[name];
    if (Object.keys(all).length === 0) deps.storage.removeItem(LOADING);
    else deps.storage.setItem(LOADING, JSON.stringify(all));
  };
  // The pages that died loading this model.
  const dead = async (model: ModelId): Promise<string[]> => {
    const loading = Object.entries(marked()).filter(([, each]) => each === model);
    if (loading.length === 0) return [];
    const alive = await deps.alive();
    return alive ? loading.map(([name]) => name).filter((name) => !alive.has(name)) : [];
  };
  const forget = async (model: ModelId) => {
    for (const name of await dead(model)) mark(name);
  };

  const loadOnce = async (model: ModelId) => {
    holding ??= deps.hold(page);
    await holding;
    mark(page, model);
    try {
      await deps.engine.load(model);
    } finally {
      mark(page);
    }
  };

  // A part damaged on the device was thrown away by the load that found it: only that is
  // downloaded again, once, and the model loaded. With no connection, it is said to be damaged.
  const load = async (model: ModelId) => {
    try {
      await loadOnce(model);
    } catch (error) {
      const damaged = error instanceof EngineError && error.code === 'corrupt';
      if (!damaged || !deps.online()) throw error;
      repair ??= deps.download(model, {}).finally(() => {
        repair = null;
      });
      await repair.catch(() => {
        throw error;
      });
      await loadOnce(model);
    }
  };

  // A model that failed while listening: what was already firm stays in the box.
  const broke = (error: unknown, model: ModelId) => {
    turn++;
    closeMic();
    const firm = session?.firm() ?? '';
    session?.cancel();
    session = null;
    deps.engine.release();
    if (firm !== '') owner?.insert(firm);
    fail(error instanceof EngineError ? error.code : 'failed', model);
  };

  const listen = async (model: ModelId, lang: 'es' | 'en') => {
    const mine = ++turn;
    clearTimeout(release);
    const current = () => mine === turn;
    const live = new LiveSession({
      transcribe: async (audio) => {
        await load(model);
        return deps.engine.transcribe(audio, lang);
      },
      onText: (parts) => {
        if (current() && (state.kind === 'listening' || state.kind === 'finishing'))
          set({ ...state, parts });
      },
      onError: (error) => {
        if (current()) broke(error, model);
      },
    });
    session = live;
    owner?.begin?.();
    set({ kind: 'listening', model, parts: [], loaded: false, since: Date.now() });
    let opened: Mic;
    try {
      opened = await deps.mic(
        (samples) => {
          if (current() && state.kind === 'listening') live.feed(samples);
        },
        () => {
          if (current()) void finish(true);
        },
      );
    } catch (error) {
      if (!current()) return;
      session = null;
      const name = error instanceof DOMException ? error.name : '';
      fail(
        name === 'NotAllowedError' || name === 'SecurityError'
          ? 'denied'
          : name === 'NotFoundError' || name === 'NotReadableError'
            ? 'nomic'
            : 'failed',
        model,
      );
      return;
    }
    if (!current() || state.kind !== 'listening') return opened.close();
    mic = opened;
    // The model loads while the person already speaks.
    load(model).then(
      () => {
        if (current() && state.kind === 'listening') set({ ...state, loaded: true });
      },
      (error: unknown) => {
        if (current()) broke(error, model);
      },
    );
  };

  // Ends the listening: the words go to their box. `lost`: the microphone went away, said after.
  const finish = async (lost: boolean) => {
    if (state.kind !== 'listening') return;
    const { model, parts } = state;
    const live = session;
    const mine = turn;
    closeMic();
    set({ kind: 'finishing', model, parts });
    let words: string;
    try {
      words = (await live?.stop()) ?? '';
    } catch (error) {
      if (mine === turn) broke(error, model);
      return;
    }
    if (mine !== turn) return;
    session = null;
    releaseAfter(IDLE_RELEASE_MS);
    if (words !== '') owner?.insert(words);
    if (lost) return fail('lost', model);
    if (words === '') return fail('empty', model);
    set({ kind: 'idle' });
  };

  const stop = () => finish(false);

  const cancel = () => {
    turn++;
    abort?.abort();
    abort = null;
    closeMic();
    session?.cancel();
    session = null;
    set({ kind: 'idle' });
    releaseAfter(IDLE_RELEASE_MS);
  };

  const busy = () =>
    state.kind === 'listening' ||
    state.kind === 'finishing' ||
    state.kind === 'downloading' ||
    state.kind === 'checking';

  // A tap on a box's microphone, or a model asked for in the settings (which only offers it).
  const press = async (by: Owner, model: ModelId = chosen(), offerOnly = false) => {
    if (state.kind === 'listening') {
      if (owner?.id === by.id) return stop();
      // Another box's microphone: the first ends, its words in its own box.
      await stop();
    }
    if (starting || busy()) return;
    starting = true;
    try {
      owner = by;
      if ((await dead(model)).length > 0) return fail('memory', model);
      const there = await deps.held(model);
      if (there.complete && !offerOnly && !by.offerOnly) return await listen(model, by.lang);
      if (there.complete) return set({ kind: 'ready', model });
      if (!deps.online()) return fail('offline', model);
      set({ kind: 'consent', model, held: there.bytes, total: there.total });
    } finally {
      starting = false;
    }
  };

  // The person's yes: only now does anything come from the model's source.
  const accept = async () => {
    const retry = state.kind === 'error' && ['network', 'corrupt', 'full'].includes(state.code);
    if (state.kind !== 'consent' && !retry) return;
    const { model } = state as { model: ModelId };
    const mine = ++turn;
    deps.storage.setItem(CHOICE, model);
    const controller = new AbortController();
    abort = controller;
    set({
      kind: 'downloading',
      model,
      loaded: state.kind === 'consent' ? state.held : 0,
      total: bytesOf(MODELS[model]),
    });
    try {
      await deps.download(model, {
        signal: controller.signal,
        onProgress: (loaded, total) => {
          if (mine === turn) set({ kind: 'downloading', model, loaded, total });
        },
      });
    } catch (error) {
      if (mine === turn) fail(error instanceof DownloadError ? error.code : 'failed', model);
      return;
    }
    stored++;
    if (mine !== turn) return;
    set({ kind: 'checking', model });
    try {
      await load(model);
    } catch (error) {
      if (mine === turn) fail(error instanceof EngineError ? error.code : 'failed', model);
      return;
    }
    if (mine !== turn) return;
    releaseAfter(IDLE_RELEASE_MS);
    set({ kind: 'ready', model });
  };

  return {
    state: () => state,
    owner: () => owner?.id ?? null,
    stored: () => stored,
    chosen,
    held: (model: ModelId) => deps.held(model),
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    press,
    accept,
    stop,
    cancel,
    choose: (model: ModelId) => {
      if (busy()) return;
      deps.storage.setItem(CHOICE, model);
      stored++;
      deps.engine.release();
      set({ kind: 'idle' });
    },
    // A model asked for by name: offered if it is not on the device yet.
    offer: (model: ModelId, by: Owner | null = owner) =>
      by ? press(by, model, true) : Promise.resolve(),
    switchToLight: async () => {
      const by = owner;
      if (!by || busy()) return;
      deps.storage.setItem(CHOICE, LIGHT_MODEL);
      await forget(LIGHT_MODEL);
      set({ kind: 'idle' });
      await press(by, LIGHT_MODEL);
    },
    // Once more, after an error that a new tap can get past.
    retry: async () => {
      if (state.kind !== 'error' || !owner) return;
      if (['network', 'corrupt', 'full'].includes(state.code)) return accept();
      const { model } = state;
      await forget(model);
      set({ kind: 'idle' });
      await press(owner, model);
    },
    remove: async (model: ModelId) => {
      cancel();
      deps.engine.release();
      await deps.remove(model);
      stored++;
      set({ kind: 'idle' });
    },
    // The page went out of sight: the microphone closes, and soon the model's memory is given back.
    pageHidden: async () => {
      if (state.kind === 'listening') await stop();
      if (!busy()) releaseAfter(HIDDEN_RELEASE_MS);
    },
    pageShown: () => {
      if (!busy()) releaseAfter(IDLE_RELEASE_MS);
    },
    // The page is leaving on purpose (not dying): nothing to say about it next time.
    pageGone: () => mark(page),
  };
}

export type Dictation = ReturnType<typeof createDictation>;

const safeStorage: Deps['storage'] = {
  getItem: (key) => {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  setItem: (key, value) => {
    try {
      localStorage.setItem(key, value);
    } catch {
      // A full or closed storage: the choice is not remembered.
    }
  },
  removeItem: (key) => {
    try {
      localStorage.removeItem(key);
    } catch {
      // As above.
    }
  },
};

function browserDeps(): Deps {
  return {
    engine: workerEngine(
      () =>
        new Worker(new URL('./dictation.worker.ts', import.meta.url), {
          type: 'module',
        }),
    ),
    mic: openMic,
    hold: (name) =>
      new Promise((ready) => {
        if (!navigator.locks) return ready();
        // Never released: the browser lets it go when the page does.
        void navigator.locks.request(name, () => {
          ready();
          return new Promise<never>(() => undefined);
        });
      }),
    alive: async () => {
      if (!navigator.locks) return null;
      const { held: locks = [] } = await navigator.locks.query();
      return new Set(locks.map((lock) => lock.name ?? ''));
    },
    held: (model) => held(MODELS[model]),
    download: async (model, options) => {
      // Asks the browser not to take the model away when space runs short.
      void navigator.storage?.persist?.().catch(() => false);
      await download(MODELS[model], options);
    },
    remove: (model) => remove(MODELS[model]),
    online: () => navigator.onLine,
    storage: safeStorage,
  };
}

let current: Dictation | null = null;

export function dictation(): Dictation {
  if (current) return current;
  const made = createDictation(browserDeps());
  current = made;
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') void made.pageHidden();
      else made.pageShown();
    });
    window.addEventListener('pagehide', () => made.pageGone());
  }
  return made;
}

// For the tests: the page's dictation over other parts, or (null) the browser's again.
export function installDictation(deps: Deps | null): void {
  current = deps ? createDictation(deps) : null;
}

export function useDictationState(): { at: Dictation; state: State; owner: object | null } {
  const at = dictation();
  const state = useSyncExternalStore(at.subscribe, at.state, at.state);
  return { at, state, owner: at.owner() };
}
