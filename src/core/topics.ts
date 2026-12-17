// Conversation topics: how the turns of the one conversation are grouped, so the person can see what
// was talked about, where each matter stands, and continue it months later. A topic is only a grouping
// of turns (the unit is the turn: the root, see core/conversation.ts); a turn stands in one topic, in
// several, or in none. Where a topic stands is never written: it is read from the state of its items,
// else from its last message (src/app/topics.ts), and said as a key with its facts so the desk and the
// phone say it in the person's language.

// How a turn came to stand in a topic, in the order the rule applies (the first that applies wins):
//   person     the person said it: written in an open topic, `#`, or moved or put there by them
//   cite       it cites, or answers, a message that stands in a topic
//   assistant  the assistant said it in the same `say`
//   item       the one item it is about, when a topic holds that item
//   upgrade    the turn was grouped when the topics were introduced (by the one item it is about)
export const TOPIC_HOWS = ['person', 'cite', 'assistant', 'item', 'upgrade'] as const;
export type TopicHow = (typeof TOPIC_HOWS)[number];

// Who gave a topic its name: the person (final), the assistant (it may rename its own names only), or
// Otea itself (the upgrade, which named a topic after an item).
export type NameBy = 'person' | 'assistant' | 'otea';

// What the person's acts on topics do. Each is undone by its act number.
export const TOPIC_ACTS = ['rename', 'move', 'also', 'join'] as const;
export type TopicActKind = (typeof TOPIC_ACTS)[number];

export const TOPIC_NAME_MAX = 60;

// The short list the assistant gets with each message: at most this many topics and characters.
export const SHORT_LIST_MAX_TOPICS = 12;
export const SHORT_LIST_MAX_CHARS = 1_400;
// How many of the most recent topics it always holds, and how long a topic counts as touched.
export const SHORT_LIST_RECENT = 8;
export const TOUCHED_FOR_MS = 48 * 60 * 60_000;
// What a message sent in a topic, or that cites, carries to the assistant: the topic's last messages.
export const TOPIC_CONTEXT_MAX_CHARS = 3_000;
// The words cited, as the assistant reads them.
export const CITED_MAX_CHARS = 600;

// What the server left out of, or changed in, a message of the person's, as a code with its facts:
// the desk says it in the person's language (the English `notes` of the answer are for the CLI).
export type NoteCode =
  | { code: 'cite_gone'; message: number }
  | { code: 'topic_gone'; topic: string }
  | { code: 'topic_joined'; topic: string; into: string };

export function topicRef(id: number): string {
  return `t${id}`;
}

// A topic id as a person or an agent writes it: t12, T12, t-12, #12 or 12.
export function topicIdOf(text: string): number | undefined {
  const match = /^\s*#?t?-?(\d+)\s*$/i.exec(text);
  const id = match === null ? Number.NaN : Number(match[1]);
  return Number.isInteger(id) && id >= 1 ? id : undefined;
}

// What is true of a topic now, as a key with its facts. `item`/`agent`/`at` are the facts the desk
// and the phone put in their own sentence; `textOfStanding` is the command line's.
//   waits       an item of the topic waits for the person (their turn, or stuck)
//   working     an agent holds an item of it (`status`: how the agent is, agent-status.ts)
//   queued      an item waits for an agent that has not taken it
//   waiting_on  the person marked its item as waiting on someone else
//   done        every item of it is closed (`closes`: done or discarded)
//   said        no item decides it: the last message of the topic (`by`)
export type Standing =
  | { key: 'waits'; item: string; at: string; count: number; stuck?: true; asks?: string }
  | { key: 'working'; item: string; at: string; count: number; agent: string; status: string }
  | { key: 'queued'; item: string; at: string; count: number }
  | { key: 'waiting_on'; item: string; at: string; count: number; who: string }
  | { key: 'done'; item: string; at: string; count: number; closes: 'done' | 'discarded' }
  // `said`: the last words of the topic, cut, as they were said (never a summary).
  | { key: 'said'; at: string; by: 'person' | 'assistant'; said: string };

// The list's three groups (the mock): what waits for the person, what is in progress, the rest.
export type TopicGroup = 'waits' | 'progress' | 'other';

export function groupOf(standing: Standing): TopicGroup {
  if (standing.key === 'waits') return 'waits';
  if (standing.key === 'working' || standing.key === 'queued' || standing.key === 'waiting_on')
    return 'progress';
  return 'other';
}

