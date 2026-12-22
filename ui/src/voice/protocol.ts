// What the page and the dictation worker say to each other. Audio goes to the worker and stays
// there; only words come back.
import type { ModelId } from './catalog.ts';
import type { DownloadFailure } from './store.ts';

export type ToWorker =
  | { type: 'load'; id: number; model: ModelId }
  | { type: 'transcribe'; id: number; audio: Float32Array; lang: 'es' | 'en' };

export type FromWorker =
  | { type: 'loaded'; id: number }
  | { type: 'text'; id: number; text: string }
  | { type: 'error'; id: number; message: string; code?: DownloadFailure };
