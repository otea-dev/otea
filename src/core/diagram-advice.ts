// What makes a diagram that reads hard to understand, as advice for the agent that drew it: a few
// rules, each with its reason, and none that the examples of `otea diagram` set off. It never
// refuses a file.

import type { DiagramDoc } from './diagram.ts';
import { quoteAgent } from './quote.ts';

// Past these a drawing is no longer taken in at a glance.
export const GLANCE = {
  boxes: 15,
  participants: 7,
  messages: 20,
  moments: 12,
  options: 4,
  rows: 8,
  label: 40,
  // Fewer coloured boxes than this may well differ each.
  colours: 4,
} as const;

// The first few of a list of ids, and how many more.
const named = (ids: readonly string[]) =>
  ids.length > 5 ? `${ids.slice(0, 5).join(', ')} and ${ids.length - 5} more` : ids.join(', ');

const boxes = (count: number) => (count === 1 ? '1 box' : `${count} boxes`);

function tooMany(doc: DiagramDoc): string[] {
  const view = doc.view ?? 'flow';
  const over = (count: number, most: number, what: string, then: string) =>
    count > most ? [`${count} ${what}: past ${most} it is not taken in at a glance; ${then}.`] : [];
  if (view === 'sequence')
    return [
      ...over(doc.nodes.length, GLANCE.participants, 'participants', 'keep those who matter'),
      ...over(doc.edges.length, GLANCE.messages, 'messages', 'split it by moment'),
    ];
  if (view === 'compare') {
    const count = (of: (node: DiagramDoc['nodes'][number]) => string | undefined) =>
      new Set(doc.nodes.map(of).filter((each) => each !== undefined)).size;
    return [
      ...over(
        count((node) => node.zone),
        GLANCE.options,
        'options',
        'leave out those already discarded',
      ),
      ...over(
        count((node) => node.row),
        GLANCE.rows,
        'rows',
        'keep the questions that decide',
      ),
    ];
  }
  if (view === 'timeline')
    return over(doc.nodes.length, GLANCE.moments, 'moments', 'keep those that matter');
  return over(
    doc.nodes.length,
    GLANCE.boxes,
    'boxes',
    'group details in descriptions, or split it',
  );
}

function longLabels(doc: DiagramDoc): string[] {
  const ids = [...doc.nodes, ...doc.edges]
    .filter(({ label }) => (label?.length ?? 0) > GLANCE.label)
    .map(({ id }) => id);
  return ids.length
    ? [
        `Labels over ${GLANCE.label} characters (${named(ids)}): say it in a few words; a box's "description" holds the rest.`,
      ]
    : [];
}

function sequenceAdvice(doc: DiagramDoc): string[] {
  if (doc.view !== 'sequence') return [];
  if (doc.edges.length === 0)
    return ['A sequence with no messages shows no order: its messages are the "edges".'];
  const silent = doc.edges.filter(({ label }) => label === undefined).map(({ id }) => id);
  return [
    ...(silent.length
      ? [`Messages with no words (${named(silent)}): the person cannot tell what is said.`]
      : []),
    ...rivals(doc),
  ];
}

// Two answers from the same one to the same one, with nothing asked of it in between, read as one
// after the other when only one happens.
function rivals(doc: DiagramDoc): string[] {
  if (doc.frames?.length) return [];
  const last = new Map<string, string>();
  for (const { id, from, to, style } of doc.edges) {
    // Asked again: its next answer is another one.
    for (const key of [...last.keys()]) if (JSON.parse(key)[0] === to) last.delete(key);
    if (style !== 'async' || from === to) continue;
    const key = JSON.stringify([from, to]);
    const before = last.get(key);
    if (before !== undefined)
      return [
        `Answers ${before} and ${id} go the same way with nothing asked in between: if only one of them happens, put them in a "frames" of kind "either" (see otea diagram sequence); if both do, leave them.`,
      ];
    last.set(key, id);
  }
  return [];
}

// A line of boxes with nothing said on the way: where a thing that changes is best told as a story.
function chain(doc: DiagramDoc): string[] {
  const { nodes, edges } = doc;
  if ((doc.view ?? 'flow') !== 'flow' || doc.story || nodes.length < 4) return [];
  const once = (end: 'from' | 'to') =>
    new Set(edges.map((edge) => edge[end])).size === edges.length;
  if (edges.length !== nodes.length - 1 || !once('from') || !once('to')) return [];
  return [
    'One straight line of steps: if something travels it or changes at each stop, a "story" lets the person see it change (otea diagram story).',
  ];
}

function timelineAdvice(doc: DiagramDoc): string[] {
  if (doc.view !== 'timeline') return [];
  const undated = doc.nodes.filter(({ when }) => when === undefined).map(({ id }) => id);
  return undated.length
    ? [`Boxes of a timeline with no "when" (${named(undated)}): say the moment of each.`]
    : [];
}

