// How large a box is drawn: today's size, taller by the lines of its details. A box says its
// `description` under its title, so the layout, the routes, the frames and the map all read the
// height from here.

import { DETAIL_FACE, fitLines, NAME_FACE, textWidth } from './measure.ts';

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
  most: number = DETAIL_MAX,
  // What a line has to stand in, in the box's own units.
  wide: number = DETAIL_WIDE,
): DetailLine[] {
  const parts = (description ?? '')
    .split(/\r?\n|\s+[•·]\s+/)
    .map((part) => part.replace(BULLET, '').trim())
    .filter(Boolean);
  const list = parts.length > 1;
  const lines = parts.flatMap((part) =>
    wrapText(part, chars)
      .flatMap((line) => fitLines(line, wide, DETAIL_FACE))
      .map((text, i) => ({ text, bullet: list && i === 0 })),
  );
  if (lines.length <= most) return lines;
  const kept = lines.slice(0, most);
  const last = kept[most - 1] as DetailLine;
  let text = last.text.slice(0, chars - 1);
  while (text && textWidth(`${text}…`, DETAIL_FACE) > wide) text = text.slice(0, -1);
  kept[most - 1] = { ...last, text: `${text}…` };
  return kept;
}

// The room of a line in a box (live.css, forms.css): details, on the desk's box and a narrow head;
// a name beside an icon, without one, and in a narrow head.
const DETAIL_WIDE = 184;
const SLIM_DETAIL_WIDE = 102;
const NAME_WIDE = { icon: 146, bare: 174, slim: 110 } as const;

// What a picture takes in its box, under the words; it is shown whole in that room.
export const PICTURE = 112;

// A participant's head on a phone: narrow, so three stand side by side.
export const SLIM = { w: 128, chars: 15 } as const;

export const boxWidth = (node: { slim?: boolean | undefined }): number =>
  node.slim ? SLIM.w : BOX.w;

export const linesOf = (node: {
  description?: string | undefined;
  slim?: boolean | undefined;
  full?: boolean | undefined;
  // Of a still picture nobody arranged: every word of the details, wrapped by their width alone.
  whole?: boolean | undefined;
}): DetailLine[] => {
  const all = node.full || node.whole;
  return detailLines(
    node.description,
    node.slim ? SLIM.chars : all ? Number.POSITIVE_INFINITY : DETAIL_CHARS,
    all ? Number.POSITIVE_INFINITY : DETAIL_MAX,
    node.slim ? SLIM_DETAIL_WIDE : DETAIL_WIDE,
  );
};

// The height of a line of a name, where it is written whole (forms.css).
const NAME = { line: 20, slimLine: 18 } as const;

const nameLines = (node: {
  label?: string | undefined;
  icon?: string | undefined;
  kind?: string | undefined;
  slim?: boolean | undefined;
}): number =>
  fitLines(
    node.label ?? '',
    node.slim ? NAME_WIDE.slim : node.icon || node.kind ? NAME_WIDE.icon : NAME_WIDE.bare,
    node.slim ? { ...NAME_FACE, size: 15, font: NAME_FACE.font.replace('16.5', '15') } : NAME_FACE,
  ).length;

export function boxHeight(node: {
  label?: string | undefined;
  description?: string | undefined;
  picture?: number | string | undefined;
  slim?: boolean | undefined;
  full?: boolean | undefined;
  whole?: boolean | undefined;
  tall?: number | undefined;
  icon?: string | undefined;
  kind?: string | undefined;
}): number {
  const lines = linesOf(node).length;
  const name = node.full && node.label ? nameLines(node) : 1;
  const line = node.slim ? NAME.slimLine : NAME.line;
  const head = DETAIL_HEAD + Math.max(0, name - 1) * line;
  const own =
    node.picture !== undefined
      ? head + lines * DETAIL_LINE + PICTURE + DETAIL_PAD
      : lines
        ? head + lines * DETAIL_LINE + DETAIL_PAD
        : Math.max(BOX.h, name * line + 24);
  return Math.max(own, node.tall ?? 0);
}

// The outline of a box with details: a sheet as tall as it is, whatever its shape would be at the
// small size (a pill or a drum cannot hold a list).
export function sheetPath(h: number, r: number): string {
  const w = BOX.w;
  return `M0 ${r}Q0 0 ${r} 0H${w - r}Q${w} 0 ${w} ${r}V${h - r}Q${w} ${h} ${w - r} ${h}H${r}Q0 ${h} 0 ${h - r}Z`;
}
