import { createContext } from 'react';

// Boxes drawn over a picture of the reader, by evidence id: what a Width Lens report says is wrong at
// the width of its capture. The report gives each box in the pixels of the picture (scale 1, origin
// at its top left) and the picture's own size, so the overlay is that size and the picture clips what
// leaves it: nothing is ever drawn outside the picture. Provided by the card that opens the reader;
// no other picture takes marks from here.
export type BoxMark = { x: number; y: number; w: number; h: number; strong?: boolean };
export type PictureMarks = { width: number; height: number; boxes: readonly BoxMark[] };

export const BoxMarks = createContext<ReadonlyMap<number, PictureMarks> | undefined>(undefined);
