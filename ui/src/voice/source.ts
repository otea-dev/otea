// Where the words come from, the one seam of dictation: the engine that turns audio into text and
// the model it needs (whether it is there, getting it, taking it away). Today it is this device.
// A paired phone is to be given the person's computer instead: another Source of this shape, with
// `where: 'computer'`, chosen in the controller's browserDeps() and nothing else; the microphone,
// the text box, the bubble and the model window stay as they are.
import { MODELS, type ModelId } from './catalog.ts';
import { type Engine, workerEngine } from './engine.ts';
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

export const deviceSource = (): Source => ({
  where: 'here',
  engine: workerEngine(
    () =>
      new Worker(new URL('./dictation.worker.ts', import.meta.url), {
        type: 'module',
      }),
  ),
  held: (model) => held(MODELS[model]),
  download: async (model, options) => {
    // Asks the browser not to take the model away when space runs short.
    void navigator.storage?.persist?.().catch(() => false);
    await download(MODELS[model], options);
  },
  remove: (model) => remove(MODELS[model]),
});
