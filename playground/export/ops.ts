// What a picture is made of, drawn by two hands: onto a canvas (PNG, GIF, video) and as SVG.

import { FAMILY, type Font, fontOf } from './measure.tsx';

export type Stroke = {
  fill?: string | undefined;
  stroke?: string | undefined;
  width?: number;
  dash?: number[] | undefined;
  opacity?: number;
};

export type Op =
  | ({ k: 'path'; d: string } & Stroke)
  | {
      k: 'text';
      x: number;
      y: number;
      text: string;
      font: Font;
      fill: string;
      anchor?: 'middle';
      // The ground painted around the letters.
      halo?: { color: string; width: number };
      // As wide as the page drew it.
      wide?: number;
      opacity?: number;
      strike?: boolean;
    }
  | {
      k: 'group';
      x?: number;
      y?: number;
      scale?: number;
      opacity?: number;
      // Said on the page's element, so a check can find it.
      name?: string;
      ops: Op[];
    }
  | { k: 'ground'; x: number; y: number; w: number; h: number; fill: string; dot: string };

export const DOT_GAP = 22;
const DOT_R = 1.05;

export const rounded = (x: number, y: number, w: number, h: number, r: number): string =>
  `M${x + r} ${y}H${x + w - r}Q${x + w} ${y} ${x + w} ${y + r}V${y + h - r}Q${x + w} ${y + h} ${x + w - r} ${y + h}H${x + r}Q${x} ${y + h} ${x} ${y + h - r}V${y + r}Q${x} ${y} ${x + r} ${y}Z`;

export const circle = (cx: number, cy: number, r: number): string =>
  `M${cx - r} ${cy}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0Z`;

const patterns = new Map<string, HTMLCanvasElement>();

// One dot of the ground, at the pixel size it is shown, so it stays a dot at every scale.
function dotTile(dot: string, scale: number): HTMLCanvasElement {
  const key = `${dot} ${scale}`;
  const known = patterns.get(key);
  if (known) return known;
  const tile = document.createElement('canvas');
  const size = Math.max(1, Math.round(DOT_GAP * scale));
  tile.width = tile.height = size;
  const ctx = tile.getContext('2d') as CanvasRenderingContext2D;
  ctx.fillStyle = dot;
  ctx.beginPath();
  ctx.arc(size / 2, size / 2, DOT_R * scale, 0, Math.PI * 2);
  ctx.fill();
  patterns.set(key, tile);
  return tile;
}

export function paintOps(ctx: CanvasRenderingContext2D, ops: readonly Op[], alpha = 1): void {
  for (const op of ops) {
    if (op.k === 'group') {
      const inner = alpha * (op.opacity ?? 1);
      if (inner <= 0) continue;
      ctx.save();
      ctx.translate(op.x ?? 0, op.y ?? 0);
      if (op.scale !== undefined) ctx.scale(op.scale, op.scale);
      paintOps(ctx, op.ops, inner);
      ctx.restore();
      continue;
    }
    if (op.k === 'ground') {
      ctx.globalAlpha = 1;
      ctx.fillStyle = op.fill;
      ctx.fillRect(op.x, op.y, op.w, op.h);
      const scale = ctx.getTransform().a;
      const tile = dotTile(op.dot, scale);
      const pattern = ctx.createPattern(tile, 'repeat') as CanvasPattern;
      pattern.setTransform(
        new DOMMatrix([DOT_GAP / tile.width, 0, 0, DOT_GAP / tile.height, 0, 0]),
      );
      ctx.fillStyle = pattern;
      ctx.fillRect(op.x, op.y, op.w, op.h);
      continue;
    }
    const seen = alpha * (op.opacity ?? 1);
    if (seen <= 0) continue;
    ctx.globalAlpha = seen;
    if (op.k === 'path') {
      const path = new Path2D(op.d);
      if (op.fill) {
        ctx.fillStyle = op.fill;
        ctx.fill(path);
      }
      if (op.stroke) {
        ctx.strokeStyle = op.stroke;
        ctx.lineWidth = op.width ?? 1;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.setLineDash(op.dash ?? []);
        ctx.stroke(path);
        ctx.setLineDash([]);
      }
      continue;
    }
    ctx.font = fontOf(op.font);
    ctx.letterSpacing = `${op.font.spacing ?? 0}px`;
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';
    const natural = ctx.measureText(op.text).width;
    const wide = op.wide || natural;
    const left = op.anchor === 'middle' ? op.x - wide / 2 : op.x;
    ctx.save();
    ctx.translate(left, op.y);
    if (natural) ctx.scale(wide / natural, 1);
    if (op.halo) {
      ctx.strokeStyle = op.halo.color;
      ctx.lineWidth = op.halo.width;
      ctx.lineJoin = 'round';
      ctx.strokeText(op.text, 0, 0);
    }
    ctx.fillStyle = op.fill;
    ctx.fillText(op.text, 0, 0);
    if (op.strike) ctx.fillRect(0, -op.font.size * 0.3, natural, 1);
    ctx.restore();
    ctx.letterSpacing = '0px';
  }
  ctx.globalAlpha = 1;
}

