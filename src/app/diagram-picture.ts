import { langOf } from '../core/board/reading.ts';
import { namesDiagram } from '../core/diagram-asked.ts';
import type { Actor } from '../core/item.ts';
import { selectEvidence } from '../store/queries.ts';
import type { Context } from './context.ts';
import { getItem } from './items.ts';
import { liveBoardOf } from './next.ts';

// The net for what `next` misses: an agent hands in a picture that says it is a diagram, and the
// item has no diagram of Otea's. It is told how to hand one in, never refused: a screenshot of a
// diagram may be what was meant. `handedIn`: the item is the person's now, so nothing more can be
// attached and the line says what to do if it comes back.
export function diagramPictureLine(
  ctx: Context,
  itemId: string,
  ids: readonly number[],
  actor: Actor,
  handedIn = false,
): string | undefined {
  if (actor.kind !== 'agent') return undefined;
  const all = selectEvidence(ctx.db, itemId);
  if (all.some(({ kind }) => kind === 'diagram')) return undefined;
  const names = all
    .filter(
      ({ id, kind, filename, caption }) =>
        ids.includes(id) && kind === 'image' && namesDiagram(filename, caption),
    )
    .map(({ filename }) => filename);
  if (names.length === 0) return undefined;
  const board = liveBoardOf(ctx, getItem(ctx, itemId).collection);
  const es = board !== undefined && langOf(board.def) === 'es';
  const what = names.join(', ');
  const file = es ? '<archivo>' : '<file>';
  const why = es
    ? `${what} parece la imagen de un diagrama. Otea dibuja los diagramas desde un archivo .mmd o .diagram.json, y así la persona comenta cada caja.`
    : `${what} looks like a picture of a diagram. Otea draws diagrams from a .mmd or .diagram.json file, so the person comments on each box.`;
  if (handedIn)
    return es
      ? `${why} La persona verá la imagen; si te devuelve ${itemId}, adjunta el archivo: --attach ${file}.diagram.json`
      : `${why} The person sees the picture; if they send ${itemId} back, attach the file: --attach ${file}.diagram.json`;
  return es
    ? `${why} Adjúntalo así: otea attach ${itemId} ${file}.diagram.json (o ${file}.mmd). Si la imagen es lo que querías (una captura), no hagas nada.`
    : `${why} Attach it like this: otea attach ${itemId} ${file}.diagram.json (or ${file}.mmd). If the picture is what you meant (a screenshot), do nothing.`;
}
