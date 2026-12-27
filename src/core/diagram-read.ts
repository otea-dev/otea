// How a `.diagram.json` is read: each value checked, a refusal that names the place.

import { DIAGRAM_LIMITS } from './diagram-limits.ts';
import { DIAGRAM_ID } from './note-place.ts';
import { oneLine } from './quote.ts';

export class Unreadable extends Error {}

export function fail(why: string): never {
  throw new Unreadable(why);
}

export type Entry = Record<string, unknown>;

export const isEntry = (value: unknown): value is Entry =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export function entriesOf(raw: Entry, key: string, what: string, max: number): Entry[] {
  const list = raw[key];
  if (list === undefined || list === null) return [];
  if (!Array.isArray(list)) fail(`"${key}" must be a list`);
  if (list.length > max)
    fail(
      `it has ${list.length} ${what}s: at most ${max}, so it can still be read (split it into several diagrams)`,
    );
  return list.map((each, at) =>
    isEntry(each) ? each : fail(`${what} ${at + 1}: it must be an object`),
  );
}

export function textOf(entry: Entry, key: string, at: string, max: number): string | undefined {
  const value = entry[key];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string') fail(`${at}: "${key}" must be text`);
  if (value.length > max) fail(`${at}: "${key}" is over ${max} characters`);
  return oneLine(value) || undefined;
}

export const optional = <K extends string, V>(key: K, value: V | undefined) =>
  (value === undefined ? {} : { [key]: value }) as { [P in K]?: V };

// The id of an entry, one of its own among those of its list.
export function idOf(entry: Entry, what: string, at: number, seen: Set<string>): string {
  const { id } = entry;
  if (id === undefined || id === null || id === '') fail(`${what} ${at + 1}: it needs an id`);
  if (typeof id !== 'string' || !DIAGRAM_ID.test(id))
    fail(
      `${what} ${at + 1}: its id must be 1 to ${DIAGRAM_LIMITS.id} letters, digits or _ . : - # >`,
    );
  if (seen.has(id)) fail(`${what} ${id}: the id is used twice`);
  seen.add(id);
  return id;
}
