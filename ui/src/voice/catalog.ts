// The speech models dictation can use, each at a pinned commit of its public repository on Hugging
// Face. files.ts (written by scripts/voice-files.mjs) says the size and the SHA-256 of every part.
import { FILES, PART } from './files.ts';

export type ModelId = 'parakeet' | 'whisper';

export interface ModelFile {
  name: string;
  bytes: number;
  parts: readonly string[];
}

export interface Model {
  id: ModelId;
  name: string;
  repo: string;
  revision: string;
  part: number;
  files: readonly ModelFile[];
  licence: string;
  licenceUrl: string;
  pageUrl: string;
}

export const DEFAULT_MODEL: ModelId = 'parakeet';
export const LIGHT_MODEL: ModelId = 'whisper';

export const MODELS: Readonly<Record<ModelId, Model>> = {
  parakeet: {
    id: 'parakeet',
    name: 'Parakeet v3',
    ...FILES.parakeet,
    part: PART,
    licence: 'CC-BY-4.0',
    licenceUrl: 'https://creativecommons.org/licenses/by/4.0/',
    pageUrl: 'https://huggingface.co/nvidia/parakeet-tdt-0.6b-v3',
  },
  whisper: {
    id: 'whisper',
    name: 'Whisper base',
    ...FILES.whisper,
    part: PART,
    licence: 'MIT',
    licenceUrl: 'https://github.com/openai/whisper/blob/main/LICENSE',
    pageUrl: 'https://huggingface.co/openai/whisper-base',
  },
};

export const isModel = (value: unknown): value is ModelId =>
  value === 'parakeet' || value === 'whisper';

export const urlOf = (model: Model, file: string): string =>
  `https://huggingface.co/${model.repo}/resolve/${model.revision}/${file}`;

export const bytesOf = (model: Model): number =>
  model.files.reduce((sum, file) => sum + file.bytes, 0);

// As the download says itself: 1 MB is a million bytes.
export const megabytes = (bytes: number): number => Math.round(bytes / 1e6);
