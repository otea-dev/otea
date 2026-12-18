import type { BoardDefinition } from './model.ts';

// A board said whole, one line per thing it holds, and what differs between two of them. It walks
// the definition as it is, so it needs no list of what can change: a setting the model learns
// tomorrow has its line the day it exists. The phone shows these before it publishes
// (phone-approval.ts): whatever the plan has no sentence for, the person can still read.

// Where a line lives: keys of the definition and the ids of what it goes into (steps, st_1, name).
export type Line = { path: string[]; value: string };
export type LineChange = { path: string[]; was: string | null; now: string | null };

// Not said: the shape's own version, and the words a template gave in other languages, which are
// Otea's and never an agent's (agent-draft.ts mergeDefinitions keeps the board's own).
const UNSAID: ReadonlySet<string> = new Set(['schema', 'snapshot']);

// What names an entry of a list that holds things: its id, or the part a handoff or the form asks.
function keyOf(entry: unknown): string | undefined {
  if (entry === null || typeof entry !== 'object') return undefined;
  const { id, ref } = entry as { id?: unknown; ref?: unknown };
  return typeof id === 'string' ? id : typeof ref === 'string' ? ref : undefined;
}

// The order of a list of things, as a line of its own.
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
        if (value.length > 0) out.push({ path, value: JSON.stringify(value) });
        return;
      }
      out.push({ path: [...path, ORDER], value: JSON.stringify(keys) });
      value.forEach((entry, i) => {
        walk(entry, [...path, keys[i] as string]);
      });
      return;
    }
    if (typeof value === 'object') {
      const own = path.at(-1);
      for (const [key, inner] of Object.entries(value)) {
        if (path.length === 0 && UNSAID.has(key)) continue;
        // The id an entry is already told by.
        if ((key === 'id' || key === 'ref') && inner === own) continue;
        walk(inner, [...path, key]);
      }
      return;
    }
    out.push({ path, value: String(value) });
  };
  walk(def, []);
  return out;
}

const place = (path: readonly string[]) => JSON.stringify(path);

// Every line that differs, in the draft's order, then what the draft no longer says.
export function changedLines(live: BoardDefinition, draft: BoardDefinition): LineChange[] {
  const before = new Map(boardLines(live).map((line) => [place(line.path), line]));
  const out: LineChange[] = [];
  for (const { path, value } of boardLines(draft)) {
    const was = before.get(place(path));
    before.delete(place(path));
    if (was?.value !== value) out.push({ path, was: was?.value ?? null, now: value });
  }
  for (const { path, value } of before.values()) out.push({ path, was: value, now: null });
  return out;
}
