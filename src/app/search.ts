import { searchWords, wordsHeld } from '../core/search-words.ts';
import { listConversation } from './conversation.ts';
import { type ItemHit, itemHitLines, searchItems } from './item-search.ts';
import type { Project } from './project.ts';

// otea search: what was said or decided before. An agent looks here before it asks the person
// about it: in the items (title, fields, the whole thread: notes, answers, handoff notes) and in the
// conversation with the assistant, in this project or in every project of this computer.

export const TURN_HITS_AT_MOST = 5;

const SAID_MAX = 200;

const short = (text: string) => {
  const line = text.trim().replace(/\s+/g, ' ');
  return line.length <= SAID_MAX ? line : `${line.slice(0, SAID_MAX - 1).trimEnd()}…`;
};

// A turn of the conversation found: the message that holds the most of the words (`said`, by whom
// and when), and the question that began the turn, when that is another message.
export type TurnHit = {
  turn: number;
  said: string;
  by: string;
  at: string;
  asked?: string;
};

export type Found = { items: ItemHit[]; turns: TurnHit[] };

export type ProjectRef = { id: string; name: string };

// The turns of the conversation whose messages hold every word searched, the newest first. The
// message of a turn that holds the most words is the one shown; the latest when they tie.
function searchTurns(project: Project, search: string): TurnHit[] {
  const searched = searchWords(search);
  if (searched.length === 0) return [];
  const { messages } = listConversation(project, { search, limit: 200 });
  const turns = new Map<number, typeof messages>();
  for (const message of messages)
    turns.set(message.root, [...(turns.get(message.root) ?? []), message]);
  const hits = [...turns].map(([turn, inTurn]): TurnHit => {
    const top = inTurn.reduce((kept, each) => {
      const diff = wordsHeld(each.text, searched) - wordsHeld(kept.text, searched);
      return diff > 0 || (diff === 0 && each.id > kept.id) ? each : kept;
    });
    const first = inTurn.find((message) => message.id === turn);
    return {
      turn,
      said: short(top.text),
      by: top.by,
      at: top.at,
      ...(first && first.id !== top.id ? { asked: short(first.text) } : {}),
    };
  });
  return hits.sort((a, b) => b.turn - a.turn).slice(0, TURN_HITS_AT_MOST);
}

export function searchProject(project: Project, search: string): Found {
  return { items: searchItems(project, search), turns: searchTurns(project, search) };
}

// A project as the machine serves it: open, or not available (its data missing, say).
export type ServedForSearch = ProjectRef & { project?: Project | undefined };

export type FoundIn = { project: ProjectRef; found: Found };

// Every project given: this one first, then the others by name. A project that cannot be read is
// left out, and one with nothing found too.
export function searchEverywhere(
  served: readonly ServedForSearch[],
  currentId: string,
  search: string,
): FoundIn[] {
  const ordered = [...served].sort(
    (a, b) =>
      Number(b.id === currentId) - Number(a.id === currentId) ||
      a.name.localeCompare(b.name) ||
      a.id.localeCompare(b.id),
  );
  const all: FoundIn[] = [];
  for (const { id, name, project } of ordered) {
    if (!project) continue;
    try {
      const found = searchProject(project, search);
      if (found.items.length > 0 || found.turns.length > 0)
        all.push({ project: { id, name }, found });
    } catch {
      // A project whose data cannot be read now is left out of the others' answer.
    }
  }
  return all;
}

const day = (at: string) => at.slice(0, 10);

function turnLines(turn: TurnHit, indent: string): string[] {
  return [
    `${indent}${day(turn.at)}  turn ${turn.turn}  ${turn.by}: ${turn.said}`,
    ...(turn.asked ? [`${indent}    asked: ${turn.asked}`] : []),
  ];
}

// What a search found as lines, each kind said and how to open it: an item by otea show <id>, a turn
// of the conversation by its date and number (the desk's Assistant view opens it). `entries` carry their
// project when the search went over several.
export function searchText(
  entries: readonly { project?: ProjectRef; found: Found }[],
  search: string,
): string {
  const searched = search.trim();
  const found = entries.filter(({ found: each }) => each.items.length + each.turns.length > 0);
  if (found.length === 0) return `Nothing found for "${searched}".`;
  const blocks = found.flatMap(({ project, found: each }) => {
    const where = project ? ` in ${project.name}` : '';
    const there = project ? `, in ${project.name}` : '';
    const out: string[] = [];
    if (each.items.length > 0)
      out.push(
        [
          `Items${where} (otea show <id>${there}):`,
          ...each.items.flatMap((hit) =>
            itemHitLines(hit, project ? `${project.name}  ${hit.id}  ${hit.title}` : undefined),
          ),
        ].join('\n'),
      );
    if (each.turns.length > 0)
      out.push(
        [
          `Conversation with the assistant${where} (Assistant view, newest first; the desk opens a turn by its number):`,
          ...each.turns.flatMap((turn) => turnLines(turn, '  ')),
        ].join('\n'),
      );
    return out;
  });
  return blocks.join('\n\n');
}
