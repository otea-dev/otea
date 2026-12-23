// Whether the microphone is open or about to be, as the app's shell reads it: its own way to stop
// one that somehow has no box on screen (VoiceShell). The controller says it, and also the audio
// held that no box may be showing, and the speech that will not be written.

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

// Both of the above.
export function subscribeHearing(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

// Audio the computer has not written, held for another try.
export interface Held {
  write(): void;
  discard(): void;
}

let kept: Held | null = null;

export function publishHeld(held: Held | null): void {
  if (kept === held) return;
  kept = held;
  for (const listener of [...listeners]) listener();
}

export const held = (): Held | null => kept;

const losses = new Set<() => void>();

// Speech that will not be written and that the person did not let go of.
export function publishLost(): void {
  for (const listener of [...losses]) listener();
}

export function subscribeLost(listener: () => void): () => void {
  losses.add(listener);
  return () => {
    losses.delete(listener);
  };
}
