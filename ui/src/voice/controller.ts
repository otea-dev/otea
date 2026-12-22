// Dictation, one at a time on a page: what it is doing, and what happens on each tap. The boxes it
// writes in are owners: each says how words go into it. Words are handed over only to their owner's
// box, never sent anywhere; audio goes from the microphone to the model (source.ts) and is gone.
import { useSyncExternalStore } from 'react';
import { bytesOf, DEFAULT_MODEL, isModel, LIGHT_MODEL, MODELS, type ModelId } from './catalog.ts';
import { type Engine, EngineError, type Listening, type ListeningEvents } from './engine.ts';
import { publishHearing, publishHeld, publishLevel, publishLost } from './hearing.ts';
import { LiveSession, type Part } from './live.ts';
import { dropPress, type Press, settlePress, startPress, subscribePress } from './press.ts';
import { type Mic, openMic } from './recorder.ts';
import { mounted, seated, watchSeats } from './seats.ts';
import { chosenSource, PLACE, placeKept, type Source } from './source.ts';
import { DownloadError, type Held } from './store.ts';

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
  | 'empty'
  // The computer that transcribes did not answer, is taking other dictations, or this one went on
  // in another window.
  | 'unreachable'
  | 'busy'
  | 'taken'
  // The processor cannot run the models.
  | 'cpu';

const failureOf = (error: unknown): Failure =>
  error instanceof EngineError || error instanceof DownloadError ? error.code : 'failed';

export type State =
  | { kind: 'idle' }
  // From the tap until it listens, asks or says why not: looking at the device, the microphone.
  | { kind: 'preparing'; model: ModelId }
  | { kind: 'consent'; model: ModelId; held: number; total: number }
  | { kind: 'downloading'; model: ModelId; loaded: number; total: number }
  | { kind: 'checking'; model: ModelId }
  | { kind: 'ready'; model: ModelId }
  | { kind: 'listening'; model: ModelId; parts: Part[]; loaded: boolean; since: number }
  | { kind: 'finishing'; model: ModelId; parts: Part[] }
  // `kept`: audio the computer never wrote is held, to be given to it again ('cut': only the last).
  | { kind: 'error'; code: Failure; model: ModelId; light: boolean; kept?: 'all' | 'cut' };

export interface Owner {
  id: object;
  // Which box it is (its item, topic or question included), as its seat says it.
  box?: string;
  lang: 'es' | 'en';
  // Asks for a model, never for the microphone (the settings, where there is no box to write in).
  offerOnly?: boolean;
  // Called each time listening starts: the box notes where its caret is and what it holds.
  begin?(): void;
  // What is heard so far, as it changes: the box writes it where it was begun.
  hear?(parts: Part[]): void;
  // Lets go of what the box holds now, as sent: only the words that come after it are written.
  releaser?(): () => void;
  // Every word of the listening that ended.
  insert(words: string): void;
  // The listening is over, with words or none.
  end?(): void;
}

export interface Deps {
  // Where the boxes are now (seats.ts).
  seats: {
    seated(id: object, box?: string): boolean;
    mounted(id: object): boolean;
    watch(listener: () => void): () => void;
  };
  engine: Engine;
  // `wanted` turns false when the tap that asked is over: a stream that arrives then is stopped.
  mic(
    onChunk: (samples: Float32Array) => void,
    onLost: () => void,
    wanted: () => boolean,
  ): Promise<Mic>;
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
  // Where the engine and its model are (source.ts); this device when nothing says.
  where?: Source['where'];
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
  let session: Listening | null = null;
  let abort: AbortController | null = null;
  let release: ReturnType<typeof setTimeout> | undefined;
  // Each new doing: what an older one finds when it comes back is not its own any more. After every
  // wait, a doing whose turn has passed goes no further.
  let turn = 0;
  // Each cancel or delete: a load begun before it downloads nothing and starts no worker after it.
  let era = 0;
  // Downloads under way, and a delete under way: nothing is written after a delete.
  const downloads = new Set<Promise<unknown>>();
  let removing: Promise<unknown> | null = null;
  // Changes on the device (a download, a removal): what the settings read again.
  let stored = 0;

