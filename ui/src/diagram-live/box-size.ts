// How large a box is drawn: today's size, taller by the lines of its details. A box says its
// `description` under its title, so the layout, the routes, the frames and the map all read the
// height from here.

export const BOX = { w: 216, h: 64 };
export const DETAIL_LINE = 17;
// The head of a box with details: its kind and name, closer than in a box that has only them.
export const DETAIL_HEAD = 48;
export const DETAIL_PAD = 10;
// Characters that fit on a line of details, and the most lines a box shows (the card has the rest).
export const DETAIL_CHARS = 29;
export const DETAIL_MAX = 6;

// A box that only hangs from one other (no words on its line, nothing after it, in no zone of its
// own) stands under it, indented, and its line is a short stem.
export const INDENT = 28;
export const STEM_GAP = 10;

export const stackedUnder = (
  child: { x: number; y: number },
  parent: { x: number; y: number; h: number },
): boolean => Math.abs(child.x - parent.x - INDENT) < 0.5 && child.y >= parent.y + parent.h;

export type DetailLine = { text: string; bullet: boolean };

const BULLET = /^\s*(?:[-*•·+–]|\d{1,2}[.)])\s+/;

export function wrapText(text: string, chars: number): string[] {
  const out: string[] = [];
  let line = '';
  for (let word of text.split(/\s+/).filter(Boolean)) {
    if (line && line.length + 1 + word.length > chars) {
      out.push(line);
      line = '';
    }
    while (word.length > chars) {
      out.push(word.slice(0, chars));
      word = word.slice(chars);
    }
    line = line ? `${line} ${word}` : word;
  }
  if (line) out.push(line);
  return out;
}

// The lines a box shows: its description's own lines (or « • » parts) as a list, long ones wrapped;
// past DETAIL_MAX the last one says there is more.
export function detailLines(
  description: string | undefined,
  chars: number = DETAIL_CHARS,
): DetailLine[] {
  const parts = (description ?? '')
    .split(/\r?\n|\s+[•·]\s+/)
    .map((part) => part.replace(BULLET, '').trim())
    .filter(Boolean);
  const list = parts.length > 1;
  const lines = parts.flatMap((part) =>
    wrapText(part, chars).map((text, i) => ({ text, bullet: list && i === 0 })),
  );
  if (lines.length <= DETAIL_MAX) return lines;
  const kept = lines.slice(0, DETAIL_MAX);
  const last = kept[DETAIL_MAX - 1] as DetailLine;
  kept[DETAIL_MAX - 1] = { ...last, text: `${last.text.slice(0, chars - 1)}…` };
  return kept;
}

// What a picture takes in its box, under the words; it is shown whole in that room.
export const PICTURE = 112;

// A participant's head on a phone: narrow, so three stand side by side.
export const SLIM = { w: 128, chars: 15 } as const;

export const boxWidth = (node: { slim?: boolean | undefined }): number =>
  node.slim ? SLIM.w : BOX.w;

export const linesOf = (node: {
  description?: string | undefined;
  slim?: boolean | undefined;
}): DetailLine[] => detailLines(node.description, node.slim ? SLIM.chars : DETAIL_CHARS);

export function boxHeight(node: {
  description?: string | undefined;
  picture?: number | string | undefined;
  slim?: boolean | undefined;
}): number {
  const lines = linesOf(node).length;
  if (node.picture !== undefined) return DETAIL_HEAD + lines * DETAIL_LINE + PICTURE + DETAIL_PAD;
  return lines ? DETAIL_HEAD + lines * DETAIL_LINE + DETAIL_PAD : BOX.h;
}

// The outline of a box with details: a sheet as tall as it is, whatever its shape would be at the
// small size (a pill or a drum cannot hold a list).
export function sheetPath(h: number, r: number): string {
  const w = BOX.w;
  return `M0 ${r}Q0 0 ${r} 0H${w - r}Q${w} 0 ${w} ${r}V${h - r}Q${w} ${h} ${w - r} ${h}H${r}Q0 ${h} 0 ${h - r}Z`;
}
