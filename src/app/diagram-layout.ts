import type { DiagramDoc } from '../core/diagram.ts';
import type { Hand, KeptHand } from '../core/diagram-hand.ts';
import { OteaError } from '../core/errors.ts';
import type { Actor } from '../core/item.ts';
import { joinTransaction } from '../store/database.ts';
import { type EvidenceRecord, selectEvidence } from '../store/queries.ts';
import type { Context } from './context.ts';
import { docOfEvidence, type Files } from './diagrams.ts';
import { requireItem, systemClock } from './items.ts';

// Where the person put the boxes of a diagram, and how they shaped its arrows by hand, on the desk
// (the phone reads them): by item, file name and box or arrow id, so it holds across rounds and
// devices. It is how they look at it and nothing they ask of anyone: no event, no note, no change of
// turn, and no agent is given it.

export type Positions = Record<string, { x: number; y: number }>;
export type Paths = Record<string, KeptHand>;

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

function positionsOf(ctx: Context, itemId: string, file: string): Positions {
  const rows = ctx.db
    .prepare('SELECT node_id, x, y FROM diagram_layout WHERE item_id = ? AND file = ?')
    .all(itemId, file) as unknown as { node_id: string; x: number; y: number }[];
  return Object.fromEntries(rows.map(({ node_id, x, y }) => [node_id, { x, y }]));
}

type PathRow = { edge_id: string; from_node: string; to_node: string; hand: string };

// Every shape kept, with the ends it was made for: the page leaves out the ones that are no longer
// those of the arrow (the next write forgets them).
function pathsOf(ctx: Context, itemId: string, file: string): Paths {
  const rows = ctx.db
    .prepare(
      'SELECT edge_id, from_node, to_node, hand FROM diagram_path WHERE item_id = ? AND file = ?',
    )
    .all(itemId, file) as unknown as PathRow[];
  return Object.fromEntries(
    rows.map(({ edge_id, from_node, to_node, hand }) => [
      edge_id,
      { ends: [from_node, to_node], ...(JSON.parse(hand) as Hand) },
    ]),
  );
}

export function layoutOf(
  ctx: Context,
  id: string,
  file: string,
): { positions: Positions; paths: Paths } {
  const { itemId } = requireDiagram(ctx, id, file);
  return { positions: positionsOf(ctx, itemId, file), paths: pathsOf(ctx, itemId, file) };
}

export type MoveBoxesInput = {
  id: string;
  file: string;
  // null puts the box back where the drawing places it.
  positions: Record<string, { x: number; y: number } | null>;
  // Arrows shaped by hand; null gives one back to the router. Those not named stay as they are.
  paths?: Record<string, Hand | null> | undefined;
  actor: Actor;
  surface?: string;
};

const tenth = (n: number) => Math.round(n * 10) / 10;

// The shapes written, over the arrows the diagram has: one of an arrow that left it, or whose ends
// changed, is forgotten, and an id that is no arrow of it is passed over. A file that cannot be read
// says nothing of its arrows, so nothing of them is written.
function writePaths(
  ctx: Context,
  itemId: string,
  input: MoveBoxesInput,
  doc: DiagramDoc,
  at: string,
): void {
  const ends = new Map(doc.edges.map(({ id, from, to }) => [id, [from, to] as const]));
  const drop = ctx.db.prepare(
    'DELETE FROM diagram_path WHERE item_id = ? AND file = ? AND edge_id = ?',
  );
  for (const [edge, kept] of Object.entries(pathsOf(ctx, itemId, input.file))) {
    const now = ends.get(edge);
    if (!now || now[0] !== kept.ends[0] || now[1] !== kept.ends[1])
      drop.run(itemId, input.file, edge);
  }
  const put = ctx.db.prepare(
    `INSERT INTO diagram_path (item_id, file, edge_id, from_node, to_node, hand, at, surface)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (item_id, file, edge_id)
     DO UPDATE SET from_node = excluded.from_node, to_node = excluded.to_node,
       hand = excluded.hand, at = excluded.at, surface = excluded.surface`,
  );
  for (const [edge, hand] of Object.entries(input.paths ?? {})) {
    const between = ends.get(edge);
    if (hand === null || (!hand.path && hand.label === undefined))
      drop.run(itemId, input.file, edge);
    else if (between)
      put.run(
        itemId,
        input.file,
        edge,
        between[0],
        between[1],
        JSON.stringify(hand),
        at,
        input.surface ?? null,
      );
  }
}

// An id that is no box of the diagram is passed over, and the places of the boxes that left it are
// dropped.
export function moveBoxes(
  ctx: Files,
  input: MoveBoxesInput,
  now = systemClock,
): { positions: Positions; paths: Paths } {
  if (input.actor.kind !== 'human')
    throw new OteaError('forbidden', 'Only the person arranges a diagram');
  // Read before the write begins: the file is parsed with no lock held.
  const read = docOfEvidence(ctx, requireDiagram(ctx, input.id, input.file));
  const boxes = read.ok ? new Set(read.doc.nodes.map(({ id }) => id)) : undefined;
  const gone = (node: string) => boxes !== undefined && !boxes.has(node);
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
      else if (!gone(node))
        put.run(itemId, input.file, node, tenth(spot.x), tenth(spot.y), at, input.surface ?? null);
    }
    if (read.ok) writePaths(ctx, itemId, input, read.doc, at);
    const positions = positionsOf(ctx, itemId, input.file);
    if (Object.keys(positions).length > KEPT_MAX)
      throw new OteaError(
        'invalid_fields',
        `${itemId}: at most ${KEPT_MAX} boxes are placed by hand on one diagram`,
      );
    return { positions, paths: pathsOf(ctx, itemId, input.file) };
  });
}
