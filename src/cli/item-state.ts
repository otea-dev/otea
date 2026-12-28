import type { ItemView } from '../app/items.ts';
import { progressLine } from '../app/progress.ts';
import type { RelatedItem } from '../app/relations.ts';
import type { ItemNote } from '../core/board/notes.ts';
import { decisionsOf, type ItemQuestion, openQuestion } from '../core/board/questions.ts';
import { diagramSaid } from '../core/note-place.ts';
import { timeText } from '../core/time.ts';
import {
  indent,
  lastEventRows,
  leaseLabel,
  markedLines,
  noticeLabel,
  quietLabel,
} from './format.ts';
import type { ItemWarnings } from './item-warnings.ts';

// An item as the assistant reads it by default (`otea show <id>` under its name, and what its wake
// says of the items it names): where it stands, who holds it, what it waits for, every warning Otea
// has for it, the advice on it and its last events. The page (fields, files, history, the board's
// steps) is one command away, said in the last line. Nothing the assistant must warn of is left out:
// the warnings are the very ones `otea show --full` prints above the page (itemWarnings).

// The command that reads the whole page of an item.
export const wholeCommand = (id: string, as?: string): string =>
  `otea show ${id} --full${as === undefined ? '' : ` --as ${as}`}`;

export type StateLook = {
  // How many of the latest events to list.
  events: number;
  // Whether to say where the item came from (a turn of the conversation, a note).
  origin: boolean;
  // The command for the whole page; undefined says none.
  whole?: string | undefined;
  // The person's notes of the round under way (roundNotesOf), which the page prints in its Next block.
  notes?: readonly ItemNote[] | undefined;
};

const ADVICE_WORDS = { send_back: 'recommends sending it back', doubt: 'has a doubt' } as const;

const oneLine = (text: string, max = 300): string => {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length <= max ? flat : `${flat.slice(0, max - 1)}…`;
};

// The open items that hold this one back: what blocks it (an agent is offered it once they close).
const relatedOf = (item: ItemView): RelatedItem[] => item.relations as RelatedItem[];
const openBlockers = (item: ItemView) =>
  relatedOf(item).filter(({ kind, turn }) => kind === 'blocked_by' && turn !== 'none');

// What the item waits for, in one line: the person, its holder, an agent, or nothing.
function waitsFor(item: ItemView): string {
  if (item.turn === 'none') return 'nothing: it is closed';
  if (item.setAside) return 'nobody: it is set aside for later';
  if (item.waitingOn)
    return `${item.waitingOn.who}: the person asked them, it is no wait of the person's`;
  if (item.turn === 'human') return 'the person';
  if (item.lease) return `an agent: ${item.lease.holder} holds it`;
  const blockers = openBlockers(item);
  return blockers.length > 0
    ? `nobody yet: it is blocked by ${blockers.map(({ id }) => id).join(', ')}, which are still open, so no agent is offered it`
    : 'an agent: nobody holds it yet';
}

// How the other items stand beside this one, one short line each (the page has the table): what blocks
// it and what it blocks first, then its parent and its parts, then the rest, at most RELATED_LINES.
const RELATED_LINES = 8;
const RELATION_WORDS: Readonly<Record<ItemView['relations'][number]['kind'], string>> = {
  blocked_by: 'blocked by',
  blocks: 'blocks',
  parent: 'part of',
  child: 'part',
  duplicates: 'duplicates',
  duplicated_by: 'duplicated by',
  implements: 'implements',
  implemented_by: 'implemented by',
  relates: 'related to',
};
const RELATION_ORDER = Object.keys(RELATION_WORDS);

function relatedLines(item: ItemView, whole: string | undefined): string[] {
  const lines: string[] = [];
  if (item.children) {
    const { total, open, done, discarded } = item.children;
    lines.push(
      `Children: ${total - open} of ${total} closed (${done} done, ${discarded} discarded)`,
    );
  }
  const related = [...relatedOf(item)].sort(
    (a, b) => RELATION_ORDER.indexOf(a.kind) - RELATION_ORDER.indexOf(b.kind),
  );
  for (const { kind, id, state, turn, title } of related.slice(0, RELATED_LINES)) {
    lines.push(
      `${RELATION_WORDS[kind]} ${id} (${state}${turn === 'none' ? ', closed' : ''}): ${oneLine(title, 80)}`,
    );
  }
  if (related.length > RELATED_LINES) {
    lines.push(
      `and ${related.length - RELATED_LINES} more links${whole === undefined ? '' : `: ${whole}`}`,
    );
  }
  return lines;
}

