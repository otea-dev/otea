import { createElement, Fragment, type ReactNode, useSyncExternalStore } from 'react';
import { flushSync } from 'react-dom';
import { reducedMotion } from '../motion.ts';
import { en } from './en.ts';
import { es } from './es.ts';

// The interface's own words, in English and Spanish. Only the chrome: what a preset names (states,
// fields, types, descriptions) is shown as written, or in the preset's own labels for the language
// on screen (preset-words.ts). Item content is never translated. The CLI and the API stay in
// English: a server's refusal is worded here from its code and details (refusals.ts), and its
// English message is shown only for a refusal this UI does not know.

export type Language = 'en' | 'es';

export const LANGUAGES: readonly Language[] = ['en', 'es'];

// A message with one form per plural category of the language; `other` is always there. The
// number that picks the form is the `{count}` param.
export type Plural = Readonly<Partial<Record<Intl.LDMLPluralRule, string>> & { other: string }>;

type Source = typeof en;

export type MessageKey = keyof Source;

// Every language holds every key, and a plural wherever English has one: a missing or misshaped
// Spanish message fails the typecheck.
export type Catalog = { readonly [K in MessageKey]: Source[K] extends string ? string : Plural };

const CATALOGS: Readonly<Record<Language, Catalog>> = { en, es };

// The params a message takes: the `{name}` holes of every form, and `count` for a plural.
type Holes<S> = S extends `${string}{${infer Name}}${infer Rest}` ? Name | Holes<Rest> : never;
type HolesOf<M> = M extends string ? Holes<M> : Holes<M[keyof M]> | 'count';
type Args<K extends MessageKey, V> = [HolesOf<Source[K]>] extends [never]
  ? []
  : [params: { readonly [N in HolesOf<Source[K]>]: N extends 'count' ? number : V }];

// A message without holes: the kind a table of labels holds, to say with t(key) alone.
export type PlainKey = {
  [K in MessageKey]: [HolesOf<Source[K]>] extends [never] ? K : never;
}[MessageKey];

let current: Language = 'en';
const listeners = new Set<() => void>();
const plurals = new Map<Language, Intl.PluralRules>();

export function language(): Language {
  return current;
}

function form(message: string | Plural, count: unknown): string {
  if (typeof message === 'string') return message;
  let rules = plurals.get(current);
  if (!rules) {
    rules = new Intl.PluralRules(current);
    plurals.set(current, rules);
  }
  const rule = rules.select(typeof count === 'number' ? count : 0);
  return message[rule] ?? message.other;
}

// A key computed at run time (a preset's own dek) may name no message: it reads as the key.
function pieces(key: MessageKey, params: Readonly<Record<string, unknown>>): unknown[] {
  return form(CATALOGS[current][key] ?? key, params.count)
    .split(/\{(\w+)\}/)
    .map((piece, index) => (index % 2 === 0 ? piece : (params[piece] ?? `{${piece}}`)));
}

// A message in the language on screen, its holes filled.
export function t<K extends MessageKey>(key: K, ...[params]: Args<K, string | number>): string {
  return pieces(key, params ?? {}).join('');
}

// A message whose holes hold elements (a <code>, a <b>), for JSX.
export function tx<K extends MessageKey>(key: K, ...[params]: Args<K, ReactNode>): ReactNode {
  // The pieces of one message never move: their place keys them.
  return pieces(key, params ?? {}).map((piece, index) =>
    createElement(Fragment, { key: index }, piece as ReactNode),
  );
}

// Words a preset wrote that its labels do not cover (a layout entry's label), shown as written, or
// in the language on screen when given in it. Types, states and fields go through preset-words.ts.
export function presetText(text: string, labels?: Readonly<Partial<Record<Language, string>>>) {
  return labels?.[current] ?? text;
}

// Several values as one phrase: `a, b and c` in the language on screen.
export function listOf(values: readonly string[]): string {
  return new Intl.ListFormat(current, { type: 'conjunction' }).format(values);
}

// "Rechazado, Duplicado o No se arreglará": a list where one of them is meant.
export function listOr(values: readonly string[]): string {
  return new Intl.ListFormat(current, { type: 'disjunction' }).format(values);
}

// A word of a board set inside the desk's own sentence, so that it reads as the board's and not as
// the sentence's: «Do it» in Spanish, “Do it” in English.
export function quoted(word: string): string {
  return current === 'es' ? `«${word}»` : `“${word}”`;
}

export function isLanguage(value: unknown): value is Language {
  return LANGUAGES.includes(value as Language);
}

// The language to start in: one asked for in the address (`?lang=es`), then the one chosen before,
// then the first the browser prefers that Otea speaks (any es-* is es), then English.
export function chooseLanguage({
  asked,
  stored,
  preferred,
}: {
  asked?: string | null | undefined;
  stored?: string | null | undefined;
  preferred?: readonly string[] | undefined;
}): Language {
  if (isLanguage(asked)) return asked;
  if (isLanguage(stored)) return stored;
  const spoken = (preferred ?? []).map((tag) => tag.split('-')[0]?.toLowerCase()).find(isLanguage);
  return spoken ?? 'en';
}

