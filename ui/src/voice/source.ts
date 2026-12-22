// Where the words come from, the one seam of dictation: the engine that turns audio into text and
// the model it needs (whether it is there, getting it, taking it away). It is the person's computer,
// the one that serves this page (computer.ts), unless they chose this device in Preferences.
import { apiUrl } from '../base.ts';
import { MODELS, type ModelId } from './catalog.ts';
import { remoteDictation } from './computer.ts';
import { type Engine, EngineError, workerEngine } from './engine.ts';
import { hasSimd } from './simd.ts';
import { download, type Held, held, remove } from './store.ts';

export interface Source {
  where: 'here' | 'computer';
  engine: Engine;
  held(model: ModelId): Promise<Held>;
  download(
    model: ModelId,
    options: { onProgress?: (loaded: number, total: number) => void; signal?: AbortSignal },
  ): Promise<void>;
  remove(model: ModelId): Promise<void>;
}

// Kept on the device: 'here' only once the person asked for it.
export const PLACE = 'otea.voice.place';

export const placeKept = (storage: Pick<Storage, 'getItem'>): Source['where'] =>
  storage.getItem(PLACE) === 'here' ? 'here' : 'computer';

export const deviceSource = (): Source => ({
  where: 'here',
  engine: workerEngine(
    () =>
      new Worker(new URL('./dictation.worker.ts', import.meta.url), {
        type: 'module',
      }),
  ),
  held: async (model) => {
    // Said before anything is asked to be downloaded.
    if (!hasSimd()) throw new EngineError('cpu');
    return held(MODELS[model]);
  },
  download: async (model, options) => {
    // Asks the browser not to take the model away when space runs short.
    void navigator.storage?.persist?.().catch(() => false);
    await download(MODELS[model], options);
  },
  remove: (model) => remove(MODELS[model]),
});

export const computerSource = (): Source => ({
  where: 'computer',
  ...remoteDictation({ request: (path, init) => fetch(apiUrl(path), init) }),
});

// The one of the two the person has chosen, as it is asked: they may change it at any time.
export function chosenSource(
  place: () => Source['where'],
  device: Source = deviceSource(),
  computer: Source = computerSource(),
): Source {
  const at = () => (place() === 'computer' ? computer : device);
  return {
    get where() {
      return place();
    },
    engine: {
      load: (model) => at().engine.load(model),
      transcribe: (audio, lang) => at().engine.transcribe(audio, lang),
      release: () => {
        device.engine.release();
        computer.engine.release();
      },
      get listen() {
        return at().engine.listen;
      },
    },
    held: (model) => at().held(model),
    download: (model, options) => at().download(model, options),
    remove: (model) => at().remove(model),
  };
}
