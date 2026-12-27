import type { DiagramChange, DiagramDoc } from '../core/diagram.ts';
import { countedArrow, lookWords, type Made, madeFor, sameArrow } from '../core/diagram-hand.ts';
import { type IdChange, sameArrows, sinceFacts } from '../core/diagram-since.ts';
import { plainLine, quoteAgent } from '../core/quote.ts';
import { type EvidenceRecord, type ItemRecord, selectEvidence } from '../store/queries.ts';
import { diagramChains, docOfEvidence, type Files, versionBefore } from './diagrams.ts';
import { evidenceReadPath } from './evidence.ts';
import { roundsOfItem } from './hand-in-rounds.ts';
import { requireItem } from './items.ts';
import type { Project } from './project.ts';

// The second round of a diagram, as the agent that draws it is told: the file to start from, and
// what its new version did to the one handed in before. At the hand-in the person's places and looks
// go to a box that only got another id; a draft writes nothing, so one replaced leaves nothing to
// undo. Whatever fails here says nothing and never fails a command: the files are attached by then.

// The diagrams of the last round handed in, by part, each with its name and a path to open: what
// `next` says to start from after a send-back.
export function earlierDiagrams(
  ctx: Files,
  item: ItemRecord,
): Record<string, { path: string; name: string }[]> | undefined {
  try {
    const { dataDir } = ctx;
    const last = roundsOfItem(ctx, item).at(-1);
    if (dataDir === undefined || !last) return undefined;
    // The newest of each name.
    const files = new Map(
      last.evidence.flatMap((entry) =>
        entry.kind === 'diagram' && entry.module !== null
          ? [[`${entry.module}/${entry.filename}`, entry] as const]
          : [],
      ),
    );
    const parts: Record<string, { path: string; name: string }[]> = {};
    for (const entry of files.values()) {
      const path = evidenceReadPath(dataDir, entry, ctx.db);
      if (path === undefined) continue;
      const part = entry.module as string;
      parts[part] = [...(parts[part] ?? []), { path, name: entry.filename }];
    }
    return parts;
  } catch {
    return undefined;
  }
}

type Counts = { added: number; removed: number; changed: number };

export type DiagramSince = {
  file: string;
  evidence: number;
  // Its version handed in the round before, its name there when that was another, and where to open
  // it.
  since?: number;
  formerly?: string;
  path?: string;
  boxes?: Counts;
  arrows?: Counts;
  zones?: Counts;
  // What changed in how it is told: its form, the order of its messages, its frames, notes or story.
  form?: string[];
  // Its boxes, and how many still answer to an id of theirs.
  of?: number;
  kept?: number;
  followed?: IdChange[];
  changedIds?: IdChange[];
  // No diagram of this name was handed in the round before, and these were.
  instead?: string[];
};

const PARTS = { boxes: 'box', arrows: 'connection', zones: 'zone' } as const;

const FORM_SAID = {
  view: 'the form',
  order: 'the order of the messages',
  boxes: 'the order of the boxes',
  frames: 'the frames',
  story: 'the story',
  notes: 'the notes',
} as const;

// How many of each were added, removed and changed; a box changed and moved counts once.
function counted(changes: readonly DiagramChange[], part: string): Counts {
  const ids = { added: new Set(), removed: new Set(), changed: new Set() };
  for (const change of changes) {
    if (change.change === 'retitled' || change.change === 'form' || change.what !== part) continue;
    ids[change.change === 'moved' ? 'changed' : change.change].add(change.id);
  }
  return { added: ids.added.size, removed: ids.removed.size, changed: ids.changed.size };
}

const drawing = (project: Project, entry: EvidenceRecord): DiagramDoc | undefined => {
  const read = docOfEvidence(project, entry);
  return read.ok ? read.doc : undefined;
};

type Part = 'box' | 'arrow' | 'style';

type Placed = { x: number; y: number; at: string; surface: string | null };
type Dressed = { look: string; at: string; surface: string | null };