// A note of the person's on the item, as they left it, and whether an agent answered it.
function noteLine({ note, text, by, answer, anchor }: ItemNote): string {
  // On a diagram, what the note is about goes first; a proposed change may be all of it.
  const on = anchor ? diagramSaid(anchor) : undefined;
  const said = [on, oneLine(text, 300)].filter(Boolean).join(' · ');
  return `note ${note} of ${by}${answer ? ` (answered by ${answer.by})` : ' (not answered)'}: ${said}`;
}

// A decision of the person's on the item, as they gave it.
function decisionLine({ text, answer }: ItemQuestion): string {
  const said =
    answer === undefined
      ? ''
      : answer.mode === 'delegated'
        ? 'left it to the agent'
        : answer.mode === 'option'
          ? `option ${answer.option ?? ''}, ${oneLine(answer.text, 120)}`
          : `in their words, ${oneLine(answer.text, 200)}`;
  return `the person answered "${oneLine(text, 120)}": ${said}`;
}

export function formatItemState(item: ItemView, found: ItemWarnings, look: StateLook): string {
  const asked = openQuestion(item.events);
  const decided = decisionsOf(item.events);
  const advice = item.advice ?? [];
  const events = lastEventRows(
    item.events.filter(({ type }) => type !== 'advice'),
    look.events,
  ).filter((row) => row !== '');
  return [
    ...(look.origin ? found.origin : []),
    ...found.warnings,
    `${item.id}  ${item.title}`,
    `state: ${item.state}  turn: ${item.turn}  collection: ${item.collection}`,
    ...(item.lease ? [leaseLabel(item.lease)] : []),
    ...(item.lease && item.notice ? [noticeLabel(item.lease.holder, item.notice)] : []),
    ...(item.lease && item.quiet ? [quietLabel(item.lease.holder, item.quiet)] : []),
    ...(item.progress ? [progressLine(item.progress)] : []),
    ...(item.waitingOn
      ? [
          `waiting on ${item.waitingOn.who} since ${timeText(item.waitingOn.at)}: the person marked it, it is no wait of theirs until they take it back (do not remind them of it)`,
        ]
      : []),
    ...(item.setAside
      ? [
          `set aside for later by ${item.setAside.by} since ${timeText(item.setAside.at)}: no agent is offered it and nobody is working on it until it is taken up again (otea claim ${item.id}) or the person acts on it`,
        ]
      : []),
    `waits for: ${waitsFor(item)}`,
    ...relatedLines(item, look.whole),
    ...(look.notes ?? []).slice(-3).map(noteLine),
    ...(asked
      ? [
          `open question by ${asked.by}${asked.for ? ` for ${asked.for}` : ''}: "${oneLine(asked.text)}"${asked.options ? ` (options: ${asked.options.map((option, at) => `${at + 1}) ${oneLine(option, 80)}`).join(' | ')})` : ''}`,
        ]
      : []),
    ...(item.missing.length > 0 && item.turn !== 'none'
      ? [`Missing to complete: ${item.missing.join(', ')}`]
      : []),
    ...(item.gates
      ? [
          `Gates: ${Object.entries(item.gates)
            .map(([action, allowed]) => `${action} ${allowed ? 'allowed' : 'blocked'}`)
            .join(', ')}`,
        ]
      : []),
    ...advice.map(
      ({ kind, by, note, assistant, verified, unchecked }) =>
        `advice, ${assistant ? 'yours' : by} ${ADVICE_WORDS[kind]}${verified ? '' : unchecked ? ' (unverified: Otea could not check it in time)' : ' (unverified: Otea cannot tell it came from that agent)'}: ${oneLine(note, 400)}`,
    ),
    ...decided.slice(-3).map(decisionLine),
    ...(item.evidence.some(({ marks }) => marks)
      ? ['Marked pictures:', ...markedLines(item.evidence).map(indent)]
      : []),
    ...(events.length === 0 ? [] : ['Last events:', ...events.map((row) => `  ${row}`)]),
    ...(look.whole === undefined
      ? []
      : [`The whole page (fields, files, history, the step's instructions): ${look.whole}`]),
  ].join('\n');
}
