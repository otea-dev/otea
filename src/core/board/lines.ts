import type { BoardDefinition } from './model.ts';

// A board said whole, one line per thing it holds, and what differs between two of them. It walks
// the definition as it is, so it needs no list of what can change: a setting the model learns
// tomorrow has its line the day it exists. The phone shows these before it publishes
// (phone-approval.ts): whatever the plan has no sentence for, the person can still read.

// Where a line lives: keys of the definition and the ids of what it goes into (steps, st_1, name).
// A value keeps its type: a text that looks like a list, or says «true», is still a text.
export type LineValue = string | number | boolean | string[];
export type Line = { path: string[]; value: LineValue };
export type LineChange = { path: string[]; was: LineValue | null; now: LineValue | null };

// Not said: the shape's own version, and the words a template gave in other languages, which are
// Otea's and never an agent's (agent-draft.ts mergeDefinitions keeps the board's own).
const UNSAID: ReadonlySet<string> = new Set(['schema', 'snapshot']);

// What names an entry of a list that holds things: its id, or the part a handoff or the form asks.
export function keyOf(entry: unknown): string | undefined {
  if (entry === null || typeof entry !== 'object') return undefined;
  const { id, ref } = entry as { id?: unknown; ref?: unknown };
  return typeof id === 'string' ? id : typeof ref === 'string' ? ref : undefined;
}

// Things kept by their id (the fields of a board): their order is a fact too, not only their values.
function keptById(value: object): boolean {
  const entries = Object.entries(value);
  return entries.length > 0 && entries.every(([id, entry]) => keyOf(entry) === id);
}

// The order of what a board lists, or keeps by id, as a line of its own.
export const ORDER = 'order';

export function boardLines(def: BoardDefinition): Line[] {
  const out: Line[] = [];
  const walk = (value: unknown, path: string[]): void => {
    if (value === undefined || value === null || value === '') return;
    if (Array.isArray(value)) {
      const keys = value.map(keyOf);
      const named =
        value.length > 0 &&
        keys.every((key) => key !== undefined) &&
        new Set(keys).size === keys.length;
      if (!named) {
        if (value.length === 0) return;
        const texts = value.every((one) => typeof one === 'string');
        out.push({ path, value: texts ? value : JSON.stringify(value) });
        return;
      }
      out.push({ path: [...path, ORDER], value: keys as string[] });
      value.forEach((entry, i) => {
        walk(entry, [...path, keys[i] as string]);
      });
      return;
    }
    if (typeof value === 'object') {
      if (keptById(value)) out.push({ path: [...path, ORDER], value: Object.keys(value) });
      const own = path.at(-1);
      for (const [key, inner] of Object.entries(value)) {
        if (path.length === 0 && UNSAID.has(key)) continue;
        // The id an entry is already told by.
        if ((key === 'id' || key === 'ref') && inner === own) continue;
        walk(inner, [...path, key]);
      }
      return;
    }
    out.push({
      path,
      value: typeof value === 'number' || typeof value === 'boolean' ? value : String(value),
    });
  };
  walk(def, []);
  return out;
}

const place = (path: readonly string[]) => JSON.stringify(path);
const same = (a: LineValue | undefined, b: LineValue) => JSON.stringify(a) === JSON.stringify(b);

// Every line that differs, in the draft's order, then what the draft no longer says.
export function changedLines(live: BoardDefinition, draft: BoardDefinition): LineChange[] {
  const before = new Map(boardLines(live).map((line) => [place(line.path), line]));
  const out: LineChange[] = [];
  for (const { path, value } of boardLines(draft)) {
    const was = before.get(place(path));
    before.delete(place(path));
    if (!same(was?.value, value)) out.push({ path, was: was?.value ?? null, now: value });
  }
  for (const { path, value } of before.values()) out.push({ path, was: value, now: null });
  return out;
}
