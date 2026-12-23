import { OteaError } from '../core/errors.ts';
import type { Actor } from '../core/item.ts';
import { joinTransaction } from '../store/database.ts';
import { type EvidenceRecord, selectEvidence } from '../store/queries.ts';
import type { Context } from './context.ts';
import { docOfEvidence, type Files } from './diagrams.ts';
import { roundsOfItem } from './hand-in-rounds.ts';
import { requireItem, systemClock } from './items.ts';

// Where the person put the boxes of a diagram, on the desk or the phone: by item, file name and box
// id, so it holds across rounds and devices. It is how they look at it and nothing they ask of
// anyone: no event, no note, no change of turn, and no agent is given it.

export type Positions = Record<string, { x: number; y: number }>;

// Where the newest version cannot be read, nothing says which boxes left: at most this many for a
// file.
const KEPT_MAX = 1000;

// The newest version of the diagram of that name on the item.
export function requireDiagram(ctx: Context, id: string, file: string): EvidenceRecord {
  const item = requireItem(ctx.db, id);
  const newest = selectEvidence(ctx.db, item.id).findLast(
    ({ kind, filename }) => kind === 'diagram' && filename === file,
  );
  if (!newest) throw new OteaError('not_found', `${item.id} has no diagram ${file}`);
  return newest;
}

// The ids of the newest version and of the last one handed in: what the person did to an id is
// dropped only when neither has it, so a draft that renamed a box, replaced or not yet handed in,
// takes nothing. Undefined when either cannot be read: then nothing is dropped.
export function idsInPlay(ctx: Files, id: string, file: string) {
  const newest = requireDiagram(ctx, id, file);
  // The rounds of the last step handed off, whichever step the item is on now.
  const handed = roundsOfItem(ctx, requireItem(ctx.db, id), 'last')
    .flatMap(({ evidence }) => evidence)
    .findLast(({ kind, filename }) => kind === 'diagram' && filename === file);
  const reads = [newest, ...(handed ? [handed] : [])].map((entry) => docOfEvidence(ctx, entry));
  const [now] = reads;
  const docs = reads.flatMap((read) => (read.ok ? [read.doc] : []));
  const ids = (of: typeof docs) => ({
    box: new Set(of.flatMap((doc) => doc.nodes.map((node) => node.id))),
    arrow: new Set(of.flatMap((doc) => doc.edges.map((edge) => edge.id))),
  });
  return {
    // What the diagram on screen has.
    there: now?.ok ? ids([now.doc]) : undefined,
    held: docs.length === reads.length ? ids(docs) : undefined,
  };
}

function positionsOf(ctx: Context, itemId: string, file: string): Positions {
  const rows = ctx.db
    .prepare('SELECT node_id, x, y FROM diagram_layout WHERE item_id = ? AND file = ?')
    .all(itemId, file) as unknown as { node_id: string; x: number; y: number }[];
  return Object.fromEntries(rows.map(({ node_id, x, y }) => [node_id, { x, y }]));
}

export function layoutOf(ctx: Context, id: string, file: string): Positions {
  return positionsOf(ctx, requireDiagram(ctx, id, file).itemId, file);
}

export type MoveBoxesInput = {
  id: string;
  file: string;
  // null puts the box back where the drawing places it.
  positions: Record<string, { x: number; y: number } | null>;
  actor: Actor;
  surface?: string;
};

const tenth = (n: number) => Math.round(n * 10) / 10;

// An id that is no box of the diagram is passed over, and the places of the boxes that left it,
// in the newest version and in the one handed in, are dropped.
export function moveBoxes(ctx: Files, input: MoveBoxesInput, now = systemClock): Positions {
  if (input.actor.kind !== 'human')
    throw new OteaError('forbidden', 'Only the person arranges a diagram');
  // Read before the write begins: the files are parsed with no lock held.
  const { there, held } = idsInPlay(ctx, input.id, input.file);
  const absent = (node: string) => there !== undefined && !there.box.has(node);
  const gone = (node: string) => held !== undefined && !held.box.has(node);
  return joinTransaction(ctx.db, () => {
    const { itemId } = requireDiagram(ctx, input.id, input.file);
    const at = now();
    const put = ctx.db.prepare(
      `INSERT INTO diagram_layout (item_id, file, node_id, x, y, at, surface)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (item_id, file, node_id)
       DO UPDATE SET x = excluded.x, y = excluded.y, at = excluded.at, surface = excluded.surface`,
    );
    const drop = ctx.db.prepare(
      'DELETE FROM diagram_layout WHERE item_id = ? AND file = ? AND node_id = ?',
    );
    for (const node of Object.keys(positionsOf(ctx, itemId, input.file)))
      if (gone(node)) drop.run(itemId, input.file, node);
    for (const [node, spot] of Object.entries(input.positions)) {
      if (spot === null) drop.run(itemId, input.file, node);
      else if (!absent(node))
        put.run(itemId, input.file, node, tenth(spot.x), tenth(spot.y), at, input.surface ?? null);
    }
    const kept = positionsOf(ctx, itemId, input.file);
    if (Object.keys(kept).length > KEPT_MAX)
      throw new OteaError(
        'invalid_fields',
        `${itemId}: at most ${KEPT_MAX} boxes are placed by hand on one diagram`,
      );
    return kept;
  });
}