type Words = { words?: string; among?: number };
// `made` and `makes`: the words kept with a look of the arrow, in the earlier version and the new.
type Move = { part: Part; from: string; to: string; made?: Words; makes?: Words };

// An arrow's look under its new id, with the words of the arrow there; none where the row was kept
// for another arrow than the one moving.
function relooked(row: Dressed, { made, makes }: Move): Dressed | undefined {
  const { words, among, ...look } = JSON.parse(row.look) as Words & Record<string, unknown>;
  if (words !== undefined && made?.words !== undefined)
    if (words !== made.words || among !== made.among) return undefined;
  return { ...row, look: JSON.stringify({ ...look, ...makes }) };
}

// A look kept before looks had their arrow's words takes those of the arrow it was on in the version
// handed in, so it is given to no other.
function stampLooks(
  project: Project,
  itemId: string,
  file: string,
  doc: DiagramDoc,
  until: string,
): void {
  const rows = project.db
    .prepare(
      "SELECT target, look FROM diagram_look WHERE item_id = ? AND file = ? AND part = 'arrow' AND at <= ?",
    )
    .all(itemId, file, until) as unknown as { target: string; look: string }[];
  const made = madeFor(doc.edges);
  const write = project.db.prepare(
    "UPDATE diagram_look SET look = ? WHERE item_id = ? AND file = ? AND part = 'arrow' AND target = ?",
  );
  for (const { target, look } of rows) {
    const arrow = made.get(target);
    const stored = JSON.parse(look) as Words;
    if (!arrow || stored.words !== undefined || !countedArrow(target, arrow.ends)) continue;
    write.run(JSON.stringify({ ...stored, ...lookWords(target, arrow) }), itemId, file, target);
  }
}

