// The marks a person puts on a picture they attach (V6): numbered points and zones, a note on each.
// What is sent is the picture with its marks drawn on it, which any agent can look at, and with it
// the notes and where each one is, in the pixels of the picture that goes (src/core/marks.ts keeps
// them with the file; the person's words go as they typed them). The numbers run across the
// pictures of one send, so «3» is one place whatever the files are called.

import type { MarksInput, PictureMarks } from '../../../../src/core/marks.ts';
import { t } from '../../i18n/i18n.ts';
import { type FileDraft, MAX_FILE_BYTES } from '../../intake-files.ts';
import type { Spot } from '../annotate/spot.ts';

// `spot` in percent of the picture, as every zone of Otea is kept (annotate/spot.ts).
export type Mark = { id: number; spot: Spot; text: string };
// With the size of the picture they were put on, in its own pixels.
export type Marking = { w: number; h: number; marks: readonly Mark[] };

// A still raster picture. A GIF would lose its motion drawn over, an SVG is not shown at all.
export const canMark = (name: string): boolean => /\.(png|jpe?g|webp)$/i.test(name);

export const marksOf = (draft: FileDraft): readonly Mark[] => draft.marking?.marks ?? [];

// The number before the first mark of this file.
export function numberBefore(drafts: readonly FileDraft[], key: string): number {
  let before = 0;
  for (const draft of drafts) {
    if (draft.key === key) break;
    before += marksOf(draft).length;
  }
  return before;
}

// A browser draws no canvas past these: a very long capture is sent smaller, and the places are
// given in the pixels of what is sent.
const MAX_SIDE = 16_000;
const MAX_AREA = 16_000_000;

export function sentSize(w: number, h: number): { w: number; h: number } {
  const f = Math.min(1, MAX_SIDE / Math.max(w, h), Math.sqrt(MAX_AREA / (w * h)));
  return { w: Math.max(1, Math.round(w * f)), h: Math.max(1, Math.round(h * f)) };
}

export type Named = { name: string; marking: Marking; before: number };

// The notes and their places in the pixels of the picture that goes, as the server takes them: a
// zone stays inside the picture and is at least a pixel each way, a point has no size.
export function sentMarks(marking: Marking, size = sentSize(marking.w, marking.h)): MarksInput {
  const px = (percent: number, of: number) =>
    Math.min(of, Math.max(0, Math.round((percent / 100) * of)));
  return {
    ...size,
    marks: marking.marks.map(({ spot, text }) => {
      if (spot.w <= 0) return { x: px(spot.x, size.w), y: px(spot.y, size.h), w: 0, h: 0, text };
      const x = Math.min(size.w - 1, px(spot.x, size.w));
      const y = Math.min(size.h - 1, px(spot.y, size.h));
      const w = Math.min(size.w - x, Math.max(1, px(spot.w, size.w)));
      const h = Math.min(size.h - y, Math.max(1, px(spot.h, size.h)));
      return { x, y, w, h, text };
    }),
  };
}

// The colour of what is the person's (tokens.css --you, its light value: the picture is looked at by
// an agent and does not follow the page's theme), with white around it to stand on anything.
const YOU = 'oklch(0.5 0.2 266)';
const HALO = '#fff';

// How big the number of a mark is drawn on a picture this wide, and its line. Big enough to be read
// in a wide capture shown small, never so big that it hides a phone's.
function badge(width: number): { r: number; line: number } {
  const r = Math.min(32, Math.max(13, Math.round(width / 45)));
  return { r, line: Math.max(2, Math.round(r / 5)) };
}

// Where that number is drawn, in the picture's pixels: a zone's on its corner, a point's on it,
// always inside the picture.
export function numberAt(
  size: { w: number; h: number },
  at: { x: number; y: number },
): { x: number; y: number } {
  const { r, line } = badge(size.w);
  const within = (n: number, max: number) => Math.min(max - r - line, Math.max(r + line, n));
  return { x: within(at.x, size.w), y: within(at.y, size.h) };
}

// The marks kept with a stored picture, back as the editor holds them.
export function markingOf({ w, h, marks }: PictureMarks): Marking {
  return {
    w,
    h,
    marks: marks.map(({ n, x, y, w: wide, h: tall, text }) => ({
      // Apart from the ids the editor gives the marks made in it.
      id: -10 - n,
      spot: { x: (x / w) * 100, y: (y / h) * 100, w: (wide / w) * 100, h: (tall / h) * 100 },
      text,
    })),
  };
}

