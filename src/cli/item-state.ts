import type { ItemView } from '../app/items.ts';
import { decisionsOf, type ItemQuestion, openQuestion } from '../core/board/questions.ts';
import { timeText } from '../core/time.ts';
import { lastEventRows, leaseLabel, noticeLabel, quietLabel } from './format.ts';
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
};

const ADVICE_WORDS = { send_back: 'recommends sending it back', doubt: 'has a doubt' } as const;

const oneLine = (text: string, max = 300): string => {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length <= max ? flat : `${flat.slice(0, max - 1)}…`;
};

// What the item waits for, in one line: the person, its holder, an agent, or nothing.
function waitsFor(item: ItemView): string {
  if (item.turn === 'none') return 'nothing: it is closed';
  if (item.setAside) return 'nobody: it is set aside for later';
  if (item.waitingOn)
    return `${item.waitingOn.who}: the person asked them, it is no wait of the person's`;
  if (item.turn === 'human') return 'the person';
  return item.lease ? `an agent: ${item.lease.holder} holds it` : 'an agent: nobody holds it yet';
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
    ...(events.length === 0 ? [] : ['Last events:', ...events.map((row) => `  ${row}`)]),
    ...(look.whole === undefined
      ? []
      : [`The whole page (fields, files, history, the step's instructions): ${look.whole}`]),
  ].join('\n');
}
