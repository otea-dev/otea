// Where the words and the icon of each box stand, read off the box itself: the canvas's own element
// and stylesheet, drawn out of sight at full size, so that an export breaks a long name where the
// screen does and leaves each shape the room it leaves there.

import type { ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { Box } from '../../../../../ui/src/diagram-live/Box.tsx';
import { FormText } from '../../../../../ui/src/diagram-live/forms/FormLayer.tsx';
import type { Text as FormSaid } from '../../../../../ui/src/diagram-live/forms/scene.ts';
import type { Picture } from '../app/view.ts';
import { language } from '../seams/words.ts';

export type Words = { text: string; x: number; y: number; width: number };
export type Font = {
  family: 'serif' | 'sans' | 'mono';
  size: number;
  weight: number;
  italic?: boolean;
  spacing?: number;
};
export type Inside = {
  glyph?: { x: number; y: number; size: number } | undefined;
  kind?: Words | undefined;
  status?: Words | undefined;
  title: Words[];
  titleSize: number;
};

export const FAMILY = {
  serif: "'Newsreader Variable', Georgia, serif",
  sans: "'Schibsted Grotesk Variable', Arial, sans-serif",
  mono: "'DM Mono', Consolas, monospace",
} as const;

export const fontOf = (f: Font): string =>
  `${f.italic ? 'italic ' : ''}${f.weight} ${f.size}px ${FAMILY[f.family]}`;

let surface: CanvasRenderingContext2D | undefined;
export function textContext(): CanvasRenderingContext2D {
  surface ??= document.createElement('canvas').getContext('2d') as CanvasRenderingContext2D;
  return surface;
}

export function widthOf(text: string, font: Font): number {
  const ctx = textContext();
  ctx.font = fontOf(font);
  ctx.letterSpacing = `${font.spacing ?? 0}px`;
  return ctx.measureText(text).width;
}

const ascentOf = (font: Font): number => {
  const ctx = textContext();
  ctx.font = fontOf(font);
  return ctx.measureText('Hg').fontBoundingBoxAscent;
};

export const fontsReady = (text = ''): Promise<unknown> =>
  Promise.all(
    [
      "460 16px 'Newsreader Variable'",
      "italic 400 13px 'Newsreader Variable'",
      "600 10px 'Schibsted Grotesk Variable'",
      "400 10px 'DM Mono'",
    ].map((f) => document.fonts.load(f, `Añ¿Ó…${text}${text.toLocaleUpperCase()}`)),
  );

// The lines of an element's words as the page broke them.
function linesOf(el: HTMLElement): { text: string; rect: DOMRect }[] {
  const node = el.firstChild;
  if (!(node instanceof Text)) return [];
  const range = document.createRange();
  const lines: { text: string; rect: DOMRect }[] = [];
  let start = 0;
  let top: number | undefined;
  const cut = (end: number) => {
    range.setStart(node, start);
    range.setEnd(node, end);
    const rect = range.getBoundingClientRect();
    lines.push({ text: node.data.slice(start, end).trim(), rect });
    start = end;
  };
  for (let i = 0; i < node.length; i++) {
    range.setStart(node, i);
    range.setEnd(node, i + 1);
    const rect = range.getClientRects()[0];
    if (!rect?.width) continue;
    if (top !== undefined && rect.top > top + rect.height / 2) cut(i);
    top = rect.top;
  }
  cut(node.length);
  return lines;
}

// A line too long for its room, ended with an ellipsis as the page ends it.
function shorten(text: string, room: number, font: Font): string {
  let kept = text;
  while (kept.length > 1 && widthOf(`${kept}…`, font) > room) kept = kept.slice(0, -1);
  return `${kept.trimEnd()}…`;
}

// The canvas's own elements, out of sight and at full size, while they are read.
function drawnAside<T>(picture: Picture, what: ReactNode, read: (host: HTMLElement) => T): T {
  const host = document.createElement('div');
  host.className = 'dl-root measuring';
  host.setAttribute('aria-hidden', 'true');
  document.body.append(host);
  const root = createRoot(host);
  flushSync(() =>
    root.render(
      <div className="dl-view" data-level="near" data-form={picture.drawn.form}>
        <div className="dl-world">{what}</div>
      </div>,
    ),
  );
  const out = read(host);
  root.unmount();
  host.remove();
  return out;
}

export type FormWords = {
  text: FormSaid;
  // `named`: the word that names a frame («Loop», «If»).
  lines: (Words & { font: Font; named?: boolean })[];
};

// The words of a sequence, a timeline and a comparison that are no box's and no arrow's.
export function measureForm(picture: Picture): FormWords[] {
  const texts = picture.scene?.texts ?? [];
  if (!texts.length) return [];
  return drawnAside(
    picture,
    texts.map((text) => <FormText key={text.key} text={text} />),
    (host) =>
      [...host.querySelectorAll<HTMLElement>('.dl-form-text')].map((el, i) => {
        const text = texts[i] as FormSaid;
        const base = el.getBoundingClientRect();
        const lines = [...el.querySelectorAll<HTMLElement>('p > b, p > span')].flatMap((part) => {
          const style = getComputedStyle(part);
          const font: Font = {
            family: 'serif',
            size: Number.parseFloat(style.fontSize),
            weight: Number.parseFloat(style.fontWeight),
            italic: style.fontStyle === 'italic',
          };
          const ascent = ascentOf(font);
          return linesOf(part).map((line) => ({
            text: line.text,
            x: text.rect.x + line.rect.x - base.x,
            y: text.rect.y + line.rect.y - base.y + ascent,
            width: line.rect.width,
            font,
            named: part.tagName === 'B',
          }));
        });
        return { text, lines };
      }),
  );
}

export function measureBoxes(picture: Picture): Map<string, Inside> {
  const boxes = picture.drawn.nodes.map((n) => (
    <Box
      key={n.id}
      node={n}
      at={{ x: 0, y: 0 }}
      zoneName=""
      shape={picture.dressed.get(n.id)?.shape}
      hue={picture.dressed.get(n.id)?.hue}
      icon={picture.dressed.get(n.id)?.icon}
      selected={false}
      near={false}
      ports={false}
      renaming={false}
      pins={undefined}
      onRenamed={() => {}}
    />
  ));
  return drawnAside(picture, boxes, (host) => readBoxes(picture, host));
}

function readBoxes(picture: Picture, host: HTMLElement): Map<string, Inside> {
  const out = new Map<string, Inside>();
  for (const el of host.querySelectorAll<HTMLElement>('.dl-box')) {
    const id = el.dataset.id as string;
    const base = el.getBoundingClientRect();
    const read: Inside = { title: [], titleSize: 16.5 };
    const glyph = el.querySelector(':scope > .dl-glyph')?.getBoundingClientRect();
    if (glyph?.width) read.glyph = { x: glyph.x - base.x, y: glyph.y - base.y, size: glyph.width };
    const kind = el.querySelector<HTMLElement>('.dl-kind');
    if (kind && getComputedStyle(kind).display !== 'none') {
      const font: Font = { family: 'sans', size: 9.5, weight: 600, spacing: 1.14 };
      const [line] = linesOf(kind);
      if (line)
        read.kind = {
          text: line.text.toLocaleUpperCase(language()),
          x: line.rect.x - base.x,
          y: line.rect.y - base.y + ascentOf(font),
          width: 0,
        };
      const status = kind.querySelector('i');
      if (status) {
        const rect = status.getBoundingClientRect();
        const mono: Font = { family: 'mono', size: 10, weight: 400 };
        read.status = {
          text: status.textContent ?? '',
          x: rect.x - base.x,
          y: rect.y - base.y + ascentOf(mono),
          width: rect.width,
        };
      }
    }
    const title = el.querySelector<HTMLElement>('.dl-title');
    if (title) {
      const style = getComputedStyle(title);
      const size = Number.parseFloat(style.fontSize);
      const font: Font = { family: 'serif', size, weight: 460 };
      const ascent = ascentOf(font);
      const room = title.getBoundingClientRect();
      const lines = linesOf(title);
      // A form writes a name whole: its box grows with it.
      const most = picture.drawn.form
        ? Number.POSITIVE_INFINITY
        : style.whiteSpace === 'nowrap'
          ? 1
          : 2;
      read.titleSize = size;
      read.title = lines.slice(0, most).map((line, i) => {
        const cut = i === most - 1 && (lines.length > most || line.rect.width > room.width + 0.5);
        const text = cut ? shorten(line.text, room.width, font) : line.text;
        const centred = style.textAlign === 'center';
        const width = cut ? Math.min(room.width, widthOf(text, font)) : line.rect.width;
        const left = cut && centred ? room.x + (room.width - width) / 2 : line.rect.x;
        return {
          text,
          x: (cut && !centred ? room.x : left) - base.x,
          y: line.rect.y - base.y + ascent,
          width,
        };
      });
    }
    out.set(id, read);
  }
  return out;
}
