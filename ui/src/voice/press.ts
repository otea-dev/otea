// The one tap on a microphone that is still on its way. Between the tap and the listening there are
// waits (dictation's own code, what is on the device, the microphone itself), and meanwhile the tap
// can stop being wanted: its box closed, left or changed, the page hidden, another tap, Cancel.
// Whoever waited asks `alive()` when it comes back, and goes no further if not. Part of the app's
// first load: the first tap comes before the rest of dictation does.

export interface Press {
  alive(): boolean;
}

let pending: { id: object; press: Press } | null = null;
const listeners = new Set<() => void>();

const changed = () => {
  for (const listener of [...listeners]) listener();
};

// A new tap: the one before it is over.
export function startPress(id: object): Press {
  const press: Press = { alive: () => pending?.press === press };
  pending = { id, press };
  changed();
  return press;
}

// The tap of this box (or whichever there is) is not wanted any more.
export function dropPress(id?: object): void {
  if (!pending || (id && pending.id !== id)) return;
  pending = null;
  changed();
}

// The tap got where it was going.
export function settlePress(press: Press): void {
  if (press.alive()) dropPress();
}

export const pressingId = (): object | null => pending?.id ?? null;

export function subscribePress(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') dropPress();
  });
}
