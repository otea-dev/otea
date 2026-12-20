import { type AssistantWake, spokeThisSession } from '../app/assistant.ts';
import {
  conversationText,
  type ReadCommit,
  readAsAssistant,
  unreadFromPerson,
} from '../app/conversation.ts';
import { type ItemView, showItem } from '../app/items.ts';
import { roundNotesOf } from '../app/notes.ts';
import type { Project } from '../app/project.ts';
import type { Performer } from '../core/authority.ts';
import { findItem } from '../store/queries.ts';
import { formatItemState } from './item-state.ts';
import { itemWarnings } from './item-warnings.ts';

// What `otea wait --assistant` returns at a wake besides why it woke: what the assistant would ask
// for next. The person's new messages whole, as `otea conversation` gives them (read, with their
// topic, their files and the number to answer), and where each item the wake names stands, in a few
// lines (the state view of `otea show`, src/cli/item-state.ts).
//
// Nothing is lost for what it carries, and nothing is said before it is true. A message is looked at
// the way `conversation` reads it but marked read (and heard, and the items it names noted as read)
// only once its words are written out (`Output.after`): a wait killed or failing before that leaves
// it as it was, unread, and the next wait gives it whole as new; one killed after the words are out
// and before the mark gives it again, never less. A message read and not answered comes back whole as
// owed (assistantWake); one that does not fit is left unread and the next wait returns it; and a wake
// for a message that another wait of the assistant read meanwhile gives that message whole too. A kind
// the person changed is not read here: its own wake brings it, and `conversation` clears it. Anything
// that cannot be read leaves the wake as it was.

// The most characters of the person's new messages one wake gives (the first is always whole), and
// the most items whose state it adds, and how much of the page's size those may take before the rest
// are named for `otea show`.
export const WAKE_MESSAGE_CHARS = 6000;
export const WAKE_ITEMS = 3;
export const WAKE_STATE_CHARS = 5000;
const WAKE_EVENTS = 2;

const ITEM_ID = /\b[A-Z][A-Z0-9]*-\d+\b/g;

// A test makes the process end at a named step of a wake, to look at what a kill leaves.
function crashPoint(step: string): void {
  if (process.env.OTEA_WAKE_CRASH === step) process.exit(97);
}

// ...and one after the words were written out, before anything says they were taken.
export const crashAfterWrite = (): void => crashPoint('printed');

// An item as its reader says it (its step and fields by name): `otea show`'s own reading.
export type View = (item: ItemView) => ItemView;

export type Carried = {
  text: string;
  // The items whose state the wake printed: what the assistant read of them.
  items: string[];
  // The messages it read (the person's new ones) and how many stay unread for the size limit.
  read?: { fresh: number[]; waiting: number };
  // What marks the messages it printed as read, once they are written out (commitRead).
  commit?: ReadCommit;
};

// The items a wake is about, in order, as many as exist.
function itemsOf(project: Project, wake: AssistantWake, said: readonly string[]): string[] {
  const named =
    wake.kind === 'ready_for_review' || wake.kind === 'escalation'
      ? [wake.ref ?? '']
      : wake.kind === 'landed'
        ? (wake.items ?? [])
        : wake.kind === 'person_message'
          ? said.flatMap((text) => text.match(ITEM_ID) ?? [])
          : [];
  const known = named.flatMap((id) => {
    const item = findItem(project.db, id);
    return item === undefined ? [] : [item.id];
  });
  return [...new Set(known)];
}

// The state of each item named, and the command for the rest.
function stateLines(
  project: Project,
  cwd: string,
  performer: Performer,
  ids: readonly string[],
  me: string,
  view: View,
): { lines: string[]; shown: string[] } {
  if (ids.length === 0) return { lines: [], shown: [] };
  // Over MCP the server is the agent's: its commands name no `--as`.
  const flag = performer.channel === 'mcp' ? '' : ` --as ${me}`;
  const blocks: string[] = [];
  const shown: string[] = [];
  let used = 0;
  for (const id of ids) {
    if (shown.length >= WAKE_ITEMS || (shown.length > 0 && used > WAKE_STATE_CHARS)) break;
    try {
      const item = showItem(project, id, performer);
      const block = formatItemState(view(item), itemWarnings(project, cwd, item), {
        events: WAKE_EVENTS,
        origin: false,
        notes: roundNotesOf(project, id),
      });
      blocks.push(block);
      shown.push(id);
      used += block.length;
    } catch {
      // Not read now: said, never silent. `otea show` reads it.
      blocks.push(`${id}: its state could not be read here; otea show ${id}${flag}`);
    }
  }
  const left = ids.filter(
    (id) => !shown.includes(id) && !blocks.some((b) => b.startsWith(`${id}:`)),
  );
  return {
    lines: [
      'Where the items named stand, read now:',
      blocks.join('\n\n'),
      ...(left.length === 0
        ? []
        : [`Left out for its size: ${left.map((id) => `otea show ${id}${flag}`).join(' ; ')}`]),
      `The whole page of one: otea show <id> --full${flag}`,
    ],
    shown,
  };
}

export function carryWake(
  project: Project,
  { cwd, me, performer, view }: { cwd: string; me: string; performer: Performer; view: View },
  wake: AssistantWake,
): Carried {
  crashPoint('taken');
  try {
    let lead = wake.text;
    let read: Carried['read'];
    let commit: ReadCommit | undefined;
    let said: string[] = [];
    // A message of the person's that waits, or one brought back as owed: a wake that names one that
    // is not there (a signal) is left as it was. A wake that came for a message another wait read
    // meanwhile (two waits of the assistant look at once) gives that message whole too, as owed: no
    // wait prints less than the message it woke for.
    const named = Number(wake.ref);
    const meanwhile =
      wake.kind === 'person_message' &&
      wake.owed === undefined &&
      Number.isInteger(named) &&
      unreadFromPerson(project) === 0
        ? named
        : undefined;
    const owed = wake.owed ?? meanwhile;
    if (wake.kind === 'person_message' && (owed !== undefined || unreadFromPerson(project) > 0)) {
      const lean = spokeThisSession(project.db, me);
      const got = readAsAssistant(project, {
        agent: me,
        lean,
        budget: WAKE_MESSAGE_CHARS,
        kindNews: false,
        // Marked read only once the words are written out (Output.after).
        defer: true,
        ...(owed === undefined ? {} : { include: [owed] }),
      });
      crashPoint('read');
      read = { fresh: got.fresh, waiting: got.waiting };
      commit = got.commit;
      const own = new Set([...got.fresh, ...(owed === undefined ? [] : [owed])]);
      said = got.messages
        .filter(({ id }) => own.has(id))
        .flatMap(({ text, context }) => [text, ...(context?.items ?? [])]);
      const talk = conversationText(me, got, Date.now(), undefined, { howTo: !lean });
      lead = wake.owed === undefined ? talk : `${wake.text}\n${talk}`;
    }
    const states = stateLines(project, cwd, performer, itemsOf(project, wake, said), me, view);
    crashPoint('composed');
    return {
      text: [lead, ...states.lines].join('\n'),
      items: states.shown,
      ...(read === undefined ? {} : { read }),
      ...(commit === undefined ? {} : { commit }),
    };
  } catch {
    // What could not be read stays as the wake had it: nothing is marked read that was not printed.
    return { text: wake.text, items: [] };
  }
}
