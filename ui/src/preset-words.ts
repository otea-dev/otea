import { createContext, createElement, type ReactNode, useContext } from 'react';
import { blindPartsOf, sideWord } from './evidence.ts';
import { language, t } from './i18n/i18n.ts';
import type { Evidence, TypeView } from './types.ts';

// The words a preset wrote (its types, states and fields), in the language on screen when the
// preset labels them in it (`labels: { es: … }`), and as written otherwise. A language labels all
// of a preset or none of it, so a screen never mixes the two. The key stays what the CLI, agents
// and the history use; where a label shows, the key is its tooltip (keyTitle).

function wordsOf(type: TypeView | undefined) {
  return type?.labels?.[language()];
}

// A step's hidden id (core/board/ids.ts: a kind letter and seven base-36 characters, with
// `__review` or `__yours` for its review): never a word for a person. A board the page does not
// have yet leaves a state with no label, and the id showed («sgp22f0j__review»). A bare id is told
// from a preset's own key (`starting`) by holding a digit, which nine ids in ten do.
const HIDDEN_STATE = /^s[0-9a-z]{7}(__review|__yours)$|^s(?=[a-z]*[0-9])[0-9a-z]{7}$/;

function unnamed(state: string): string {
  return HIDDEN_STATE.test(state) ? '…' : state;
}

// A step's review compiles to `<step>__review` and is worded with the step's own name («Do it»),
// which is the agents' step: said alone it put a change waiting for the person under the agents'
// word (D-74bb9f). The review is the person's turn, so it says so; a preset that words its review
// state differently from its step keeps its words.
const REVIEW_STATE = /^(.+)__review$/;

function reviewWord(state: string, word: (key: string) => string | undefined): string | undefined {
  const step = REVIEW_STATE.exec(state)?.[1];
  if (step === undefined) return undefined;
  const own = word(state);
  const stepWord = word(step);
  if (own !== undefined && stepWord !== undefined && own !== stepWord) return undefined;
  const said = own ?? stepWord;
  return said === undefined ? undefined : t('state.inReview', { step: said });
}

export function stateWord(type: TypeView | undefined, state: string): string {
  const states = wordsOf(type)?.states;
  return reviewWord(state, (key) => states?.[key]) ?? states?.[state] ?? unnamed(state);
}

// The words of the board's language a kept state name is said in (the board's, the agent's, not the
// screen's): from its type's labels, or from the board itself (boardSpeech). What it lacks, the
// screen's words say.
export type KeptWords = { done?: string; dropped?: string; inReview?: string };

// What a type's labels say of Done and Dropped; they are the board's own, on every screen.
export function keptWords(type: TypeView | undefined): KeptWords {
  const states = wordsOf(type)?.states;
  return {
    ...(states?.done ? { done: states.done } : {}),
    ...(states?.dropped ? { dropped: states.dropped } : {}),
  };
}

// A state name an event kept when it was written (stateName, toName): Done and Dropped as the CLI
// prints them (in English), a review in the board's language (Refinar (en revisión), or (in review)
// on an English board). Said in the board's language (`words`), as its agent reads it; a board
// that is not at hand leaves the screen's.
export function keptStateWord(name: string, words: KeptWords = {}): string {
  if (name === 'Done') return words.done ?? t('node.done');
  if (name === 'Dropped') return words.dropped ?? t('node.discarded');
  const motive = /^Dropped \((.+)\)$/.exec(name);
  if (motive?.[1]) return motive[1];
  const review = /^(.+) \((?:in review|en revisión)\)$/.exec(name);
  if (review?.[1])
    // Kept in the board's own language already: only a board at hand can say it in its words.
    return words.inReview ? `${review[1]} (${words.inReview})` : name;
  return name;
}

// A state named across a collection's types (a group of the list by state): the first label for it.
export function stateWordIn(types: readonly TypeView[], state: string): string {
  const first = (key: string) => types.map((type) => wordsOf(type)?.states[key]).find(Boolean);
  return reviewWord(state, first) ?? first(state) ?? unnamed(state);
}

// The type's name as people read it: its label in the language on screen, or the preset's label.
export function typeWord(type: TypeView | undefined, fallback: string): string {
  return wordsOf(type)?.label ?? type?.label ?? fallback;
}

// A field's label in the language on screen, or undefined when the preset gives none in it.
export function fieldWord(type: TypeView | undefined, field: string): string | undefined {
  return wordsOf(type)?.fields[field] ?? type?.fields.find((f) => f.name === field)?.label;
}

// A field's value in words in the language on screen, or as written.
// A checklist or a multi choice holds a JSON list of its options' ids: said as their names.
export function valueWord(type: TypeView | undefined, field: string, value: string): string {
  const words = wordsOf(type)?.values?.[field];
  return words ? said(words, value) : value;
}

// A value named across a collection's types: the first word for it.
export function valueWordIn(types: readonly TypeView[], field: string, value: string): string {
  const words = types.map((type) => wordsOf(type)?.values?.[field]).filter(Boolean);
  const named = words.find((each) => each?.[value]);
  if (named) return named[value] ?? value;
  const [first] = words;
  return first ? said(first, value) : value;
}

function said(words: Readonly<Record<string, string>>, value: string): string {
  const one = words[value];
  if (one !== undefined) return one;
  const ids = idList(value);
  return ids ? ids.map((id) => words[id] ?? id).join(', ') : value;
}

// The ids of a JSON list of strings, or undefined for anything else.
function idList(value: string): string[] | undefined {
  if (!value.startsWith('[')) return undefined;
  try {
    const list: unknown = JSON.parse(value);
    return Array.isArray(list) && list.every((id) => typeof id === 'string') ? list : undefined;
  } catch {
    return undefined;
  }
}

// The key as a tooltip, when what is shown is its label.
export function keyTitle(shown: string, key: string): string | undefined {
  return shown === key ? undefined : key;
}

// The type of the item a part of the screen is about, for what inside it names states (moves,
// the line under them) without being handed the type.
const ItemTypeContext = createContext<TypeView | undefined>(undefined);

export function ItemTypeScope({
  type,
  children,
}: {
  type: TypeView | undefined;
  children?: ReactNode;
}) {
  return createElement(ItemTypeContext.Provider, { value: type }, children);
}

// The side of a compare a file is, in words, for the item in scope: A and B on a blind one.
export function useSideWord(): (e: Pick<Evidence, 'role' | 'module'>) => string | null {
  const type = useContext(ItemTypeContext);
  const blind = blindPartsOf(type);
  return (e) => sideWord(e, blind);
}

// Whether a file is of a compare judged blind, for the item in scope.
export function useBlind(): (e: Pick<Evidence, 'module'>) => boolean {
  const blind = blindPartsOf(useContext(ItemTypeContext));
  return (e) => e.module !== null && blind.has(e.module);
}

// A value's word for the item in scope.
export function useValueWord(): (field: string, value: string) => string {
  const type = useContext(ItemTypeContext);
  return (field, value) => valueWord(type, field, value);
}

// A state's word for the item in scope.
export function useStateWord(): (state: string) => string {
  const type = useContext(ItemTypeContext);
  return (state) => stateWord(type, state);
}
