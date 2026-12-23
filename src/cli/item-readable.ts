import type { Item, ItemView } from '../app/items.ts';
import { liveBoardOf } from '../app/next.ts';
import type { Project } from '../app/project.ts';
import { DROPPED_NAME } from '../core/board/next.ts';
import { fieldsByName, stateName } from '../core/board/reading.ts';
import { readableEvent } from './names.ts';

// An item on a board as its reader says it: its step by name, its fields and choices by name, its
// moves and events by step names. Hidden ids stay in --json, as the keys a program reads.
export function readable<T extends Item>(project: Project, raw: T): T {
  // Each related item's step by name, on its own board.
  const related = (raw as unknown as Partial<ItemView>).relations;
  const item = (
    related
      ? {
          ...raw,
          relations: related.map((r) => {
            // A list's relations are bare refs (no collection or state): nothing to name.
            const { collection, state } = r as { collection?: unknown; state?: unknown };
            if (typeof collection !== 'string' || typeof state !== 'string') return r;
            const on = liveBoardOf(project, collection);
            return on ? { ...r, state: stateName(on.def, state) } : r;
          }),
        }
      : raw
  ) as T;
  const board = liveBoardOf(project, item.collection);
  if (!board) return item;
  const { def } = board;
  const named = (state: unknown) => stateName(def, String(state));
  const out: Record<string, unknown> = {
    ...item,
    state: named(item.state),
    fields: fieldsByName(def, item.fields),
  };
  const view = item as unknown as Partial<ItemView>;
  // A drop with each motive is a state of its own, all named Dropped: said once, with the motives.
  const motives = def.drop.motives.map(({ name }) => name);
  const moves = (list: ItemView['transitions']) => {
    const said = new Map<string, ItemView['transitions'][number] & { motives?: string[] }>();
    for (const move of list) {
      const to = named(move.to);
      if (said.has(to)) continue;
      const drop = to === DROPPED_NAME && motives.length > 0;
      said.set(to, { ...move, to, ...(drop ? { motives } : {}) });
    }
    return [...said.values()];
  };
  const partName = (ref: unknown) => def.parts[String(ref)]?.name ?? String(ref);
  if (view.transitions) out.transitions = moves(view.transitions);
  if (view.relayable) out.relayable = moves(view.relayable);
  if (view.missing) out.missing = view.missing.map(partName);
  if (view.evidence)
    out.evidence = view.evidence.map((entry) =>
      entry.module === null ? entry : { ...entry, module: partName(entry.module) },
    );
  if (view.events) out.events = view.events.map((event) => readableEvent(def, event));
  return out as T;
}