// What the person did to a box is kept by its id: a box followed to another takes its place and its
// looks, and an arrow named after it its own. Under one file name the earlier rows stay, for the
// earlier versions; under a new name they move to it, so the old name used again starts clean. A
// look the person chose on the new drawing is kept. A place saved there before the hand-in gives way
// to the earlier one: the page saves every box it shows, and does not say which the person moved.
function carry(
  project: Project,
  itemId: string,
  // The name in the round before and the name now.
  [was, file]: readonly [string, string],
  moves: readonly Move[],
  // The ids of the earlier version, and when it was attached, the new one was and it was handed in.
  {
    had,
    since,
    drawn,
    handed,
  }: { had: ReadonlySet<string>; since: string; drawn: string; handed: string },
): void {
  const due = moves.filter(
    ({ from, to, made, makes }) =>
      was !== file || from !== to || made?.words !== makes?.words || made?.among !== makes?.among,
  );
  if (due.length === 0) return;
  // Under one name, a row made since the new drawing is on it already: no earlier one to take.
  const until = was === file ? drawn : '9999';
  const placed = project.db.prepare(
    'SELECT x, y, at, surface FROM diagram_layout WHERE item_id = ? AND file = ? AND node_id = ? AND at <= ?',
  );
  const dressed = project.db.prepare(
    'SELECT look, at, surface FROM diagram_look WHERE item_id = ? AND file = ? AND part = ? AND target = ? AND at <= ?',
  );
  // Every row is read before any is written: two arrows that swapped their lines swap their looks.
  const rows = due.map((move) => {
    const { part, from, to } = move;
    const look = dressed.get(itemId, was, part, from, until) as Dressed | undefined;
    return {
      part,
      from,
      to,
      place:
        part === 'box' ? (placed.get(itemId, was, from, until) as Placed | undefined) : undefined,
      look: look && part === 'arrow' ? relooked(look, move) : look,
    };
  });
  // An id that was another's in the earlier version loses what was that one's.
  const vacate = project.db.prepare(
    'DELETE FROM diagram_look WHERE item_id = ? AND file = ? AND part = ? AND target = ? AND at <= ?',
  );
  for (const { part, to } of rows)
    if (was === file && had.has(`${part} ${to}`)) vacate.run(itemId, file, part, to, drawn);
  // A new name that had rows from before this drawing had them for another diagram.
  const tables = ['diagram_layout', 'diagram_look'];
  if (was !== file)
    for (const table of tables)
      project.db
        .prepare(`DELETE FROM ${table} WHERE item_id = ? AND file = ? AND at <= ?`)
        .run(itemId, file, drawn);
  const place = project.db.prepare(
    `INSERT INTO diagram_layout (item_id, file, node_id, x, y, at, surface)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (item_id, file, node_id)
       DO UPDATE SET x = excluded.x, y = excluded.y, at = excluded.at, surface = excluded.surface
       WHERE excluded.at > diagram_layout.at OR (diagram_layout.at > ? AND diagram_layout.at <= ?)`,
  );
  const look = project.db.prepare(
    `INSERT INTO diagram_look (item_id, file, part, target, look, at, surface)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (item_id, file, part, target)
       DO UPDATE SET look = excluded.look, at = excluded.at, surface = excluded.surface
       WHERE excluded.at > diagram_look.at`,
  );
  for (const row of rows) {
    const { part, to } = row;
    if (row.place) {
      const { x, y, at, surface } = row.place;
      place.run(itemId, file, to, x, y, at, surface, since, handed);
    }
    if (row.look) look.run(itemId, file, part, to, row.look.look, row.look.at, row.look.surface);
  }
  if (was === file) return;
  // A look that went with no arrow (its words changed, or it cannot be told from another) takes the
  // new name under its own id, where no other look is: its words keep it off every other arrow.
  const went = new Set(rows.flatMap((row) => (row.part === 'arrow' && row.look ? [row.from] : [])));
  const left = project.db
    .prepare(
      "SELECT target, look, at, surface FROM diagram_look WHERE item_id = ? AND file = ? AND part = 'arrow'",
    )
    .all(itemId, was) as unknown as (Dressed & { target: string })[];
  const stay = project.db.prepare(
    `INSERT INTO diagram_look (item_id, file, part, target, look, at, surface)
       VALUES (?, ?, 'arrow', ?, ?, ?, ?)
       ON CONFLICT (item_id, file, part, target) DO NOTHING`,
  );
  for (const { target, look, at, surface } of left) {
    // One with no words, on no arrow of the earlier version, would follow its place in the file.
    const kept = had.has(`arrow ${target}`) || (JSON.parse(look) as Words).words !== undefined;
    if (kept && !went.has(target)) stay.run(itemId, file, target, look, at, surface);
  }
  for (const table of tables)
    project.db.prepare(`DELETE FROM ${table} WHERE item_id = ? AND file = ?`).run(itemId, was);
}

type Shaped = {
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
  at: string;
  surface: string | null;
};