function compareAdvice(doc: DiagramDoc): string[] {
  if (doc.view !== 'compare') return [];
  const options = [...new Set(doc.nodes.flatMap(({ zone }) => zone ?? []))];
  if (options.length < 2)
    return [
      'A compare with fewer than two options compares nothing: a zone is an option, with its boxes in it.',
    ];
  const rows = [...new Set(doc.nodes.flatMap(({ row }) => row ?? []))];
  if (rows.length === 0)
    return ['No box says "row", so nothing reads across: "row" is the question a box answers.'];
  const answered = new Set(doc.nodes.map(({ zone, row }) => JSON.stringify([zone, row])));
  const holes = rows.flatMap((row) =>
    options
      .filter((zone) => !answered.has(JSON.stringify([zone, row])))
      .map((zone) => `${quoteAgent(row, 30)} for ${zone}`),
  );
  return holes.length
    ? [`Holes (${named(holes)}): answer them, or say in the box that it is not known.`]
    : [];
}

// What the file says that the form chosen does not draw.
function unread(doc: DiagramDoc): string[] {
  const view = doc.view ?? 'flow';
  const only = (field: 'when' | 'row', form: 'timeline' | 'compare') => {
    const count = view === form ? 0 : doc.nodes.filter((node) => node[field] !== undefined).length;
    return count
      ? [`${boxes(count)} with "${field}", which only a ${form} shows: set "view": "${form}".`]
      : [];
  };
  return [
    ...only('when', 'timeline'),
    ...only('row', 'compare'),
    ...(view !== 'sequence' && doc.frames?.length
      ? ['"frames" are drawn in a sequence only: set "view": "sequence", or leave them out.']
      : []),
  ];
}

function colours(doc: DiagramDoc): string[] {
  const used = doc.nodes.flatMap(({ color }) => color ?? []);
  return used.length >= GLANCE.colours &&
    used.length === doc.nodes.length &&
    new Set(used).size === used.length
    ? [
        'Every box has a colour of its own, so colour says nothing: give one colour to what belongs together.',
      ]
    : [];
}

const plain = (text: string) =>
  text
    .toLowerCase()
    .replace(/[\s.]+/g, ' ')
    .trim();

function story(doc: DiagramDoc): string[] {
  if (!doc.story) return [];
  const drawn = new Set(
    [...doc.nodes, ...doc.edges].flatMap(({ label }) => label ?? []).map(plain),
  );
  const repeats = doc.story.every(
    ({ say, carries, becomes }) =>
      carries === undefined && becomes === undefined && drawn.has(plain(say)),
  );
  return repeats
    ? [
        'The story only repeats labels already drawn: say what happens at each step, or what travels ("carries") or changes ("becomes"), or leave it out.',
      ]
    : [];
}

// Mermaid has no place Otea reads a title from.
function untitled(doc: DiagramDoc): string[] {
  return doc.title === undefined && doc.from !== 'mermaid'
    ? ['No "title": the person looks for the answer first; say it there, in one sentence.']
    : [];
}

// «Completar el pago» is a step of theirs: the bare words count only where nothing else is said.
const EMPTY =
  /(?<!\p{L})(?:por completar|por definir|to be completed|to be defined|tbd)(?!\p{L})|^\W*(?:(?:a )?completar(?: aquí)?|to do|fill in(?: here)?)\W*$/iu;

function empty(doc: DiagramDoc): string[] {
  const ids = doc.nodes
    .filter(({ label, description }) => EMPTY.test(label) || EMPTY.test(description ?? ''))
    .map(({ id }) => id);
  return ids.length > 1
    ? [
        `Boxes left to fill in (${named(ids)}): they tell the person nothing; put a likely example and say it is one, or leave them out.`,
      ]
    : [];
}

// A group round everything groups nothing.
function oneGroup(doc: DiagramDoc): string[] {
  const [zone, more] = doc.zones;
  return (doc.view ?? 'flow') === 'flow' &&
    zone !== undefined &&
    more === undefined &&
    doc.nodes.length > 2 &&
    doc.nodes.every((node) => node.zone === zone.id)
    ? [
        `One group (${zone.id}) holds every box, so it groups nothing: make each part a group with its own boxes in it, or leave it out.`,
      ]
    : [];
}

export function diagramAdvice(doc: DiagramDoc): string[] {
  return [
    ...untitled(doc),
    ...empty(doc),
    ...oneGroup(doc),
    ...tooMany(doc),
    ...longLabels(doc),
    ...sequenceAdvice(doc),
    ...chain(doc),
    ...timelineAdvice(doc),
    ...compareAdvice(doc),
    ...unread(doc),
    ...colours(doc),
    ...story(doc),
    ...(doc.looksDropped
      ? [`Left out, not names Otea draws: ${doc.looksDropped.join('; ')}.`]
      : []),
  ];
}