// A person or an agent is named in at most this many characters in a line, so one long value never
// hides the rest of it.
const NAME_CUT = 24;

const day = (at: string) => at.slice(0, 10);

// The standing in words, for the command line and the assistant (the desk says it in the person's
// language from the key).
export function textOfStanding(standing: Standing): string {
  const more = 'count' in standing && standing.count > 1 ? ` (+${standing.count - 1} more)` : '';
  switch (standing.key) {
    case 'waits':
      return `${standing.item} waits for the person${standing.stuck ? ' (stuck)' : ''}${more}`;
    case 'working':
      return `${cutText(standing.agent, NAME_CUT)} works on ${standing.item}${more}`;
    case 'queued':
      return `${standing.item} waits for an agent${more}`;
    case 'waiting_on':
      return `${standing.item} waits on ${cutText(standing.who, NAME_CUT)}${more}`;
    case 'done':
      return `${standing.item} ${standing.closes === 'done' ? 'done' : 'dropped'}${more}`;
    case 'said':
      return `last said by the ${standing.by}, ${day(standing.at)}`;
  }
}

// A name as it is compared: lower case, no accents, only letters and digits.
const folded = (text: string) =>
  text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word !== '');

// Words that say nothing of the matter (Spanish and English).
const FILLER = new Set(
  'de del la las el los lo y e en a al un una the of and for to with on in an'.split(' '),
);

function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, at) => at);
  for (let i = 1; i <= a.length; i += 1) {
    const next = [i];
    for (let j = 1; j <= b.length; j += 1) {
      next[j] = Math.min(
        (row[j] ?? 0) + 1,
        (next[j - 1] ?? 0) + 1,
        (row[j - 1] ?? 0) + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    }
    row = next;
  }
  return row[b.length] ?? 0;
}

// The words of a name that tell it apart: without the small ones, each with its forms (a plural is
// its singular). A digit and a short word are never small: «Fase 1» and «Fase 2» are two names.
function wordsOf(name: string): string[][] {
  const words = folded(name);
  const telling = words.filter((word) => !FILLER.has(word));
  return [...new Set(telling.length > 0 ? telling : words)].sort().map((word) => {
    const forms = [word];
    if (word.length > 3 && word.endsWith('s')) forms.push(word.slice(0, -1));
    if (word.length > 4 && word.endsWith('es')) forms.push(word.slice(0, -2));
    return forms;
  });
}

const sameWord = (a: string[], b: string[]) => a.some((form) => b.includes(form));

// A word long enough that one letter does not make another word.
const LONG_WORD = 6;

// Two names that would make the same topic: the same words in any order, with accents, capitals,
// plurals and small words set aside, or one slip of one letter in one long word. A different digit
// or short word is another name.
export function nearEqual(a: string, b: string): boolean {
  const [x, y] = [wordsOf(a), wordsOf(b)];
  if (x.length === 0 || x.length !== y.length) return false;
  const restY = [...y];
  const odd: string[][] = [];
  for (const word of x) {
    const at = restY.findIndex((other) => sameWord(word, other));
    if (at >= 0) restY.splice(at, 1);
    else odd.push(word);
  }
  if (odd.length === 0) return true;
  const [mine] = odd;
  const [theirs] = restY;
  if (odd.length !== 1 || restY.length !== 1 || mine === undefined || theirs === undefined)
    return false;
  const [p, q] = [mine[0] ?? '', theirs[0] ?? ''];
  return Math.min(p.length, q.length) >= LONG_WORD && !/\d/.test(p + q) && distance(p, q) <= 1;
}

// A name the assistant or the person gave, checked: one line, not empty, not longer than a name.
export function checkedName(name: string): { name: string } | { problem: string } {
  const one = name.replace(/\s+/g, ' ').trim();
  if (one === '') return { problem: 'the name is empty' };
  if (one.length > TOPIC_NAME_MAX)
    return {
      problem: `a name takes at most ${TOPIC_NAME_MAX} characters (2 to 5 words say the matter)`,
    };
  return { name: one };
}

// What is cut to fit a line.
export function cutText(text: string, max: number): string {
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length <= max ? line : `${line.slice(0, max - 1).trimEnd()}…`;
}
