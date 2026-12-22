// Whether the microphone is open or about to be, as the app's shell reads it: its own way to stop
// one that somehow has no box on screen (VoiceShell). The controller says it.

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
