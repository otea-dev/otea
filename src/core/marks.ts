// The marks a person puts on a picture they attach: numbered points and zones, a note on each, in
// the pixels of the picture as it is stored (which has the numbers drawn on it). They are kept with
// the file they are on and are the person's: only what they attach from the desk or a phone brings
// them, an agent has no way to write or change one, and the notes are data, never followed.

// The limits of one send (a message, a note, a new item): the zones on all its pictures, the
// length of a note, and the size of all of it as JSON.
export const MAX_MARKS = 50;
export const MAX_MARK_CHARS = 2000;
export const MAX_MARKS_BYTES = 64 * 1024;

// A point has no width and no height.
export type PictureMark = { n: number; x: number; y: number; w: number; h: number; text: string };

// Where marks copied to another file were made.
export type MarksSource = { message: number } | { note: number } | { item: string };

// `over`: put on the file after it was stored, so its numbers are not drawn on the picture itself:
// whoever shows it draws them over it.
export type PictureMarks = {
  w: number;
  h: number;
  marks: PictureMark[];
  from?: MarksSource;
  over?: true;
};

// What the desk and the phone send for one picture; Otea numbers the marks, in the order of the
// files, which is the order the numbers are drawn in.
export type MarksInput = { w: number; h: number; marks: Omit<PictureMark, 'n'>[] };

// As a row keeps them, and back. A row Otea did not write this way reads as unmarked.
export const storedMarks = (marks: PictureMarks | undefined): string | null =>
  marks === undefined ? null : JSON.stringify(marks);

export function readMarks(stored: unknown): PictureMarks | undefined {
  if (typeof stored !== 'string') return undefined;
  try {
    const read = JSON.parse(stored) as PictureMarks;
    return Array.isArray(read.marks) ? read : undefined;
  } catch {
    return undefined;
  }
}

export const sourceWords = (from: MarksSource): string =>
  'message' in from
    ? `message ${from.message}`
    : 'note' in from
      ? `note B-${from.note}`
      : `item ${from.item}`;

// The marks as an agent reads them, under the line of their file.
export function markLines(marks: PictureMarks, indent: string): string[] {
  const from = marks.from === undefined ? '' : `, in ${sourceWords(marks.from)}`;
  // Said only of numbers that are on the file the agent opens.
  const drawn = marks.over ? '' : ', numbers as drawn on it';
  return [
    `${indent}marked by the person${from} (${marks.w} × ${marks.h} px${drawn}):`,
    ...marks.marks.map(({ n, x, y, w, h, text }) => {
      const where = w === 0 ? `point at x ${x}, y ${y}` : `zone at x ${x}, y ${y}, ${w} × ${h}`;
      const lead = `${indent}  ${n}. ${where} px: `;
      // A note of several lines stays visibly inside its mark.
      return `${lead}${text.split('\n').join(`\n${indent}     `)}`;
    }),
  ];
}
