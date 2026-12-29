import type { KeyboardEvent } from 'react';

// What the assistant view's side holds: the topics or the rules. The one the person last pressed is
// kept on the device.
export type Shelf = 'topics' | 'rules';

const KEY = 'otea.side';

export function storedShelf(): Shelf {
  try {
    return window.localStorage.getItem(KEY) === 'rules' ? 'rules' : 'topics';
  } catch {
    return 'topics';
  }
}

export function storeShelf(shelf: Shelf): void {
  try {
    window.localStorage.setItem(KEY, shelf);
  } catch {
    // A browser that keeps nothing starts on the topics.
  }
}

// The arrows, Home and End over a row of tabs: the next one is picked and takes the focus.
export function tabKeys<V extends string>(
  values: readonly V[],
  current: V,
  idOf: (value: V) => string,
  pick: (value: V) => void,
) {
  return (event: KeyboardEvent) => {
    const at = values.indexOf(current);
    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    const to = step
      ? values[(at + step + values.length) % values.length]
      : event.key === 'Home'
        ? values[0]
        : event.key === 'End'
          ? values.at(-1)
          : undefined;
    if (to === undefined) return;
    event.preventDefault();
    pick(to);
    document.getElementById(idOf(to))?.focus();
  };
}
