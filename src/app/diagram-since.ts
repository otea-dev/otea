import type { DiagramChange, DiagramDoc } from '../core/diagram.ts';
import { type IdChange, sinceFacts } from '../core/diagram-since.ts';
import { quoteAgent } from '../core/quote.ts';
import { transaction } from '../store/database.ts';
import { type EvidenceRecord, type ItemRecord, selectEvidence } from '../store/queries.ts';
import { docOfEvidence, type Files, versionBefore } from './diagrams.ts';
import { evidenceReadPath } from './evidence.ts';
import { roundsOfItem } from './hand-in-rounds.ts';
import { requireItem } from './items.ts';
import type { Project } from './project.ts';

// The second round of a diagram, as the agent that draws it is told: the file to start from, what
// its new version did to the one handed in before, and the person's places and looks carried to a
// box that only got another id. All of it is advice: by the time it is read the files are attached,
// so whatever fails here says nothing and never fails a command.

// The diagrams of the last round handed in, by part, as paths to open: what `next` says to start
// from after a send-back.
export function earlierDiagrams(
  ctx: Files,
  item: ItemRecord,
): Record<string, string[]> | undefined {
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
    const parts: Record<string, string[]> = {};
    for (const entry of files.values()) {
      const path = evidenceReadPath(dataDir, entry);
      if (path === undefined) continue;
      const part = entry.module as string;
      parts[part] = [...(parts[part] ?? []), path];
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
  // The version of that name handed in the round before, and where to open it.
  since?: number;
  path?: string;
  boxes?: Counts;
  arrows?: Counts;
  zones?: Counts;
  // Its boxes, and how many still answer to an id of theirs.
  of?: number;
  kept?: number;
  followed?: IdChange[];
  changedIds?: IdChange[];
  // No diagram of this name was handed in the round before, and these were.
  instead?: string[];
};

const PARTS = { boxes: 'box', arrows: 'connection', zones: 'zone' } as const;

// How many of each were added, removed and changed; a box changed and moved counts once.
function counted(changes: readonly DiagramChange[], part: string): Counts {
  const ids = { added: new Set(), removed: new Set(), changed: new Set() };
  for (const change of changes) {
    if (change.change === 'retitled' || change.what !== part) continue;
    ids[change.change === 'moved' ? 'changed' : change.change].add(change.id);
  }
  return { added: ids.added.size, removed: ids.removed.size, changed: ids.changed.size };
}

// The versions of each name on the item, oldest first.
function versionsOf(project: Project, itemId: string): Map<string, EvidenceRecord[]> {
  const files = new Map<string, EvidenceRecord[]>();
  for (const entry of selectEvidence(project.db, itemId))
    if (entry.kind === 'diagram')
      files.set(entry.filename, [...(files.get(entry.filename) ?? []), entry]);
  return files;
}

const drawing = (project: Project, entry: EvidenceRecord): DiagramDoc | undefined => {
  const read = docOfEvidence(project, entry);
  return read.ok ? read.doc : undefined;
};

// What the person did to a box is kept by its id: a box followed to another takes its place and its
// looks, and an arrow named after it its own. The earlier rows stay, for the earlier versions; one
// the person made on the new id since is kept.
function carry(
  project: Project,
  itemId: string,
  file: string,
  moves: readonly { part: 'box' | 'arrow'; from: string; to: string }[],
): void {
  if (moves.length === 0) return;
  transaction(project.db, () => {
    const place = project.db.prepare(
      `INSERT INTO diagram_layout (item_id, file, node_id, x, y, at, surface)
       SELECT item_id, file, ?, x, y, at, surface FROM diagram_layout
       WHERE item_id = ? AND file = ? AND node_id = ?
       ON CONFLICT (item_id, file, node_id)
       DO UPDATE SET x = excluded.x, y = excluded.y, at = excluded.at, surface = excluded.surface
       WHERE excluded.at > diagram_layout.at`,
    );
    const look = project.db.prepare(
      `INSERT INTO diagram_look (item_id, file, part, target, look, at, surface)
       SELECT item_id, file, part, ?, look, at, surface FROM diagram_look
       WHERE item_id = ? AND file = ? AND part = ? AND target = ?
       ON CONFLICT (item_id, file, part, target)
       DO UPDATE SET look = excluded.look, at = excluded.at, surface = excluded.surface
       WHERE excluded.at > diagram_look.at`,
    );
    for (const { part, from, to } of moves) {
      if (part === 'box') place.run(to, itemId, file, from);
      look.run(to, itemId, file, part, from);
    }
  });
}

// What the newest version of one name did to the one of the round before; what follows is carried.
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
  carry(project, itemId, newest.filename, [
    ...facts.followed.map(({ from, to }) => ({ part: 'box' as const, from, to })),
    // A Mermaid arrow's id is made of its ends.
    ...was.edges.flatMap(({ id }, at) => {
      const to = facts.was.edges[at]?.id;
      return to === undefined || to === id ? [] : [{ part: 'arrow' as const, from: id, to }];
    }),
  ]);
  const path =
    project.dataDir === undefined ? undefined : evidenceReadPath(project.dataDir, earlier);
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
// handed in before. A followed box takes the person's places and looks here, where its new id first
// reaches Otea.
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
    return [...versionsOf(project, item.id).values()].flatMap((versions) => {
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
  const { file, instead } = since;
  if (instead)
    return [
      `${file}: no diagram of this name was handed in the round before (${instead.join(', ')} was), so nothing is compared: the person's places are kept by file name and box id.`,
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
  const { followed = [], changedIds = [], of = 0, kept = 0, path } = since;
  const lines = [
    `Against the round before (#${since.since} ${file}): ${counts.join(', ') || 'no box, arrow or zone changed'}.`,
  ];
  if (followed.length > 0)
    lines.push(
      `  ${many(followed.length, 'box has a new id', 'boxes have new ids')} and the same words and arrows (${ids(followed)}): the person's ${followed.length === 1 ? 'place and looks follow it' : 'places and looks follow them'}.`,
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