// The arrows shaped by hand go with their arrows while those still join the same boxes: the arrow's
// id and what the shape was made for become the new version's; where the boxes stood stays, as their
// places go with them. A shape that did not fit the earlier arrow at its id, or whose arrow now
// joins other boxes or cannot be told, is left as it was made, so the page sets it aside.
function carryShapes(
  project: Project,
  itemId: string,
  [was, file]: readonly [string, string],
  // The earlier version, the same with the followed boxes under their new ids, and the new one.
  { before, renamed, now }: { before: DiagramDoc; renamed: DiagramDoc; now: DiagramDoc },
  drawn: string,
): void {
  const rows = project.db
    .prepare('SELECT * FROM diagram_path WHERE item_id = ? AND file = ? AND at <= ?')
    // Under one name, a shape made since the new drawing is on it already.
    .all(itemId, was, was === file ? drawn : '9999') as unknown as Shaped[];
  const pairs = sameArrows(renamed, now);
  const [made, makes] = [madeFor(before.edges), madeFor(now.edges)];
  const moved = rows.map((row) => {
    const at = before.edges.findIndex(({ id }) => id === row.edge_id);
    const fitted = made.get(row.edge_id);
    const arrow = renamed.edges[at];
    const is = arrow && pairs.get(arrow);
    const shaped: Made = {
      ends: [row.from_node, row.to_node],
      words: row.words,
      among: row.among,
    };
    const next = is && makes.get(is.id);
    if (!fitted || !is || !next || is.from !== arrow.from || is.to !== arrow.to)
      return { from: row, to: row };
    if (!sameArrow(row.edge_id, shaped, fitted)) return { from: row, to: row };
    const [from_node, to_node] = next.ends;
    const { words, among } = next;
    return { from: row, to: { ...row, edge_id: is.id, from_node, to_node, words, among } };
  });
  const changed = moved.filter(({ from, to }) => to !== from);
  const drop = project.db.prepare(
    'DELETE FROM diagram_path WHERE item_id = ? AND file = ? AND edge_id = ?',
  );
  if (was === file) {
    // An id another arrow holds now keeps nothing of the one that left it; one no arrow holds keeps
    // its shape for the earlier versions.
    for (const { from, to } of changed)
      if (from.edge_id !== to.edge_id && makes.has(from.edge_id))
        drop.run(itemId, was, from.edge_id);
  } else {
    // A new name that had shapes from before this drawing had them for another diagram.
    project.db
      .prepare('DELETE FROM diagram_path WHERE item_id = ? AND file = ? AND at <= ?')
      .run(itemId, file, drawn);
  }
  const put = project.db.prepare(
    `INSERT INTO diagram_path (item_id, file, edge_id, from_node, to_node, words, among,
       from_x, from_y, to_x, to_y, hand, at, surface)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (item_id, file, edge_id)
     DO UPDATE SET from_node = excluded.from_node, to_node = excluded.to_node,
       words = excluded.words, among = excluded.among, from_x = excluded.from_x,
       from_y = excluded.from_y, to_x = excluded.to_x, to_y = excluded.to_y,
       hand = excluded.hand, at = excluded.at, surface = excluded.surface
     WHERE diagram_path.at <= ?`,
  );
  // Under a new name they all move, the ones that fit written over the ones left as they were.
  const writes =
    was === file ? changed : [...moved.filter(({ from, to }) => to === from), ...changed];
  for (const { to } of writes)
    put.run(
      itemId,
      file,
      to.edge_id,
      to.from_node,
      to.to_node,
      to.words,
      to.among,
      to.from_x,
      to.from_y,
      to.to_x,
      to.to_y,
      to.hand,
      to.at,
      to.surface,
      drawn,
    );
  if (was !== file)
    project.db.prepare('DELETE FROM diagram_path WHERE item_id = ? AND file = ?').run(itemId, was);
}

// What the newest version of one name did to the one of the round before.
function sinceOf(
  project: Project,
  itemId: string,
  versions: readonly EvidenceRecord[],
  rounds: ReturnType<typeof roundsOfItem>,
): DiagramSince | undefined {
  const newest = versions.at(-1) as EvidenceRecord;
  const said: DiagramSince = { file: newest.filename, evidence: newest.id };
  const earlier = versionBefore(versions, rounds);
  if (!earlier) {
    // Another name than any handed in the round before: said, since nothing follows it.
    const last = rounds.at(-1);
    const handed = last?.evidence ?? [];
    if (handed.some(({ id }) => id === newest.id)) return undefined;
    const again = new Set(
      selectEvidence(project.db, itemId)
        .filter(({ createdAt }) => createdAt > (last?.endedAt ?? ''))
        .map(({ filename }) => filename),
    );
    const instead = [
      ...new Set(
        handed
          .filter(({ kind, module }) => kind === 'diagram' && module === newest.module)
          .map(({ filename }) => filename)
          .filter((filename) => !again.has(filename)),
      ),
    ];
    return instead.length === 0 ? undefined : { ...said, instead };
  }
  const was = drawing(project, earlier);
  const now = drawing(project, newest);
  if (!was || !now) return undefined;
  const facts = sinceFacts(was, now);
  if (earlier.filename !== newest.filename) said.formerly = earlier.filename;
  const form = [
    ...new Set(facts.changes.flatMap((c) => (c.change === 'form' ? [FORM_SAID[c.what]] : []))),
  ];
  if (form.length > 0) said.form = form;
  const path =
    project.dataDir === undefined
      ? undefined
      : evidenceReadPath(project.dataDir, earlier, project.db);
  return {
    ...said,
    since: earlier.id,
    ...(path === undefined ? {} : { path }),
    boxes: counted(facts.changes, PARTS.boxes),
    arrows: counted(facts.changes, PARTS.arrows),
    zones: counted(facts.changes, PARTS.zones),
    of: facts.of,
    kept: facts.kept,
    followed: facts.followed,
    changedIds: facts.changedIds,
  };
}

