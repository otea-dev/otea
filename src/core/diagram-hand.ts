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

// The most stretches a path is kept with.
export const MAX_VIA = 40;
// The most arrows shaped by hand on one diagram.
export const KEPT_SHAPES = 1000;
