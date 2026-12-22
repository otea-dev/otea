// Words that were heard for a box that was not there when they were ready (its screen was left, its
// panel closed, the question was answered). They wait on this device, under the box's name: they go
// in it when it is back, and until then the app's shell offers them, to copy or discard. Text only,
// never audio.
import { insertAt } from './words.ts';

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

// What waits for a box: the words dictated, what the box held of them when it went (`was`, which a
// box that keeps its draft still has) and what it should hold (`now`).
export interface Kept {
  words: string;
  was: string;
  now: string;
}

const entry = (key: string): Kept | null => {
  try {
    const kept = JSON.parse(read(key) || 'null') as Kept | null;
    return typeof kept?.words === 'string' ? kept : null;
  } catch {
    return null;
  }
};

export function keepWords(box: string, words: string, was = '', now = words): void {
  const key = PREFIX + movedTo(box);
  const before = entry(key);
  write(
    key,
    JSON.stringify(
      before
        ? {
            words: `${before.words} ${words}`,
            was: before.was,
            now: `${before.now} ${words}`,
          }
        : { words, was, now },
    ),
  );
  tell();
}

// The words waiting for the box, which stop waiting.
export function takeWords(box: string): Kept | null {
  const kept = entry(PREFIX + box);
  if (read(PREFIX + box) !== '') {
    write(PREFIX + box, '');
    tell();
  }
  return kept;
}

// The box's text with what waited for it. Where the box still has what it held when it went, that
// piece becomes the piece with the words in it, so what was already written is not written again.
// With it gone (sent, or no draft kept), they go at the end, whatever else the box reads: a word is
// never left out for looking like one that is there.
export function reconciled(value: string, { words, was, now }: Kept): string {
  if (was !== '' && value.includes(was)) return value.replace(was, () => now);
  return insertAt(value, value.length, value.length, words).value;
}

export const hasWords = (box: string): boolean => read(PREFIX + box) !== '';

// One box became another: what waited for the first waits for the second, after its own.
export function moveWords(from: string, to: string): void {
  const map = moved();
  delete map[to];
  map[from] = to;
  keepMoved(map);
  const kept = takeWords(from);
  if (kept) keepWords(to, kept.words, kept.was, kept.now);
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
        const kept = entry(key);
        if (kept) waiting.push({ box: key.slice(PREFIX.length), words: kept.words });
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
