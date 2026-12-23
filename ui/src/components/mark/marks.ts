// The marks a person puts on a picture they attach (V6): numbered points and zones, a note on each.
// What is sent is the picture with its marks drawn on it, which any agent can look at, and the notes
// in words with where each one is, in the pixels of the picture that goes. The numbers run across
// the pictures of one send, so «3» is one place whatever the files are called.
// (Prototype: the marking is all in the browser; the server takes a picture and words as before.)

import { t } from '../../i18n/i18n.ts';
import type { FileDraft } from '../../intake-files.ts';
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

// A browser draws no canvas past these: a very long capture is sent smaller, and the words give the
// places in the pixels of what is sent.
const MAX_SIDE = 16_000;
const MAX_AREA = 16_000_000;

export function sentSize(w: number, h: number): { w: number; h: number } {
  const f = Math.min(1, MAX_SIDE / Math.max(w, h), Math.sqrt(MAX_AREA / (w * h)));
  return { w: Math.max(1, Math.round(w * f)), h: Math.max(1, Math.round(h * f)) };
}

export type Named = { name: string; marking: Marking; before: number };

// The notes in words: one block for each marked picture.
export function marksWords(pictures: readonly Named[]): string {
  return pictures
    .map(({ name, marking, before }) => {
      const size = sentSize(marking.w, marking.h);
      const lines = marking.marks.map((mark, i) => {
        const px = (percent: number, of: number) => Math.round((percent / 100) * of);
        const at = {
          n: before + i + 1,
          x: px(mark.spot.x, size.w),
          y: px(mark.spot.y, size.h),
          text: mark.text.split('\n').join('\n   '),
        };
        return mark.spot.w > 0
          ? t('markup.words.zone', {
              ...at,
              w: px(mark.spot.w, size.w),
              h: px(mark.spot.h, size.h),
            })
          : t('markup.words.point', at);
      });
      return [t('markup.words.head', { name, w: size.w, h: size.h }), ...lines].join('\n');
    })
    .join('\n\n');
}

// The colour of what is the person's (tokens.css --you, its light value: the picture is looked at by
// an agent and does not follow the page's theme), with white around it to stand on anything.
const YOU = 'oklch(0.5 0.2 266)';
const HALO = '#fff';

// The picture with its marks drawn on it.
export async function burned(file: File, name: string, marked: Named): Promise<File> {
  const bitmap = await createImageBitmap(file);
  const size = sentSize(bitmap.width, bitmap.height);
  const canvas = document.createElement('canvas');
  canvas.width = size.w;
  canvas.height = size.h;
  const g = canvas.getContext('2d');
  if (!g) throw new Error(t('markup.cannotDraw', { name }));
  g.drawImage(bitmap, 0, 0, size.w, size.h);
  bitmap.close();
  // Big enough to be read in a wide capture shown small, never so big that it hides a phone's.
  const r = Math.min(32, Math.max(13, Math.round(size.w / 45)));
  const line = Math.max(2, Math.round(r / 5));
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
  // The numbers over every outline, inside the picture: a zone's on its corner, a point's on it.
  const within = (n: number, max: number) => Math.min(max - r - line, Math.max(r + line, n));
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = `600 ${Math.round(r * 1.15)}px system-ui, sans-serif`;
  spots.forEach((s, i) => {
    const x = within(s.x, size.w);
    const y = within(s.y, size.h);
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
  const type = /\.jpe?g$/i.test(name) ? 'image/jpeg' : 'image/png';
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, type, 0.92));
  if (!blob) throw new Error(t('markup.cannotDraw', { name }));
  return new File([blob], name, { type, lastModified: file.lastModified });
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

export type Sent = { files: File[]; words: string };

// What goes for these drafts: each marked picture drawn over, the others as they are, and the notes
// in words. With no marks it is the files themselves and no words.
export async function withMarks(drafts: readonly FileDraft[]): Promise<Sent> {
  const taken = new Set(
    drafts.filter((draft) => marksOf(draft).length === 0).map(({ file }) => file.name),
  );
  const files: File[] = [];
  const named: Named[] = [];
  for (const draft of drafts) {
    if (!draft.marking || draft.marking.marks.length === 0) {
      files.push(draft.file);
      continue;
    }
    const name = sentName(draft.file.name, taken);
    taken.add(name);
    const marked = { name, marking: draft.marking, before: numberBefore(drafts, draft.key) };
    named.push(marked);
    files.push(await burned(draft.file, name, marked));
  }
  return { files, words: marksWords(named) };
}

// The person's words, then what they noted on the pictures.
export const wordsWith = (text: string, marks: string): string =>
  [text, marks].filter((part) => part !== '').join('\n\n');

// What makes a send another one: its files and what is marked on them.
export const sendSignature = (drafts: readonly FileDraft[]): unknown[] =>
  drafts.map(({ file, marking }) => [
    file.name,
    file.size,
    file.lastModified,
    marking?.marks.map(({ spot, text }) => [spot.x, spot.y, spot.w, spot.h, text]) ?? null,
  ]);
