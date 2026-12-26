import { itemAsksDiagram } from '../core/board/next.ts';
import type { Context } from './context.ts';
import { asksDiagram, styleUnasked } from './diagram-style.ts';
import { getItem } from './items.ts';
import { withMachine } from './machine.ts';
import { liveBoardOf } from './next.ts';
import type { Env } from './project.ts';

// What the assistant is told, by the command that shows it an item whose board asks for a diagram,
// or whose own words do (it made it, or its wait brought it): ask once how the person likes them,
// and never wait for the answer. Said only while there is something to ask, by the command and not by the assistant's own
// text, so it reaches it whatever harness it runs in. It never fails the command that carries it.
export function styleHint(ctx: Context, env: Env, ids: readonly string[]): string | undefined {
  try {
    const drawn = ids.some((id) => {
      const item = getItem(ctx, id);
      const board = liveBoardOf(ctx, item.collection);
      return board !== undefined && (asksDiagram(board.def) || itemAsksDiagram(board.def, item));
    });
    if (!drawn || !withMachine(env, styleUnasked)) return undefined;
    return 'A diagram will be handed in here and the person has not said how they like them. Ask once, now: otea say "<the question, one sentence in their language>" --diagram-style (Otea adds four drawn answers). Do not wait for it: with no answer the diagram is made in colour.';
  } catch {
    return undefined;
  }
}
