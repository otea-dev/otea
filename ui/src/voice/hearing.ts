// Whether the microphone is open or about to be, as the app's shell reads it: its own way to stop
// one that somehow has no box on screen (VoiceShell). The controller says it, and with it how loud
// the voice is now, which the bubble's mark follows: a number from 0 to 1, never the audio.

export interface Hearing {
  stop(): void;
}

let now: Hearing | null = null;
const listeners = new Set<() => void>();

export function publishHearing(hearing: Hearing | null): void {
  if (now === hearing) return;
  now = hearing;
  for (const listener of [...listeners]) listener();
}

export const hearing = (): Hearing | null => now;

export function subscribeHearing(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const ears = new Set<(level: number) => void>();

// The root mean square of a chunk, on a scale where ordinary speech fills most of the way.
export function publishLevel(samples: Float32Array): void {
  if (ears.size === 0 || samples.length === 0) return;
  let sum = 0;
  for (const value of samples) sum += value * value;
  const level = Math.min(1, Math.sqrt(Math.sqrt(sum / samples.length) / 0.25));
  for (const ear of ears) ear(level);
}

export function subscribeLevel(ear: (level: number) => void): () => void {
  ears.add(ear);
  return () => {
    ears.delete(ear);
  };
}
