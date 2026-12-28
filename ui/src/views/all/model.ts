import type { AskedEntry } from '../../../../src/server/projects.ts';
import { type TocaContext, tocaSection } from '../../derive/toca.ts';
import type { PendingEntry } from '../../pending.ts';
import { rowKeyOf } from '../../pending.ts';
import type { ProjectOverview, WaitingItem } from '../../types.ts';
import { byPriority } from '../board/matrix.ts';

// Te toca of every project (#/projects): each project's waiting work, as the server read it
// (src/server/projects.ts, the same rules as `otea pending`), each row in the section that
// project's own Te toca puts it (derive/toca.ts). Nothing here judges what waits.

export const ALL_SECTIONS = [
  'preguntas',
  'atasco',
  'revisiones',
  'propios',
  'avisos',
  'sinagente',
] as const;

export type AllSection = (typeof ALL_SECTIONS)[number];

// `key` is unique over every project, as ids repeat across them (PED-1 in each). This project's rows
// keep the key Te toca gives them, so one opens beside the list as it does there.
export type AllRow = {
  key: string;
  project: ProjectOverview;
  section: AllSection;
  since: string | null;
} & ({ item: WaitingItem; entry?: undefined } | { entry: AskedEntry; item?: undefined });

export type ProjectTurn = {
  project: ProjectOverview;
  sections: { section: AllSection; rows: AllRow[] }[];
  count: number;
  // Since when the oldest of its rows waits.
  oldest: string | null;
};

// What Te toca reads a row with, over one project's own items.
export function contextOf(project: ProjectOverview, now: number): TocaContext {
  return {
    now,
    feed: project.waiting.flatMap((item) => item.moves ?? []),
    types: (item) => (item as WaitingItem).typeView,
    onBoard: (item) => !!(item as WaitingItem).onBoard,
    leadsTo: (item) => (item as WaitingItem).leadsTo,
    find: (id) => project.waiting.find((item) => item.id === id),
    agents: null,
  };
}

// The section of that project's Te toca: one of yours, since only what waits for you is here.
function sectionOf(item: WaitingItem, ctx: TocaContext): AllSection {
  const section = tocaSection(item, ctx);
  return ALL_SECTIONS.find((each) => each === section) ?? 'revisiones';
}

// What is no item, in the section of Te toca that holds it: the questions that are no item stand
// with the questions, an agent's report and a board nobody works under their own headings.
const entrySection = (kind: PendingEntry['kind']): AllSection =>
  kind === 'escalation' ? 'avisos' : kind === 'worker' ? 'sinagente' : 'preguntas';

const at = (since: string | null): number =>
  since === null ? Number.POSITIVE_INFINITY : Date.parse(since);

const oldestFirst = (a: AllRow, b: AllRow) => at(a.since) - at(b.since);

// The rows of one section: the one waiting longest first; your own steps in the order you fixed on
// the board's matrix, then by age (as Te toca).
export function inSection(rows: readonly AllRow[], section: AllSection): AllRow[] {
  const sorted = rows.filter((row) => row.section === section).sort(oldestFirst);
  if (section !== 'propios') return sorted;
  const items = sorted.flatMap((row) => (row.item ? [row.item] : []));
  const order = byPriority(items);
  return [...sorted].sort(
    (a, b) => order.indexOf(a.item as WaitingItem) - order.indexOf(b.item as WaitingItem),
  );
}

export function rowsOf(project: ProjectOverview, now: number): AllRow[] {
  if (project.unavailable !== undefined) return [];
  const keyOf = (own: string) => (project.current ? own : `${project.id}:${own}`);
  const ctx = contextOf(project, now);
  const items: AllRow[] = project.waiting.map((item) => ({
    key: keyOf(item.id),
    project,
    section: sectionOf(item, ctx),
    since: item.since ?? item.enteredAt ?? item.updatedAt,
    item,
  }));
  const off: AllRow[] = (project.asking ?? []).map((entry) => ({
    key: keyOf(rowKeyOf(entry)),
    project,
    section: entrySection(entry.kind),
    since: entry.since,
    entry,
  }));
  return [...items, ...off];
}

export function turnOf(project: ProjectOverview, now: number): ProjectTurn {
  const rows = rowsOf(project, now);
  const sections = ALL_SECTIONS.map((section) => ({
    section,
    rows: inSection(rows, section),
  })).filter((each) => each.rows.length > 0);
  const oldest = [...rows].sort(oldestFirst)[0]?.since ?? null;
  return { project, sections, count: rows.length, oldest };
}

// What holds an agent up first (a question, stuck work), then what you decide; among those, the one
// waiting longest.
function urgency(turn: ProjectTurn): [number, number] {
  const first = turn.sections[0]?.section;
  const rank = first === undefined ? ALL_SECTIONS.length : ALL_SECTIONS.indexOf(first);
  return [rank <= 1 ? 0 : 1, at(turn.oldest)];
}

const byUrgency = (a: ProjectTurn, b: ProjectTurn) => {
  const [ra, sa] = urgency(a);
  const [rb, sb] = urgency(b);
  return ra - rb || sa - sb || a.project.name.localeCompare(b.project.name);
};

// The projects the page lists, in the order it keeps: the one it was opened with (`kept`), so a row
// never moves under the eye; a project that starts to wait while you look goes after them, the most
// urgent first. One that could not be read is listed last and says so, never as nothing waiting.
export function listed(turns: readonly ProjectTurn[], kept: readonly string[]): ProjectTurn[] {
  const held = kept.flatMap((id) => turns.find((turn) => turn.project.id === id) ?? []);
  const known = new Set(kept);
  const fresh = turns
    .filter((turn) => !known.has(turn.project.id) && turn.count > 0)
    .sort(byUrgency);
  const unread = turns.filter(
    (turn) => !known.has(turn.project.id) && turn.project.unavailable !== undefined,
  );
  return [...held, ...fresh, ...unread];
}

// Every project with nothing for you: said in one line at the end.
export const quietNames = (
  turns: readonly ProjectTurn[],
  shown: readonly ProjectTurn[],
): string[] => {
  const on = new Set(shown.map((turn) => turn.project.id));
  return turns.filter((turn) => !on.has(turn.project.id)).map((turn) => turn.project.name);
};

export const totalWaiting = (turns: readonly ProjectTurn[]): number =>
  turns.reduce((sum, turn) => sum + turn.count, 0);