// What the diagrams just attached (`ids`), or those of this round not handed in yet, did to the ones
// handed in before.
export function diagramsSince(
  project: Project,
  itemId: string,
  ids?: readonly number[],
): DiagramSince[] {
  try {
    const item = requireItem(project.db, itemId);
    const rounds = roundsOfItem(project, item);
    const last = rounds.at(-1);
    if (!last) return [];
    return [...diagramChains(project, item.id, rounds).values()].flatMap((versions) => {
      const newest = versions.at(-1) as EvidenceRecord;
      const asked = ids
        ? ids.includes(newest.id)
        : newest.actor.kind === 'agent' && newest.createdAt > (last.endedAt ?? '');
      if (!asked) return [];
      try {
        return sinceOf(project, item.id, versions, rounds) ?? [];
      } catch {
        return [];
      }
    });
  } catch {
    return [];
  }
}

// The person's places and looks go to the boxes followed to a new id in the versions just handed
// in, from those of the round before. It is called in the write that hands them in, so a process
// that ends leaves both or neither; run again it could not tell a look the person took off since
// from one never moved.
export function carryToHanded(project: Project, itemId: string): void {
  try {
    const item = requireItem(project.db, itemId);
    // The hand-in may have taken the item to another step, such as the person's own.
    const rounds = roundsOfItem(project, item, 'last');
    const last = rounds.at(-1);
    if (!last) return;
    const handed = new Set(last.evidence.map(({ id }) => id));
    // All or nothing inside the hand-in's write: a failure half way leaves no part of the move.
    project.db.exec('SAVEPOINT diagram_carry');
    for (const versions of diagramChains(project, item.id, rounds).values()) {
      const newest = versions.at(-1) as EvidenceRecord;
      const earlier = handed.has(newest.id) ? versionBefore(versions, rounds) : undefined;
      const was = earlier && drawing(project, earlier);
      const now = was && drawing(project, newest);
      if (!was || !now) continue;
      const facts = sinceFacts(was, now);
      const followed = new Map(facts.followed.map(({ from, to }) => [from, to]));
      // A Mermaid arrow's id is made of its ends, and another format names its arrows its own way.
      const arrows = sameArrows(facts.was, now);
      const [made, makes] = [madeFor(was.edges), madeFor(now.edges)];
      stampLooks(
        project,
        item.id,
        earlier.filename,
        was,
        earlier.filename === newest.filename ? newest.createdAt : '9999',
      );
      carry(
        project,
        item.id,
        [earlier.filename, newest.filename],
        [
          ...was.nodes.map(({ id }) => ({
            part: 'box' as const,
            from: id,
            to: followed.get(id) ?? id,
          })),
          ...was.edges.flatMap(({ id }, at): Move[] => {
            const renamed = facts.was.edges[at];
            const to = renamed && arrows.get(renamed)?.id;
            const [before, after] = [made.get(id), to === undefined ? undefined : makes.get(to)];
            return to === undefined || !before || !after
              ? []
              : [
                  {
                    part: 'arrow',
                    from: id,
                    to,
                    made: lookWords(id, before),
                    makes: lookWords(to, after),
                  },
                ];
          }),
          // How the whole diagram looks.
          { part: 'style' as const, from: '', to: '' },
        ],
        {
          had: new Set([
            ...was.nodes.map(({ id }) => `box ${id}`),
            ...was.edges.map(({ id }) => `arrow ${id}`),
          ]),
          since: earlier.createdAt,
          drawn: newest.createdAt,
          handed: last.endedAt,
        },
      );
      carryShapes(
        project,
        item.id,
        [earlier.filename, newest.filename],
        { before: was, renamed: facts.was, now },
        newest.createdAt,
      );
    }
    project.db.exec('RELEASE diagram_carry');
  } catch {
    // The hand-in goes through: the boxes stand where Otea draws them.
    try {
      project.db.exec('ROLLBACK TO diagram_carry; RELEASE diagram_carry');
    } catch {
      // Nothing was begun, or the database gave up the whole write.
    }
  }
}

