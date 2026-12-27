import { lstatSync, realpathSync } from 'node:fs';
import { basename, dirname, join, relative } from 'node:path';
import type { Words } from './words.ts';

// What the person reads of a request for permission, one way for every connector: all that a yes
// would allow. What Otea does not know of a request is shown as it came, never left out; and what a
// long command or text could push out of sight stands over it.

// biome-ignore lint/suspicious/noExplicitAny: a program's request, checked field by field
type Line = any;

// `alone`: the command, when it is the whole of the request. Only then may Otea answer by itself.
export type Told = { what: string; alone?: string };

export const toldRun = (command: string, notes: readonly string[]): Told => ({
  what: [...notes, command].join('\n'),
  ...(notes.length === 0 ? { alone: command } : {}),
});

// A name or a path is one line: more than one could pass for another thing asked.
export const oneLine = (text: string): string =>
  /[\r\n]/.test(text) ? JSON.stringify(text) : text;

// Of a text longer than this, how much of it is not shown.
const LONG = 20_000;
// The lines around a change that say where it is.
const AROUND = 3;

const OUT = /^old_?(string|str|text)$/i;
const IN = /^(new_?(string|str|text|source)|content)$/i;

// The text a tool takes out of a file and the one it puts in, by the only name that says so.
function textOf(input: Line, name: RegExp): [string, string] | undefined {
  const found = Object.entries(input ?? {}).filter(
    (each): each is [string, string] =>
      name.test(each[0]) && typeof each[1] === 'string' && each[1] !== '',
  );
  return found.length === 1 ? found[0] : undefined;
}

// What is told of a text, a value or a request's fields, with Otea's own words in `words`.
export function toldIn(words: Words) {
  const parts = (text: string): { notice: string[]; shown: string } =>
    text.length > LONG
      ? { notice: [words.firstOf(LONG, text.length)], shown: text.slice(0, LONG) }
      : { notice: [], shown: text };

  const cut = (text: string): string => {
    const { notice, shown } = parts(text);
    return [...notice, shown].join('\n');
  };

  // A value as it came, with every key: a long text in it is cut by itself.
  const asCame = (value: unknown): string =>
    JSON.stringify(value, (_, each) => {
      if (typeof each !== 'string') return each;
      const { notice, shown } = parts(each);
      return [...notice, shown].join(' ');
    });

  // The lines of a text, each marked as what goes in, goes out or stays: none can pass for
  // something else.
  const marked = (mark: '+' | '-' | ' ', text: string): string => {
    const { notice, shown } = parts(text);
    const lines = shown.replace(/\n$/, '').split('\n');
    return [...notice, ...lines.map((line) => `${mark} ${line}`)].join('\n');
  };

  // What goes out of a text and what comes in, from the first line that changes to the last.
  function changedLines(before: string, after: string): string[] {
    if (before === after) return [];
    if (after === '') return [marked('-', before), words.leftEmpty];
    if (before === '') return [marked('+', after)];
    const lineEnd = before.endsWith('\n') && after.endsWith('\n') ? -1 : undefined;
    const [out, into] = [before, after].map((text) => text.slice(0, lineEnd).split('\n')) as [
      string[],
      string[],
    ];
    const most = Math.min(out.length, into.length);
    let head = 0;
    while (head < most && out[head] === into[head]) head++;
    let tail = 0;
    while (tail < most - head && out.at(-1 - tail) === into.at(-1 - tail)) tail++;
    const lines = (mark: '+' | '-' | ' ', some: string[]) =>
      some.length ? [marked(mark, some.join('\n'))] : [];
    return [
      ...lines(' ', out.slice(Math.max(0, head - AROUND), head)),
      ...lines('-', out.slice(head, out.length - tail)),
      ...lines('+', into.slice(head, into.length - tail)),
      ...lines(' ', out.slice(out.length - tail).slice(0, AROUND)),
    ];
  }

  // What a tool is given besides what is `told` already: the text it takes out of a file and the one
  // it puts in by lines, everything else as it came.
  function given(input: Line, told: readonly string[] = []): string[] {
    if (input === undefined || input === null) return [];
    if (typeof input !== 'object' || Array.isArray(input)) return [asCame(input)];
    const out = textOf(input, OUT);
    const into = textOf(input, IN);
    const others = Object.entries(input).filter(
      ([key]) => !told.includes(key) && key !== out?.[0] && key !== into?.[0],
    );
    return [
      ...(others.length ? [asCame(Object.fromEntries(others))] : []),
      ...(out ? [marked('-', out[1])] : []),
      ...(into ? [marked('+', into[1])] : []),
    ];
  }

  // The fields of a request that Otea does not know.
  function unknown(from: Line, known: readonly string[]): string[] {
    const rest = Object.entries(from ?? {}).filter(
      ([key, value]) => !known.includes(key) && value !== null && value !== undefined,
    );
    return rest.length ? [`${words.also}: ${asCame(Object.fromEntries(rest))}`] : [];
  }

  return { cut, asCame, marked, changedLines, given, unknown };
}

// Whether the texts a tool is given say this change of a file whole.
export function says(input: Line, before: string, after: string): boolean {
  const into = textOf(input, IN)?.[1];
  const out = textOf(input, OUT)?.[1];
  if (into === undefined) return false;
  if (out === undefined) return before === '' && after === into;
  // In every place only where the input says so, which is shown.
  const all = Object.entries(input).some(
    ([key, value]) => /^replace_?all$/i.test(key) && value === true,
  );
  return after === (all ? before.replaceAll(out, () => into) : before.replace(out, () => into));
}

const isThere = (path: string): boolean => {
  try {
    return lstatSync(path) !== undefined;
  } catch (error) {
    return !['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? '');
  }
};

// The real place of a path that may not exist yet: of the deepest part of it that does. None when a
// link on the way leads nowhere: what is written through it lands wherever it points.
export function placeOf(path: string): string | undefined {
  try {
    return realpathSync.native(path);
  } catch {
    if (isThere(path)) return undefined;
    const holder = dirname(path);
    const place = holder === path ? path : placeOf(holder);
    return place && join(place, basename(path));
  }
}

export function samePlace(one: unknown, other: string): boolean {
  if (typeof one !== 'string') return false;
  const [mine, theirs] = [placeOf(one), placeOf(other)];
  return mine !== undefined && theirs !== undefined && relative(mine, theirs) === '';
}
