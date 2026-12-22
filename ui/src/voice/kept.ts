// Words that were heard for a box that was not there when they were ready (its screen was left, its
// panel closed, the question was answered). They wait on this device, under the box's name: they go
// in it when it is back, and until then the app's shell offers them, to copy or discard. Text only,
// never audio.

const PREFIX = 'otea.voice.left.';
// Boxes that became another (a topic joined into one): their words go to it, also later ones.
const MOVED = 'otea.voice.moved';

const listeners = new Set<() => void>();
const tell = () => {
  for (const listener of [...listeners]) listener();
};

// A project's boxes are its own: its page's path says which.
export const boxKey = (name: string): string =>
  `${typeof location === 'undefined' ? '' : location.pathname}#${name}`;

const read = (key: string): string => {
  try {
    return localStorage.getItem(key) ?? '';
  } catch {
    return '';
  }
};
const write = (key: string, value: string): void => {
  try {
    if (value === '') localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // A full or closed storage: there is nowhere to keep them.
  }
};

const moved = (): Record<string, string> => {
  try {
    const kept: unknown = JSON.parse(read(MOVED) || '{}');
    return typeof kept === 'object' && kept !== null ? (kept as Record<string, string>) : {};
  } catch {
    return {};
  }
};
const keepMoved = (map: Record<string, string>) =>
  write(MOVED, Object.keys(map).length === 0 ? '' : JSON.stringify(map));

// The box the words of this one go to now.
export function movedTo(box: string): string {
  const map = moved();
  const seen = new Set([box]);
  let at = box;
  for (let next = map[at]; next && !seen.has(next); next = map[at]) {
    seen.add(next);
    at = next;
  }
  return at;
}

export function keepWords(box: string, words: string): void {
  const key = PREFIX + movedTo(box);
  const before = read(key);
  write(key, before === '' ? words : `${before} ${words}`);
  tell();
}

// The words waiting for the box, which stop waiting.
export function takeWords(box: string): string {
  const words = read(PREFIX + box);
  if (words !== '') {
    write(PREFIX + box, '');
    tell();
  }
  return words;
}

export const hasWords = (box: string): boolean => read(PREFIX + box) !== '';

// One box became another: what waited for the first waits for the second, after its own.
export function moveWords(from: string, to: string): void {
  const map = moved();
  delete map[to];
  map[from] = to;
  keepMoved(map);
  const words = takeWords(from);
  if (words !== '') keepWords(to, words);
  else tell();
}

// The box is there again (a join undone): its words are its own.
export function backAgain(box: string): void {
  const map = moved();
  if (!(box in map)) return;
  delete map[box];
  keepMoved(map);
}

export interface Waiting {
  box: string;
  words: string;
}

// Every box of this project with words waiting.
export function waitingWords(): Waiting[] {
  const waiting: Waiting[] = [];
  const own = PREFIX + boxKey('');
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key?.startsWith(own)) {
        waiting.push({ box: key.slice(PREFIX.length), words: read(key) });
      }
    }
  } catch {
    // A closed storage holds nothing.
  }
  return waiting.sort((a, b) => a.box.localeCompare(b.box));
}

export function onWords(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
