// The pictures of a report, as they will leave: every one, the person's own too, is drawn again on
// a canvas, which drops EXIF and GPS. What the person covered is painted over in those pixels for
// good, and their marks are drawn on top; their notes go as text.

import { REPORT_LIMITS, type ReportPicture } from '../../../src/core/reports.ts';
import type { Spot } from '../components/annotate/spot.ts';
import { burned, type Mark } from '../components/mark/marks.ts';
import { t } from '../i18n/i18n.ts';

// `covers` and the marks' spots are in percent of the picture, as every zone of Otea.
export type PictureInput = {
  file: Blob;
  marks?: readonly Mark[] | undefined;
  covers?: readonly Spot[] | undefined;
};

const SIDES = [1600, 1280, 1024, 800, 640, 480];
const QUALITIES = [0.85, 0.7, 0.55, 0.4];

const fail = () => new Error(t('markup.cannotDraw', { name: '' }));

async function encode(canvas: HTMLCanvasElement, type: string, quality?: number): Promise<Blob> {
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, type, quality));
  if (!blob) throw fail();
  return blob;
}

// The picture with its long side at most `side`.
async function drawn(from: Blob, side: number) {
  const bitmap = await createImageBitmap(from, { imageOrientation: 'from-image' }).catch(() => {
    throw fail();
  });
  const by = Math.min(1, side / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * by));
  canvas.height = Math.max(1, Math.round(bitmap.height * by));
  const g = canvas.getContext('2d');
  if (!g) throw fail();
  g.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return { canvas, g };
}

async function painted(input: PictureInput, before: number): Promise<Blob> {
  const { canvas, g } = await drawn(input.file, SIDES[0] as number);
  g.fillStyle = '#000';
  for (const { x, y, w, h } of input.covers ?? []) {
    // Outwards to whole pixels: no sliver of what was covered stays.
    const left = Math.floor((x / 100) * canvas.width);
    const top = Math.floor((y / 100) * canvas.height);
    const right = Math.ceil(((x + w) / 100) * canvas.width);
    const bottom = Math.ceil(((y + h) / 100) * canvas.height);
    g.fillRect(left, top, right - left, bottom - top);
  }
  const covered = await encode(canvas, 'image/png');
  const marks = input.marks ?? [];
  if (marks.length === 0) return covered;
  return burned(
    new File([covered], 'picture.png', { type: 'image/png' }),
    'picture.png',
    { name: 'picture.png', marking: { w: canvas.width, h: canvas.height, marks }, before },
    true,
  );
}

async function within(picture: Blob, most: number): Promise<Blob> {
  for (const side of SIDES) {
    const { canvas, g } = await drawn(picture, side);
    let type = 'image/webp';
    for (const quality of QUALITIES) {
      let blob = await encode(canvas, type, quality);
      if (blob.type !== type) {
        // No WebP here: JPEG, with white under it, where transparency would come out black.
        type = 'image/jpeg';
        g.globalCompositeOperation = 'destination-over';
        g.fillStyle = '#fff';
        g.fillRect(0, 0, canvas.width, canvas.height);
        blob = await encode(canvas, type, quality);
      }
      if (blob.size <= most) return blob;
    }
  }
  throw fail();
}

const base64 = (blob: Blob) =>
  new Promise<string>((done, failed) => {
    const reader = new FileReader();
    reader.onload = () => done(String(reader.result).split(',')[1] ?? '');
    reader.onerror = () => failed(fail());
    reader.readAsDataURL(blob);
  });

// At most REPORT_LIMITS.pictures, each with at most REPORT_LIMITS.marks marks. The numbers run
// across the pictures, as they are drawn on them.
export async function preparePictures(inputs: readonly PictureInput[]): Promise<ReportPicture[]> {
  if (inputs.length > REPORT_LIMITS.pictures) throw fail();
  const made: ReportPicture[] = [];
  let before = 0;
  let left = REPORT_LIMITS.allPicturesBytes;
  for (const [at, input] of inputs.entries()) {
    const marks = input.marks ?? [];
    if (marks.length > REPORT_LIMITS.marks) throw fail();
    // A small picture leaves its room to those after it.
    const picture = await within(await painted(input, before), left / (inputs.length - at));
    left -= picture.size;
    const notes = marks.flatMap(({ text }, i) => {
      const note = text.trim().slice(0, REPORT_LIMITS.markText);
      return note ? [{ number: before + i + 1, text: note }] : [];
    });
    before += marks.length;
    made.push({ data: await base64(picture), ...(notes.length ? { marks: notes } : {}) });
  }
  return made;
}

// For the preview: what is shown is what leaves.
export function pictureUrl({ data }: ReportPicture): string {
  const type = data.startsWith('UklGR') ? 'webp' : data.startsWith('/9j/') ? 'jpeg' : 'png';
  return `data:image/${type};base64,${data}`;
}
