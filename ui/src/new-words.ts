// The words and choices of the new item page's form, kept on this device as the assistant's box and
// the quick note keep theirs, with the life of the files beside them (kept-files.ts): per project,
// and per item when the new one is part of it; gone when the item is made, when the person closes
// the page, or after a month.
//
// The title and the description go from board to board; every other field is kept under its board
// and type, so what a page does not show is neither deleted nor written over.

import { dropAttempt } from './attempts.ts';
import { KEPT_MS } from './kept-files.ts';
import type { TypeView } from './types.ts';
import { draftStore, dropDraft, keepDraft, readDraft } from './views/detail/note-draft.ts';

const OWN = ['title', 'description'];

type Values = Record<string, string>;
export type BoardWords = {
  // The type last written on.
  type?: string | undefined;
  // The item picked there as «part of» (one the page was opened under is the page's own).
  partOf?: string | undefined;
  fields: Record<string, Values>;
};
export type NewWords = {
  // The board last written on.
  board: string;
  own: Values;
  boards: Record<string, BoardWords>;
};

export const newWordsKey = (project: string, parent: string | undefined): string =>
  parent === undefined ? `otea.new.${project}` : `otea.new.${project}.${parent}`;

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;
const text = (value: unknown) => (typeof value === 'string' ? value : undefined);
const strings = (value: unknown): Values =>
  Object.fromEntries(
    Object.entries(isObject(value) ? value : {}).filter(
      (entry): entry is [string, string] => typeof entry[1] === 'string',
    ),
  );
const boardWords = (value: unknown): BoardWords => {
  const { type, partOf, fields } = isObject(value) ? value : {};
  return {
    type: text(type),
    partOf: text(partOf),
    fields: Object.fromEntries(
      Object.entries(isObject(fields) ? fields : {}).map(([name, each]) => [name, strings(each)]),
    ),
  };
};

export function readNewWords(key: string): NewWords | undefined {
  try {
    const kept: unknown = JSON.parse(readDraft(draftStore(), key) || 'null');
    if (!isObject(kept)) return undefined;
    const { at, board, own, boards } = kept;
    if (typeof at !== 'number' || at <= Date.now() - KEPT_MS) return undefined;
    if (typeof board !== 'string' || !isObject(boards)) return undefined;
    return {
      board,
      own: strings(own),
      boards: Object.fromEntries(
        Object.entries(boards).map(([name, each]) => [name, boardWords(each)]),
      ),
    };
  } catch {
    return undefined;
  }
}

// What is kept for the fields of one type on one board, as far as it still fits them.
export function keptValues(
  words: NewWords | undefined,
  board: string,
  type: TypeView | undefined,
): Values {
  const kept = { ...words?.boards[board]?.fields[type?.name ?? ''], ...words?.own };
  return Object.fromEntries(
    (type?.fields ?? []).flatMap(({ name, values }): [string, string][] => {
      const word = kept[name];
      return word !== undefined && (!values || values.includes(word)) ? [[name, word]] : [];
    }),
  );
}

function write(key: string, words: NewWords): void {
  keepDraft(draftStore(), key, JSON.stringify({ at: Date.now(), ...words }));
}

// What the form holds on one board, beside what is kept of the others.
export function keepNewWords(
  key: string,
  on: {
    board: string;
    type: string | undefined;
    values: Values;
    partOf: string | undefined;
  },
): void {
  const left = readNewWords(key);
  const own = { ...left?.own };
  const fields: Values = {};
  for (const [name, value] of Object.entries(on.values))
    (OWN.includes(name) ? own : fields)[name] = value;
  const was = left?.boards[on.board]?.fields;
  write(key, {
    board: on.board,
    own,
    boards: {
      ...left?.boards,
      [on.board]: {
        type: on.type,
        partOf: on.partOf,
        fields: on.type === undefined ? (was ?? {}) : { ...was, [on.type]: fields },
      },
    },
  });
}

// Takes out what a page showed or an item took, and nothing else.
function take(key: string, own: Iterable<string>, of: (boards: NewWords['boards']) => void): void {
  const left = readNewWords(key);
  if (left) {
    for (const name of own) delete left.own[name];
    of(left.boards);
    const boards = Object.keys(left.boards);
    if (boards.length > 0 || Object.values(left.own).some((value) => value !== '')) {
      // The page opens next on a board that still holds something.
      write(key, { ...left, board: left.boards[left.board] ? left.board : (boards[0] ?? '') });
      return;
    }
  }
  dropDraft(draftStore(), key);
}

// What the page has shown since it opened, by project and the item it was opened under: closing it
// takes that, as it takes the files it showed.
type Shown = {
  project: string;
  parent: string | undefined;
  own: Set<string>;
  // The types shown of each board.
  boards: Map<string, Set<string>>;
};
const shown = new Map<string, Shown>();

export function showedNewWords(
  project: string | undefined,
  parent: string | undefined,
  board: string,
  type: TypeView | undefined,
): void {
  if (project === undefined || type === undefined) return;
  const key = newWordsKey(project, parent);
  const seen = shown.get(key) ?? { project, parent, own: new Set(), boards: new Map() };
  for (const { name } of type.fields) if (OWN.includes(name)) seen.own.add(name);
  seen.boards.set(board, (seen.boards.get(board) ?? new Set()).add(type.name));
  shown.set(key, seen);
}

export function openedNewPage(): void {
  shown.clear();
}

export function closedNewPage(): void {
  for (const [key, { project, parent, own, boards }] of shown) {
    take(key, own, (kept) => {
      for (const [board, types] of boards) {
        const words = kept[board];
        if (!words) continue;
        for (const type of types) delete words.fields[type];
        delete words.partOf;
        if (Object.keys(words.fields).length === 0) delete kept[board];
      }
    });
    dropAttempt(project, parent === undefined ? 'new' : `new.${parent}`);
  }
  shown.clear();
}

// The item was made: the title, the description and that board's fields went with it.
export function sentNewWords(key: string, board: string): void {
  take(key, OWN, (kept) => {
    delete kept[board];
  });
  shown.delete(key);
}