export const LANGUAGE_KEY = 'otea.language';

// Reading window.localStorage itself can throw when site data is blocked.
function readStored(): string | null {
  try {
    return window.localStorage.getItem(LANGUAGE_KEY);
  } catch {
    return null;
  }
}

function store(next: Language): void {
  try {
    window.localStorage.setItem(LANGUAGE_KEY, next);
  } catch {
    // The language still applies to this tab; it just will not be remembered.
  }
}

function apply(next: Language): void {
  current = next;
  if (typeof document !== 'undefined') document.documentElement.lang = next;
  for (const listener of listeners) listener();
}

// The switch in flight, and the language the page should end on: a skipped switch's late update
// applies the latest choice, never its own.
let switching: ViewTransition | undefined;
let wanted: Language = current;

// Switches the interface's language and remembers it in this browser; any control calls it. The page
// rewrites itself in place, scroll, selection and drafts kept: a 200 ms crossfade (a View
// Transition over the page, so whatever reads the same in both languages stays still), or at once
// under reduced motion and where the browser has no View Transitions.
export function setLanguage(next: Language): void {
  store(next);
  wanted = next;
  if (next === current && !switching) return;
  switching?.skipTransition();
  if (
    typeof document === 'undefined' ||
    typeof document.startViewTransition !== 'function' ||
    reducedMotion()
  ) {
    apply(next);
    return;
  }
  const root = document.documentElement;
  root.setAttribute('data-language-switching', '');
  // React renders the new words inside the update, so the new snapshot holds them.
  const transition = document.startViewTransition(() => flushSync(() => apply(wanted)));
  switching = transition;
  transition.finished
    .catch(() => {})
    .finally(() => {
      if (switching !== transition) return;
      switching = undefined;
      root.removeAttribute('data-language-switching');
    });
}

// What Preferences offers: a language of its own, or auto, which follows the browser.
export type LanguageChoice = Language | 'auto';

// The choice this browser made: the language it remembers, auto when it remembers none.
export function languageChoice(): LanguageChoice {
  const stored = readStored();
  return isLanguage(stored) ? stored : 'auto';
}

// Applies a choice from Preferences, through setLanguage. Auto then forgets the remembered language,
// so the browser's applies from now on.
export function chooseLanguageSetting(choice: LanguageChoice): void {
  setLanguage(choice === 'auto' ? browserLanguage() : choice);
  if (choice !== 'auto') return;
  try {
    // They chose, if only to follow the browser: there is nothing left to tell them.
    window.localStorage.setItem(CARD_KEY, 'seen');
    window.localStorage.removeItem(LANGUAGE_KEY);
  } catch {
    // Nothing can be remembered: the browser's language applies either way.
  }
}

// The language auto would pick in this browser.
export function browserLanguage(): Language {
  return chooseLanguage({ preferred: typeof navigator === 'undefined' ? [] : navigator.languages });
}

// What says this device knows where the language is changed: it chose one here, or it was told,
// by the guide's box or by the first-run card Otea had before it (whose key this is). A fact of this
// browser only: the computer and the person's other devices are never told it.
const CARD_KEY = 'otea.languageNote';

function cardSeen(): boolean {
  try {
    return window.localStorage.getItem(CARD_KEY) !== null;
  } catch {
    return false;
  }
}

export const languageSettled = (): boolean => isLanguage(readStored()) || cardSeen();

// The guide's box about the language was read on this device.
export function keepLanguageTold(): void {
  try {
    window.localStorage.setItem(CARD_KEY, 'seen');
  } catch {
    // Nothing can be remembered: the computer's gap still keeps it from coming back at once.
  }
}

// «Mostrarlas de nuevo», pressed on this device: told here again while nothing is chosen.
export function forgetLanguageTold(): void {
  try {
    window.localStorage.removeItem(CARD_KEY);
  } catch {
    // Nothing was remembered.
  }
}

// The browser's tag Otea took its language from, while there is something to tell of it: Otea chose
// by itself (nothing asked in the address, nothing chosen before), this device was never told, and
// the language is not English. The guide's moment about it says it, once on each device.
export function autoLanguageTag(): string | undefined {
  if (languageSettled()) return undefined;
  const preferred = typeof navigator === 'undefined' ? [] : navigator.languages;
  const auto = chooseLanguage({ preferred });
  if (auto === 'en' || auto !== current) return undefined;
  return preferred.find((tag) => tag.split('-')[0]?.toLowerCase() === auto);
}

// Once, before the first render: `?lang=` is read and remembered, so the address can drop it.
export function startLanguage(): void {
  const asked = new URLSearchParams(window.location.search).get('lang');
  const stored = readStored();
  if (isLanguage(asked)) store(asked);
  const chosen = chooseLanguage({ asked, stored, preferred: navigator.languages });
  wanted = chosen;
  apply(chosen);
}

// The language on screen; a component that reads it renders again when it changes.
export function useLanguage(): Language {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    language,
    language,
  );
}
