import { isClosed, positionOf, waysOf } from './engine.ts';
import type { BoardDefinition } from './model.ts';

// Where a board item's step leads it by default, as the engine reads the item: the lead that
// holds for it first (Pendientes' own to-dos lead to Hecho, P4-R3-6), else the next step. A state
// name (done for Hecho); undefined off a step being done.
export function boardThen(
  def: BoardDefinition,
  item: { state: string; fields: Readonly<Record<string, unknown>> },
): string | undefined {
  const at = positionOf(item.state);
  if (isClosed(at) || at.phase !== 'doing') return undefined;
  return waysOf(def, at.step, { fields: item.fields })[0];
}