  // THE RULE: it is preparing or listening only while the box it is for is in the page and in
  // sight. No screen has to say its box went: the page is read. What it shows otherwise (a consent,
  // a download, an error) lasts only while its owner still has a box in the page.
  const boxThere = (): boolean => {
    if (!owner || state.kind === 'idle' || state.kind === 'finishing') return true;
    if (state.kind === 'preparing' || state.kind === 'listening') {
      return owner.offerOnly === true || deps.seats.seated(owner.id, owner.box);
    }
    return deps.seats.mounted(owner.id);
  };
  const enforce = () => {
    if (boxThere()) return;
    if (state.kind === 'preparing') abandon();
    // What was heard goes to the box all the same, which keeps it for when it is back.
    else if (state.kind === 'listening') void finish(false);
    // Audio held is not let go with its box: the shell offers it.
    else if (state.kind !== 'error' || !state.kept) cancel();
  };
  let unwatch: (() => void) | null = null;

  // For the app's shell, which can stop it whatever happens to the box.
  const stopping = {
    stop: () => {
      if (state.kind === 'listening') void finish(false);
      else cancel();
    },
  };

  // For the shell too, when audio is held and its box is not on screen.
  const offered = { write: () => void again(), discard: () => cancel() };

  // Held audio let go by something done elsewhere, not by discarding it: said.
  const letGo = () => {
    if (state.kind !== 'error' || !state.kept) return;
    cancel();
    publishLost();
  };

