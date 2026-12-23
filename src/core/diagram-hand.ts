// What a person may set on an arrow of a diagram by hand, as the page draws it and the server keeps
// it (app/diagram-layout.ts). It is layout, like where a box stands, and says nothing of the diagram.

// A place on a side of a box: the side, and how far along it from its middle.
export type Port = { side: 'l' | 'r' | 't' | 'b'; at: number };
// Where the arrow leaves and reaches its boxes, and where each stretch between runs (x for an
// upright one, y for a level one, in turn).
export type HandPath = { from: Port; to: Port; via: number[] };
// An arrow's path, and where its words sit along it (0 to 1).
export type Hand = { path?: HandPath | undefined; label?: number | undefined };
// Where a box stands.
export type Place = { x: number; y: number };
// What a shape was made for: the arrow's two boxes and where they stood, its words, and how many
// arrows went from the one to the other. Kept with it, and its path is drawn only while the boxes
// stand like that; a shape that does not fit stays kept.
export type MadeFor = {
  ends: [string, string];
  words: string;
  among: number;
  places: [Place, Place];
};
export type KeptHand = Hand & MadeFor;

// What a shape of an arrow is made for, but for where its boxes stand.
export type Made = Omit<MadeFor, 'places'>;

export function madeFor(
  arrows: readonly { id: string; from: string; to: string; label?: string | undefined }[],
): Map<string, Made> {
  const pair = ({ from, to }: { from: string; to: string }) => JSON.stringify([from, to]);
  const among = new Map<string, number>();
  for (const a of arrows) among.set(pair(a), (among.get(pair(a)) ?? 0) + 1);
  return new Map(
    arrows.map((a) => [
      a.id,
      { ends: [a.from, a.to], words: a.label ?? '', among: among.get(pair(a)) ?? 1 },
    ]),
  );
}

// An id that only says which arrow it is among those between the same two boxes (a Mermaid file's
// `a->b`, `a->b#2`).
export const countedArrow = (id: string, [from, to]: readonly [string, string]): boolean =>
  id === `${from}->${to}` || id.startsWith(`${from}->${to}#`);

// The same arrow a shape was made for: between the same boxes and, where its id only counts it,
// with the same words and as many of them.
export function sameArrow(id: string, made: Made, now: Made): boolean {
  const [from, to] = now.ends;
  if (made.ends[0] !== from || made.ends[1] !== to) return false;
  return !countedArrow(id, now.ends) || (made.words === now.words && made.among === now.among);
}

// Whether a look kept under an id is this arrow's: judged as a shape is, by the words kept with it.
// One kept with none (before they were) is taken as it is.
export function lookFits(
  id: string,
  { words, among }: { words?: string | undefined; among?: number | undefined },
  now: Made,
): boolean {
  if (words === undefined || among === undefined) return true;
  return sameArrow(id, { ends: now.ends, words, among }, now);
}

// What a look of that arrow keeps of it: nothing where its id is its own.
export const lookWords = (id: string, { ends, words, among }: Made) =>
  countedArrow(id, ends) ? { words, among } : {};

// The most stretches a path is kept with.
export const MAX_VIA = 40;
// The most arrows shaped by hand on one diagram.
export const KEPT_SHAPES = 1000;