// The picture with its marks drawn on it, smaller when it is too large to send so, unless `whole`.
export async function burned(
  file: File,
  name: string,
  marked: Named,
  whole = false,
): Promise<File> {
  // Turned as the browser shows it, which is how the marks were put on it. A file it cannot open
  // is said in Otea's words.
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' }).catch(() => {
    throw new Error(t('markup.cannotDraw', { name }));
  });
  const size = whole
    ? { w: bitmap.width, h: bitmap.height }
    : sentSize(bitmap.width, bitmap.height);
  const canvas = document.createElement('canvas');
  canvas.width = size.w;
  canvas.height = size.h;
  const g = canvas.getContext('2d');
  if (!g) throw new Error(t('markup.cannotDraw', { name }));
  g.drawImage(bitmap, 0, 0, size.w, size.h);
  bitmap.close();
  const { r, line } = badge(size.w);
  const stroke = (draw: () => void) => {
    g.strokeStyle = HALO;
    g.lineWidth = line * 2.4;
    draw();
    g.strokeStyle = YOU;
    g.lineWidth = line;
    draw();
  };
  g.lineJoin = 'round';
  const spots = marked.marking.marks.map(({ spot }) => ({
    x: (spot.x / 100) * size.w,
    y: (spot.y / 100) * size.h,
    w: (spot.w / 100) * size.w,
    h: (spot.h / 100) * size.h,
  }));
  for (const s of spots) if (s.w > 0) stroke(() => g.strokeRect(s.x, s.y, s.w, s.h));
  // The numbers over every outline.
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = `600 ${Math.round(r * 1.15)}px system-ui, sans-serif`;
  spots.forEach((s, i) => {
    const { x, y } = numberAt(size, s);
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.fillStyle = YOU;
    g.fill();
    g.strokeStyle = HALO;
    g.lineWidth = line;
    g.stroke();
    g.fillStyle = HALO;
    g.fillText(String(marked.before + i + 1), x, y + r * 0.06);
  });
  const encode = async (type: string): Promise<Blob> => {
    const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, type, 0.92));
    if (!blob) throw new Error(t('markup.cannotDraw', { name }));
    return blob;
  };
  let type = /\.jpe?g$/i.test(name) ? 'image/jpeg' : 'image/png';
  let blob = await encode(type);
  let made = name;
  // A photo drawn again as a PNG can weigh several times what it did, past what an upload takes:
  // it goes as a JPEG then, the same pixels.
  if (!whole && type === 'image/png' && blob.size > MAX_FILE_BYTES) {
    type = 'image/jpeg';
    // A JPEG keeps no transparency: white under it, where it would come out black.
    g.globalCompositeOperation = 'destination-over';
    g.fillStyle = '#fff';
    g.fillRect(0, 0, size.w, size.h);
    blob = await encode(type);
    made = name.replace(/\.png$/i, '.jpg');
  }
  return new File([blob], made, { type, lastModified: file.lastModified });
}

// The name a marked picture goes with: its own, as a PNG or a JPEG, and never the same as another
// file of the send (two pasted pictures are both «image.png»).
export function sentName(name: string, taken: ReadonlySet<string>): string {
  const dot = name.lastIndexOf('.');
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const ext = /\.jpe?g$/i.test(name) ? name.slice(dot) : '.png';
  let made = `${stem}${ext}`;
  for (let n = 2; taken.has(made); n++) made = `${stem}-${n}${ext}`;
  return made;
}

// The files of one send, and the marks of each, in the same order (null for a file with none).
export type Sent = { files: File[]; marks: (MarksInput | null)[] };

// What goes for these drafts: each marked picture drawn over and its notes, the others as they are.
export async function withMarks(drafts: readonly FileDraft[]): Promise<Sent> {
  const taken = new Set(
    drafts.filter((draft) => marksOf(draft).length === 0).map(({ file }) => file.name),
  );
  const files: File[] = [];
  const marks: (MarksInput | null)[] = [];
  for (const draft of drafts) {
    if (!draft.marking || draft.marking.marks.length === 0) {
      files.push(draft.file);
      marks.push(null);
      continue;
    }
    const name = sentName(draft.file.name, taken);
    const marked = { name, marking: draft.marking, before: numberBefore(drafts, draft.key) };
    const drawn = await burned(draft.file, name, marked);
    // One that came back a JPEG takes a name of its own again.
    const own = drawn.name === name ? name : sentName(drawn.name, taken);
    taken.add(own);
    files.push(
      own === drawn.name
        ? drawn
        : new File([drawn], own, { type: drawn.type, lastModified: drawn.lastModified }),
    );
    marks.push(sentMarks(draft.marking));
  }
  return { files, marks };
}

// What makes a send another one: its files and what is marked on them.
export const sendSignature = (drafts: readonly FileDraft[]): unknown[] =>
  drafts.map(({ file, marking }) => [
    file.name,
    file.size,
    file.lastModified,
    marking?.marks.map(({ spot, text }) => [spot.x, spot.y, spot.w, spot.h, text]) ?? null,
  ]);