const XML: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&apos;',
};
export const xml = (s: string): string => s.replace(/[&<>"']/g, (c) => XML[c] as string);

const n = (v: number) => Math.round(v * 100) / 100;
const attr = (name: string, value: string | number | undefined) =>
  value === undefined ? '' : ` ${name}="${typeof value === 'number' ? n(value) : xml(value)}"`;

export function svgOps(ops: readonly Op[]): string {
  return ops
    .map((op) => {
      if (op.k === 'group') {
        const move = `${op.x || op.y ? `translate(${n(op.x ?? 0)} ${n(op.y ?? 0)})` : ''}${op.scale !== undefined ? ` scale(${op.scale})` : ''}`;
        return `<g${move ? attr('transform', move.trim()) : ''}${attr('opacity', op.opacity)}>${svgOps(op.ops)}</g>`;
      }
      if (op.k === 'ground') {
        const box = `x="${n(op.x)}" y="${n(op.y)}" width="${n(op.w)}" height="${n(op.h)}"`;
        return (
          `<defs><pattern id="dots" width="${DOT_GAP}" height="${DOT_GAP}" patternUnits="userSpaceOnUse">` +
          `<circle cx="${DOT_GAP / 2}" cy="${DOT_GAP / 2}" r="${DOT_R}"${attr('fill', op.dot)}/></pattern></defs>` +
          `<rect ${box}${attr('fill', op.fill)}/><rect ${box} fill="url(#dots)"/>`
        );
      }
      if (op.k === 'path')
        return `<path${attr('d', op.d)}${attr('fill', op.fill ?? 'none')}${
          op.stroke
            ? `${attr('stroke', op.stroke)}${attr('stroke-width', op.width ?? 1)}${attr('stroke-dasharray', op.dash?.map(n).join(' '))} stroke-linecap="round" stroke-linejoin="round"`
            : ''
        }${attr('opacity', op.opacity)}/>`;
      const f = op.font;
      const style = `font-family:${FAMILY[f.family]};font-size:${f.size}px;font-weight:${f.weight}${f.italic ? ';font-style:italic' : ''}${f.spacing ? `;letter-spacing:${f.spacing}px` : ''}`;
      return `<text${attr('x', op.x)}${attr('y', op.y)}${attr('fill', op.fill)}${attr('style', style)}${attr('text-anchor', op.anchor)}${
        op.wide ? `${attr('textLength', op.wide)} lengthAdjust="spacingAndGlyphs"` : ''
      }${
        op.halo
          ? `${attr('stroke', op.halo.color)}${attr('stroke-width', op.halo.width)} stroke-linejoin="round" paint-order="stroke"`
          : ''
      }${op.strike ? ' text-decoration="line-through"' : ''}${attr('opacity', op.opacity)}>${xml(op.text)}</text>`;
    })
    .join('');
}
