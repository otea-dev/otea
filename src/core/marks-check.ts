import { OteaError } from './errors.ts';
import { pictureFacts, pictureFormat } from './facts-media.ts';
import {
  MAX_MARK_CHARS,
  MAX_MARKS,
  MAX_MARKS_BYTES,
  type PictureMark,
  type PictureMarks,
} from './marks.ts';

// The check of what a request says is marked (core/marks.ts), apart from it: it reads the picture's
// bytes, which only the server does.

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
  // `bytes` in memory, or waiting on disk: read whole only for a picture that carries marks.
  files: readonly { filename: string; bytes: Buffer | { read(): Buffer }; marks?: unknown }[],
): (PictureMarks | undefined)[] {
  const given = files.map((file) => file.marks ?? null);
  if (given.every((each) => each === null)) return files.map(() => undefined);
  if (Buffer.byteLength(JSON.stringify(given)) > MAX_MARKS_BYTES) {
    refuse(`the marks and their notes take at most ${MAX_MARKS_BYTES / 1024} KB in one send`);
  }
  let made = 0;
  return files.map(({ filename, bytes: held }, at) => {
    const raw = given[at];
    if (raw === null) return undefined;
    const bytes = Buffer.isBuffer(held) ? held : held.read();
    const bad = () => refuse(`the marks on ${filename} are not in the shape Otea reads`);
    if (!record(raw) || !Array.isArray(raw.marks) || raw.marks.length === 0) return bad();
    // The size as it is drawn: a turned JPEG is marked as the person sees it.
    const size = pictureFacts(bytes);
    if (!size || pictureFormat(bytes) === 'gif') {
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
