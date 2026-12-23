import { OteaError } from './errors.ts';
import { imageSize } from './image-crop.ts';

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

export type PictureMarks = { w: number; h: number; marks: PictureMark[]; from?: MarksSource };

// What the desk and the phone send for one picture; Otea numbers the marks, in the order of the
// files, which is the order the numbers are drawn in.
export type MarksInput = { w: number; h: number; marks: Omit<PictureMark, 'n'>[] };

function refuse(why: string): never {
  throw new OteaError('invalid_fields', `Not sent: ${why}`);
}

const whole = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0;

const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

// The marks of each file of one send, checked against the file itself, or a refusal in a plain
// sentence. `marks` is what the request said for that file (nothing for a file with none).
export function checkMarks(
  files: readonly { filename: string; bytes: Buffer; marks?: unknown }[],
): (PictureMarks | undefined)[] {
  const given = files.map((file) => file.marks ?? null);
  if (given.every((each) => each === null)) return files.map(() => undefined);
  if (Buffer.byteLength(JSON.stringify(given)) > MAX_MARKS_BYTES) {
    refuse(`the marks and their notes take at most ${MAX_MARKS_BYTES / 1024} KB in one send`);
  }
  let made = 0;
  return files.map(({ filename, bytes }, at) => {
    const raw = given[at];
    if (raw === null) return undefined;
    const bad = () => refuse(`the marks on ${filename} are not in the shape Otea reads`);
    if (!record(raw) || !Array.isArray(raw.marks) || raw.marks.length === 0) return bad();
    const size = imageSize(bytes);
    if (!size || size.format === 'gif') {
      return refuse(`${filename} is not a picture that takes marks (PNG, JPEG or WebP)`);
    }
    if (raw.w !== size.width || raw.h !== size.height) {
      return refuse(
        `the marks on ${filename} are for a picture of ${String(raw.w)} × ${String(raw.h)} px, and it is ${size.width} × ${size.height} px`,
      );
    }
    const marks = raw.marks.map((mark: unknown): PictureMark => {
      if (!record(mark)) return bad();
      const { x, y, w, h, text } = mark;
      if (!whole(x) || !whole(y) || !whole(w) || !whole(h) || (w === 0) !== (h === 0)) return bad();
      made += 1;
      if (made > MAX_MARKS) refuse(`one send takes at most ${MAX_MARKS} marks`);
      if (x + w > size.width || y + h > size.height) {
        refuse(`mark ${made} is outside ${filename} (${size.width} × ${size.height} px)`);
      }
      if (typeof text !== 'string' || text.trim() === '') refuse(`mark ${made} has no note`);
      if (text.length > MAX_MARK_CHARS) {
        refuse(`the note of mark ${made} takes at most ${MAX_MARK_CHARS} characters`);
      }
      return { n: made, x, y, w, h, text };
    });
    return { w: size.width, h: size.height, marks };
  });
}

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
  return [
    `${indent}marked by the person${from} (${marks.w} × ${marks.h} px, numbers as drawn on it):`,
    ...marks.marks.map(({ n, x, y, w, h, text }) => {
      const where = w === 0 ? `point at x ${x}, y ${y}` : `zone at x ${x}, y ${y}, ${w} × ${h}`;
      const lead = `${indent}  ${n}. ${where} px: `;
      // A note of several lines stays visibly inside its mark.
      return `${lead}${text.split('\n').join(`\n${indent}     `)}`;
    }),
  ];
}
