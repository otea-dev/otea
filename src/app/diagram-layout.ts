import { type Hand, KEPT_SHAPES, type KeptHand } from '../core/diagram-hand.ts';
import { OteaError } from '../core/errors.ts';
import type { Actor } from '../core/item.ts';
import { joinTransaction } from '../store/database.ts';
import { type EvidenceRecord, selectEvidence } from '../store/queries.ts';
import type { Context } from './context.ts';
import { docOfEvidence, type Files } from './diagrams.ts';
import { roundsOfItem } from './hand-in-rounds.ts';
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

type PathRow = {
  edge_id: string;
  from_node: string;
  to_node: string;
  words: string;
  among: number;
  from_x: number;
  from_y: number;
  to_x: number;
  to_y: number;
  hand: string;
};

// Every shape kept, with what it was made for: the page draws only those that still fit.
function pathsOf(ctx: Context, itemId: string, file: string): Paths {
  const rows = ctx.db
    .prepare(
      `SELECT edge_id, from_node, to_node, words, among, from_x, from_y, to_x, to_y, hand
       FROM diagram_path WHERE item_id = ? AND file = ?`,
    )
    .all(itemId, file) as unknown as PathRow[];
  return Object.fromEntries(
    rows.map((row) => [
      row.edge_id,
      {
        ...(JSON.parse(row.hand) as Hand),
        ends: [row.from_node, row.to_node],
        words: row.words,
        among: row.among,
        places: [
          { x: row.from_x, y: row.from_y },
          { x: row.to_x, y: row.to_y },
        ],
      },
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
  paths?: Record<string, KeptHand | null> | undefined;
  actor: Actor;
  surface?: string;
};

const tenth = (n: number) => Math.round(n * 10) / 10;

// The shapes written. Only one sent as null is taken away: one the newest version has no arrow for,
// or that does not fit it (a draft, a box somewhere else), stays kept and the page leaves it out. One
// that cannot be kept (the newest version has no such arrow or cannot be read, or the file holds as
// many as it may) is answered by its id, and the rest of the write is kept.
function writePaths(
  ctx: Context,
  itemId: string,
  input: MoveBoxesInput,
  // The arrows of the newest version; undefined when it cannot be read.
  there: ReadonlySet<string> | undefined,
  at: string,
): string[] {
  const drop = ctx.db.prepare(
    'DELETE FROM diagram_path WHERE item_id = ? AND file = ? AND edge_id = ?',
  );
  const written: [string, KeptHand][] = [];
  // The ones taken away first: they make room.
  for (const [edge, shape] of Object.entries(input.paths ?? {}))
    if (shape && (shape.path || shape.label !== undefined)) written.push([edge, shape]);
    else drop.run(itemId, input.file, edge);
  const held = ctx.db
    .prepare('SELECT edge_id FROM diagram_path WHERE item_id = ? AND file = ?')
    .all(itemId, input.file) as unknown as { edge_id: string }[];
  const kept = new Set(held.map(({ edge_id }) => edge_id));
  const put = ctx.db.prepare(
    `INSERT INTO diagram_path (item_id, file, edge_id, from_node, to_node, words, among,
       from_x, from_y, to_x, to_y, hand, at, surface)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (item_id, file, edge_id)
     DO UPDATE SET from_node = excluded.from_node, to_node = excluded.to_node,
       words = excluded.words, among = excluded.among, from_x = excluded.from_x,
       from_y = excluded.from_y, to_x = excluded.to_x, to_y = excluded.to_y,
       hand = excluded.hand, at = excluded.at, surface = excluded.surface`,
  );
  const refused: string[] = [];
  for (const [edge, shape] of written) {
    if (!there?.has(edge) || (!kept.has(edge) && kept.size >= KEPT_SHAPES)) {
      refused.push(edge);
      continue;
    }
    const { ends, words, among, places, ...hand } = shape;
    put.run(
      itemId,
      input.file,
      edge,
      ...ends,
      words,
      among,
      ...places.flatMap(({ x, y }) => [tenth(x), tenth(y)]),
      JSON.stringify(hand),
      at,
      input.surface ?? null,
    );
    kept.add(edge);
  }
  return refused;
}

// An id that is no box of the diagram is passed over, and the places of the boxes that left it,
// in the newest version and in the one handed in, are dropped.
export function moveBoxes(
  ctx: Files,
  input: MoveBoxesInput,
  now = systemClock,
): { positions: Positions; paths: Paths; refused: string[] } {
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
    const refused = writePaths(ctx, itemId, input, there?.arrow, at);
    const positions = positionsOf(ctx, itemId, input.file);
    if (Object.keys(positions).length > KEPT_MAX)
      throw new OteaError(
        'invalid_fields',
        `${itemId}: at most ${KEPT_MAX} boxes are placed by hand on one diagram`,
      );
    return { positions, paths: pathsOf(ctx, itemId, input.file), refused };
  });
}
