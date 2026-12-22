// What a page and the computer that transcribes for it say to each other (computer.ts and
// src/server/voice-api.ts). Audio goes as 16 kHz mono 16-bit little-endian samples, in pieces; words
// come back with the answer to each piece.
import type { ModelId } from './catalog.ts';
import type { EngineFailure } from './engine.ts';
import type { Part } from './live.ts';

// The samples of one piece: what is sent every quarter second, and the most one request takes (2 s).
export const PIECE = 4000;
export const MAX_PIECE = 32000;

export interface ModelState {
  bytes: number;
  total: number;
  complete: boolean;
}

export interface ComputerView {
  // Whether whoever asks may delete the models: the computer's desk, not a paired phone.
  deletable: boolean;
  // Said only when its processor cannot run them.
  cpu?: false;
  models: Record<ModelId, ModelState>;
  // The downloads under way, and those that stopped on their own.
  downloading: Partial<Record<ModelId, { loaded: number; total: number }>>;
  failed: Partial<Record<ModelId, 'network' | 'corrupt' | 'full'>>;
}

export interface Heard {
  // The samples of this dictation the computer has, counted from its first.
  received: number;
  // The first of them not yet written firm: from there the page keeps the audio, to send it again
  // if the computer loses the dictation.
  from: number;
  parts: Part[];
  error?: EngineFailure;
}

export interface Ended {
  text: string;
  error?: EngineFailure;
}

export function toPcm(samples: Float32Array): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(samples.length * 2);
  const view = new DataView(out.buffer);
  for (let i = 0; i < samples.length; i++) {
    const value = Math.max(-1, Math.min(1, samples[i] ?? 0));
    view.setInt16(i * 2, Math.round(value * 32767), true);
  }
  return out;
}

export function fromPcm(bytes: Uint8Array): Float32Array {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out = new Float32Array(bytes.byteLength >> 1);
  for (let i = 0; i < out.length; i++) out[i] = view.getInt16(i * 2, true) / 32768;
  return out;
}