// At most this many ids are named in a line; the data holds them all.
const NAMED = 6;

function ids(list: readonly IdChange[]): string {
  const said = list.slice(0, NAMED).map(({ from, to, name, now }) => {
    const words = name === now ? '' : ` (${quoteAgent(name)} is now ${quoteAgent(now)})`;
    return `${from} -> ${to}${words}`;
  });
  if (list.length > NAMED) said.push(`and ${list.length - NAMED} more`);
  return said.join(', ');
}

const many = (n: number, one: string, more: string) => `${n} ${n === 1 ? one : more}`;

function linesOf(since: DiagramSince): string[] {
  // They are names an agent gave a file, on a line of Otea's.
  const file = plainLine(since.file);
  const formerly = since.formerly === undefined ? undefined : plainLine(since.formerly);
  const instead = since.instead?.map((name) => plainLine(name));
  if (instead)
    return [
      `${file}: no diagram of this name was handed in the round before (${instead.join(', ')} was), so nothing is compared and the person's places do not follow: they are kept by file name and box id. Only if this is that diagram drawn again, attach it under the earlier name to keep them; a different diagram keeps its own name.`,
    ];
  const words = [
    ['box', 'boxes', since.boxes],
    ['arrow', 'arrows', since.arrows],
    ['zone', 'zones', since.zones],
  ] as const;
  const counts = words.flatMap(([one, more, count]) =>
    (['added', 'removed', 'changed'] as const).flatMap((how) =>
      count?.[how] ? [`${many(count[how], one, more)} ${how}`] : [],
    ),
  );
  if (since.form) counts.push(`${since.form.join(', ')} changed`);
  const { followed = [], changedIds = [], of = 0, kept = 0, path } = since;
  const lines = [
    ...(formerly === undefined
      ? []
      : [
          `${file} was ${formerly} in the round before: the same diagram under another name, and the person's places and looks follow it at the hand-in.`,
        ]),
    `Against the round before (#${since.since} ${file}): ${counts.join(', ') || 'no box, arrow or zone changed'}.`,
  ];
  if (followed.length > 0)
    lines.push(
      `  ${many(followed.length, 'box has a new id', 'boxes have new ids')} and the same words and arrows (${ids(followed)}): the person's ${followed.length === 1 ? 'place and looks follow it' : 'places and looks follow them'} at the hand-in.`,
    );
  if (changedIds.length > 0)
    lines.push(
      `  ${many(changedIds.length, 'id', 'ids')} changed (${ids(changedIds)}): the person's places are kept by id.`,
    );
  // Where it warns: an id that a box of the same words or place lost, or less than half of the
  // boxes still there. A round with the change asked for does neither.
  const redrawn = kept * 2 < of;
  if (redrawn) lines.push(`  ${kept} of the ${of} boxes of the round before still have their id.`);
  if ((redrawn || changedIds.length > 0) && path !== undefined)
    lines.push(
      `  If the notes did not ask for this, start from the file of the round before and keep its ids: ${path}`,
    );
  return lines;
}

// The same as lines of a command's answer.
export const sinceLines = (list: readonly DiagramSince[]): string[] => list.flatMap(linesOf);