  const set = (next: State) => {
    state = next;
    if (next.kind === 'idle' || next.kind === 'finishing') {
      unwatch?.();
      unwatch = null;
    } else {
      unwatch ??= deps.seats.watch(enforce);
    }
    const open = next.kind === 'listening' || next.kind === 'preparing';
    publishHearing(open && !owner?.offerOnly ? stopping : null);
    publishHeld(next.kind === 'error' && next.kept ? offered : null);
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

  const fail = (code: Failure, model: ModelId, kept: 'all' | 'cut' | null = null) =>
    set({
      kind: 'error',
      code,
      model,
      light:
        !kept &&
        model !== LIGHT_MODEL &&
        (code === 'stuck' || code === 'memory' || code === 'failed'),
      ...(kept ? { kept } : {}),
    });

  const closeMic = () => {
    mic?.close();
    mic = null;
  };

  // Gives up what is being prepared: whatever it was waiting for finds its turn passed.
  const abandon = () => {
    turn++;
    closeMic();
    set({ kind: 'idle' });
    releaseAfter(IDLE_RELEASE_MS);
  };

  const page = `otea-voice-page-${Math.random().toString(36).slice(2)}`;
  let holding: Promise<void> | null = null;
  let repair: { done: Promise<void>; stop: AbortController } | null = null;

  const track = <T>(download: Promise<T>): Promise<T> => {
    downloads.add(download);
    void download.finally(() => downloads.delete(download)).catch(() => undefined);
    return download;
  };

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
  // The pages that died loading this model. None of them says anything of the computer's: its model
  // is loaded there.
  const dead = async (model: ModelId): Promise<string[]> => {
    if (deps.where === 'computer') return [];
    const loading = Object.entries(marked()).filter(([, each]) => each === model);
    if (loading.length === 0) return [];
    const alive = await deps.alive();
    return alive ? loading.map(([name]) => name).filter((name) => !alive.has(name)) : [];
  };
  const forget = async (model: ModelId) => {
    for (const name of await dead(model)) mark(name);
  };

  const loadOnce = async (model: ModelId, since: number) => {
    holding ??= deps.hold(page);
    await holding;
    if (since !== era) throw new EngineError('failed', 'cancelled');
    // A load on the computer cannot take this page down with it: nothing to remember.
    if (deps.where !== 'computer') mark(page, model);
    try {
      await deps.engine.load(model);
    } finally {
      mark(page);
    }
  };

  // A part damaged on the device was thrown away by the load that found it: only that is
  // downloaded again, once, and the model loaded. With no connection, it is said to be damaged.
  // A cancel or a delete stops that download too.
  const load = async (model: ModelId) => {
    const since = era;
    try {
      await loadOnce(model, since);
    } catch (error) {
      const damaged = error instanceof EngineError && error.code === 'corrupt';
      if (!damaged || since !== era || !deps.online()) throw error;
      if (!repair) {
        const stop = new AbortController();
        const done = track(deps.download(model, { signal: stop.signal })).finally(() => {
          if (repair?.stop === stop) repair = null;
        });
        repair = { done, stop };
      }
      await repair.done.catch(() => {
        throw error;
      });
      await loadOnce(model, since);
    }
  };

  // A model that failed while listening: what was already firm stays in the box.
  const broke = (error: unknown, model: ModelId) => {
    turn++;
    closeMic();
    const code = error instanceof EngineError ? error.code : 'failed';
    const left = session?.unheard?.() ?? null;
    // The audio is held: the box stays as it is, its writer open, until the computer writes it.
    if (left === 'all' || left === 'cut') return fail(code, model, left);
    // What was seen in the box stays in it, the words still provisional with it.
    const seen =
      state.kind === 'listening' || state.kind === 'finishing'
        ? state.parts.map((part) => part.text).join(' ')
        : (session?.firm() ?? '');
    session?.cancel();
    session = null;
    deps.engine.release();
    if (seen !== '') owner?.insert(seen);
    owner?.end?.();
    fail(code, model);
    if (left === 'gone') publishLost();
  };

  // Opens the microphone for the tap whose turn is `mine`; the state says listening once it is.
  const listen = async (model: ModelId, lang: 'es' | 'en', mine: number) => {
    const current = () => mine === turn;
    // Asked after each wait, the box looked at again.
    const wanted = () => {
      if (current()) enforce();
      return current();
    };
    const events: ListeningEvents = {
      onText: (parts) => {
        if (current() && (state.kind === 'listening' || state.kind === 'finishing')) {
          owner?.hear?.(parts);
          set({ ...state, parts });
        }
      },
      onError: (error) => {
        if (current()) broke(error, model);
      },
    };
    // The computer takes the audio as it comes; the device's model takes one clip at a time.
    const hearer = (): Listening =>
      deps.engine.listen?.(model, lang, events) ??
      new LiveSession({
        transcribe: async (audio) => {
          await load(model);
          // Cancelled while the model loaded: nothing is left to hear it for.
          return current() ? deps.engine.transcribe(audio, lang) : '';
        },
        ...events,
      });
    // Made once the microphone is open: nothing is asked of the computer before.
    let live: Listening | null = null;
    const refused = (error: unknown) => {
      if (!wanted()) return;
      closeMic();
      const name = error instanceof DOMException ? error.name : '';
      fail(
        name === 'NotAllowedError' || name === 'SecurityError'
          ? 'denied'
          : name === 'NotFoundError' || name === 'NotReadableError'
            ? 'nomic'
            : 'failed',
        model,
      );
    };
    let opened: Mic;
    try {
      opened = await deps.mic(
        (samples) => {
          // While it finishes, only the last samples the microphone held still come.
          if (!current() || (state.kind !== 'listening' && state.kind !== 'finishing')) return;
          publishLevel(samples);
          live?.feed(samples);
        },
        () => {
          if (!current()) return;
          if (state.kind === 'listening') return void finish(true);
          // Lost while the audio was still being set up: nothing was heard.
          turn++;
          closeMic();
          fail('lost', model);
        },
        wanted,
      );
    } catch (error) {
      return refused(error);
    }
    if (!wanted()) return opened.close();
    // Held from now: a cancel, the rule or another tap closes the stream at once, even if the rest
    // of its setup never ends.
    mic = opened;
    try {
      await opened.ready;
    } catch (error) {
      return refused(error);
    }
    if (!wanted()) return;
    live = hearer();
    session = live;
    owner?.begin?.();
    set({ kind: 'listening', model, parts: [], loaded: false, since: Date.now() });
    // The model loads while the person already speaks.
    const ready = () => {
      if (current() && state.kind === 'listening') set({ ...state, loaded: true });
    };
    load(model).then(ready, (error: unknown) => {
      // The computer's request to load is only a head start: the dictation it hears says for
      // itself what it cannot do.
      if (deps.where === 'computer') ready();
      else if (current()) broke(error, model);
    });
  };

  // The last words being written, while they are: whether they all were, said as it ends.
  let writing: Promise<boolean> = Promise.resolve(true);

  // Ends the listening: the words go to their box. `lost`: the microphone went away, said after.
  const finish = (lost: boolean) => {
    if (state.kind !== 'listening') return writing;
    writing = write(lost, state);
    return writing;
  };

  const write = async (
    lost: boolean,
    { model, parts }: State & { kind: 'listening' },
  ): Promise<boolean> => {
    const live = session;
    const mine = turn;
    const stream = mic;
    set({ kind: 'finishing', model, parts });
    // The last samples are still with the microphone: heard before it closes.
    const last = stream?.flush?.();
    if (last) {
      await last;
      if (mine !== turn) return false;
    }
    closeMic();
    let words: string;
    try {
      words = (await live?.stop()) ?? '';
    } catch (error) {
      if (mine === turn) broke(error, model);
      return false;
    }
    if (mine !== turn) return false;
    session = null;
    releaseAfter(IDLE_RELEASE_MS);
    if (words !== '') owner?.insert(words);
    owner?.end?.();
    // With the microphone gone, or nothing said, all that was heard is in the box.
    if (lost) fail('lost', model);
    else if (words === '') fail('empty', model);
    else set({ kind: 'idle' });
    return true;
  };

  const stop = () => finish(false);

  // Whether the last words being waited for cannot be expected: the transcriber does not answer.
  const stalled = async (): Promise<boolean> => {
    const mine = turn;
    if (state.kind !== 'finishing' || !(await session?.stalled?.())) return false;
    // They may have come, or failed, while it was asked.
    return mine === turn && (state as State).kind === 'finishing';
  };

  // The audio held is given to the computer again, and its words go where the others are.
  const again = (): Promise<boolean> => {
    if (state.kind !== 'error' || !state.kept || !session?.again) return writing;
    const { model } = state;
    const live = session;
    const asked = live.again?.() ?? Promise.resolve('');
    const mine = ++turn;
    set({ kind: 'finishing', model, parts: [] });
    writing = asked.then(
      (words) => {
        if (mine !== turn) return false;
        session = null;
        if (words !== '') owner?.insert(words);
        owner?.end?.();
        set({ kind: 'idle' });
        return true;
      },
      (error: unknown) => {
        if (mine === turn) broke(error, model);
        return false;
      },
    );
    return writing;
  };

  const cancel = () => {
    turn++;
    era++;
    abort?.abort();
    abort = null;
    repair?.stop.abort();
    repair = null;
    closeMic();
    session?.cancel();
    session = null;
    if (owner) dropPress(owner.id);
    owner?.end?.();
    set({ kind: 'idle' });
    releaseAfter(IDLE_RELEASE_MS);
  };

  const busy = () =>
    state.kind === 'listening' ||
    state.kind === 'finishing' ||
    state.kind === 'downloading' ||
    state.kind === 'checking';

  // A tap on a box's microphone, or a model asked for in the settings (which only offers it).
  // `tap` is that tap's token: once it is over, nothing more happens for it. `before` is what a
  // retry has to do first, inside the same tap.
  const press = async (
    by: Owner,
    tap: Press = startPress(by.id),
    model: ModelId = chosen(),
    offerOnly = false,
    before?: () => Promise<unknown>,
  ) => {
    if (!tap.alive()) return;
    if (state.kind === 'listening' && owner?.id === by.id) {
      settlePress(tap);
      return stop();
    }
    // Audio held from a dictation the computer never wrote goes first; while it cannot, nothing else
    // starts (the computer is the one that would hear it).
    if (state.kind === 'error' && state.kept) {
      if (offerOnly || by.offerOnly) letGo();
      else {
        await again();
        if (!tap.alive() || (state as State).kind !== 'idle') return settlePress(tap);
      }
    }
    // Another box's microphone: the first ends, its words in its own box, and the tap waits for
    // them (as it does when they are already being written).
    if (state.kind === 'listening' || state.kind === 'finishing') {
      await (state.kind === 'listening' ? stop() : writing);
      if (!tap.alive()) return;
      // They failed meanwhile and their audio is held: nothing else starts over it.
      if ((state as State).kind === 'error' && (state as State & { kept?: string }).kept)
        return settlePress(tap);
    }
    if (busy()) return settlePress(tap);
    const mine = ++turn;
    // Asked after each wait, the box looked at again (the rule).
    const stale = () => {
      if (mine === turn) enforce();
      return mine !== turn;
    };
    clearTimeout(release);
    // The stream of a tap this one replaces.
    closeMic();
    owner = by;
    set({ kind: 'preparing', model });
    // The tap ends while it waits (its box, the page, another tap): said at once.
    const unsubscribe = subscribePress(() => {
      if (!tap.alive() && mine === turn) abandon();
    });
    try {
      await before?.();
      await removing;
      if (stale()) return;
      const crashed = await dead(model);
      if (stale()) return;
      if (crashed.length > 0) return fail('memory', model);
      const there = await deps.held(model);
      if (stale()) return;
      if (there.complete && !offerOnly && !by.offerOnly) return await listen(model, by.lang, mine);
      if (there.complete) return set({ kind: 'ready', model });
      if (!deps.online()) return fail('offline', model);
      set({ kind: 'consent', model, held: there.bytes, total: there.total });
    } catch (error) {
      if (!stale()) fail(failureOf(error), model);
    } finally {
      unsubscribe();
      settlePress(tap);
    }
  };

  // The person's yes: only now does anything come from the model's source. `pick`: the model
  // chosen in the window, when it is not the one it opened with.
  const accept = async (pick?: ModelId): Promise<void> => {
    if (pick && state.kind === 'consent' && pick !== state.model) {
      const mine = ++turn;
      let why: Failure = 'failed';
      const there = await deps.held(pick).catch((error: unknown) => {
        why = failureOf(error);
        return null;
      });
      if (mine !== turn || state.kind !== 'consent') return;
      if (!there) return fail(why, pick);
      deps.storage.setItem(CHOICE, pick);
      if (there.complete) {
        stored++;
        return set({ kind: 'ready', model: pick });
      }
      set({ kind: 'consent', model: pick, held: there.bytes, total: there.total });
    }
    const retry = state.kind === 'error' && ['network', 'corrupt', 'full'].includes(state.code);
    if (state.kind !== 'consent' && !retry) return;
    const { model } = state as { model: ModelId };
    const mine = ++turn;
    // A timer of an earlier doing must not end the model while it is downloaded and checked.
    clearTimeout(release);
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
      await track(
        deps.download(model, {
          signal: controller.signal,
          onProgress: (loaded, total) => {
            if (mine === turn) set({ kind: 'downloading', model, loaded, total });
          },
        }),
      );
    } catch (error) {
      if (mine === turn) fail(failureOf(error), model);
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
    where: (): Source['where'] => deps.where ?? 'here',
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
    stalled,
    // What was heard and is not in its box yet: for which box, and whether it is held for another
    // try.
    unwritten: (): { box: string | undefined; held: boolean } | null => {
      if (state.kind === 'listening' || state.kind === 'finishing')
        return { box: owner?.box, held: false };
      return state.kind === 'error' && state.kept ? { box: owner?.box, held: true } : null;
    },
    releaser: (): (() => void) => owner?.releaser?.() ?? (() => undefined),
    cancel,
    choose: (model: ModelId) => {
      if (busy()) return;
      // Another model, another place: what was held is let go with this one.
      letGo();
      deps.storage.setItem(CHOICE, model);
      stored++;
      deps.engine.release();
      set({ kind: 'idle' });
    },
    // Where the words are made: the computer, or this device.
    choosePlace: (place: Source['where']) => {
      if (busy()) return;
      letGo();
      deps.storage.setItem(PLACE, place);
      stored++;
      deps.engine.release();
      set({ kind: 'idle' });
    },
    // A model asked for by name: offered if it is not on the device yet.
    offer: (model: ModelId, by: Owner | null = owner) =>
      by ? press(by, undefined, model, true) : Promise.resolve(),
    switchToLight: async () => {
      const by = owner;
      if (!by || busy()) return;
      deps.storage.setItem(CHOICE, LIGHT_MODEL);
      await press(by, undefined, LIGHT_MODEL, false, () => forget(LIGHT_MODEL));
    },
    // Once more, after an error that a new tap can get past.
    retry: async () => {
      if (state.kind !== 'error' || !owner) return;
      if (state.kept) return again();
      if (['network', 'corrupt', 'full'].includes(state.code)) return accept();
      const { model } = state;
      await press(owner, undefined, model, false, () => forget(model));
    },
    remove: async (model: ModelId) => {
      // What was heard is written before its model goes.
      if (state.kind === 'listening' || state.kind === 'finishing') await stop();
      letGo();
      cancel();
      deps.engine.release();
      const mine = turn;
      const done = (async () => {
        // A download that was stopped may still be keeping a part: it ends first.
        await Promise.allSettled([...downloads]);
        await deps.remove(model);
      })();
      removing = done.catch(() => undefined);
      await done;
      stored++;
      set(mine === turn ? { kind: 'idle' } : { ...state });
    },
    // The page went out of sight: the microphone closes, and soon the model's memory is given back.
    pageHidden: async () => {
      // A tap still preparing is ended by its own token (press.ts).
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
  // Where the words come from, the computer or this device, as the person chose (source.ts).
  const source = chosenSource(() => placeKept(safeStorage));
  return {
    seats: { seated, mounted, watch: watchSeats },
    engine: source.engine,
    held: source.held,
    download: source.download,
    remove: source.remove,
    get where() {
      return source.where;
    },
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
