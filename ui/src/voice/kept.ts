// Words that were heard for a box that was not there any more when they were ready (its view was
// left, its sheet closed, another topic was opened). They wait on this device, under the box's
// name, and go in it when it is back.

const PREFIX = 'otea.voice.left.';

const listeners = new Set<() => void>();

const read = (name: string): string => {
  try {
    return localStorage.getItem(PREFIX + name) ?? '';
  } catch {
    return '';
  }
};

export function keepWords(name: string, words: string): void {
  const before = read(name);
  try {
    localStorage.setItem(PREFIX + name, before === '' ? words : `${before} ${words}`);
  } catch {
    // A full or closed storage: there is nowhere to keep them.
  }
  for (const listener of listeners) listener();
}

// The words waiting for the box, which stop waiting.
export function takeWords(name: string): string {
  const words = read(name);
  if (words === '') return '';
  try {
    localStorage.removeItem(PREFIX + name);
  } catch {
    // As above.
  }
  return words;
}

// Called when words start waiting, for a box already back when they were ready.
export function onWords(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
