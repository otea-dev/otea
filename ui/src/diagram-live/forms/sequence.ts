// A sequence: the participants across the top in the file's order with their lifelines, the
// messages one under another in the file's order, the frames as areas round them and the notes
// over the participants they name. Every row takes the room its words need, so nothing is drawn
// over anything else.

import type { Frame, SeqNote } from '../../../../src/core/diagram.ts';
import { boxHeight, boxWidth } from '../box-size.ts';
import { BOX, type Positions, type Rect, setSpot } from '../layout.ts';
import type { DrawnEdge, Point } from '../model.ts';
import type { Route } from '../route.ts';
import {
  boundsOf,
  LEAST,
  type Line,
  linesIn,
  type Ordered,
  runsOf,
  type Scene,
  signOf,
  WORD,
} from './scene.ts';

export const SEQ = {
  pitch: 240,
  // Narrow heads (box-size.ts), so three participants are a phone's width.
  narrowPitch: 140,
  selfOut: 44,
  selfDown: 26,
} as const;

// What a frame takes round the lifelines it holds, and more for each frame inside it.
const FRAME_PAD = 96;
const NARROW_FRAME_PAD = 60;
const NEST = 10;

const arrowHead = (at: Point, way: 1 | -1, kind: DrawnEdge['arrow']): string => {
  const { x, y } = at;
  if (kind === 'none') return '';
  if (kind === 'cross')
    return `M${x - way * 11} ${y - 6}L${x - way * 1} ${y + 6}M${x - way * 11} ${y + 6}L${x - way * 1} ${y - 6}`;
  if (kind === 'open') return `M${x - way * 10} ${y - 6}L${x} ${y}L${x - way * 10} ${y + 6}`;
  return `M${x - way * 10} ${y - 5}L${x} ${y}L${x - way * 10} ${y + 5}Z`;
};

type Span = { frame: Frame; from: number; to: number; inner: Span[]; depth: number };

function spansOf(frames: readonly Frame[], index: ReadonlyMap<string, number>): Span[] {
  const spans = frames
    .flatMap((frame) => {
      const from = index.get(frame.from);
      const to = index.get(frame.to);
      return from === undefined || to === undefined || to < from
        ? []
        : [{ frame, from, to, inner: [] as Span[], depth: 0 }];
    })
    .sort((a, b) => a.from - b.from || b.to - a.to);
  const open: Span[] = [];
  for (const span of spans) {
    while (open.length && (open.at(-1) as Span).to < span.from) open.pop();
    const around = open.at(-1);
    if (around) around.inner.push(span);
    span.depth = open.length;
    open.push(span);
  }
  return spans;
}

export function sequenceScene(
  view: Ordered & { frames?: readonly Frame[]; notes?: readonly SeqNote[] },
  narrow: boolean,
): Scene {
  const { nodes, edges } = view;
  const pitch = narrow ? SEQ.narrowPitch : SEQ.pitch;
  const { line, char } = WORD;
  const pad = narrow ? NARROW_FRAME_PAD : FRAME_PAD;
  const head_ = nodes[0] ? boxWidth(nodes[0]) : BOX.w;
  const around = narrow ? 5 : 10;
  // With more than three on a phone the drawing is moved across, and a long message's words stay
  // near where it leaves.
  const across = narrow && nodes.length > 3;
  const column = new Map(nodes.map((n, i) => [n.id, i]));
  const centre = (id: string) => (column.get(id) ?? 0) * pitch + head_ / 2;
  const hanging: Rect[] = [];

  // ---- the heads: their feet in line, so the lifelines start together ----
  const positions: Positions = {};
  let tallest: number = BOX.h;
  for (const n of nodes) tallest = Math.max(tallest, boxHeight(n));
  for (const n of nodes)
    setSpot(positions, n.id, { x: (column.get(n.id) as number) * pitch, y: -boxHeight(n) });

  const grounds: Scene['grounds'] = [];
  const texts: Scene['texts'] = [];
  let grouped = false;
  for (const [i, run] of runsOf(nodes).entries()) {
    if (!run.zone) continue;
    grouped = true;
    const first = column.get(run.ids[0] as string) as number;
    const x = first * pitch - around;
    const w = (run.ids.length - 1) * pitch + head_ + around * 2;
    grounds.push({
      key: `${run.zone}:${i}`,
      zone: run.zone,
      rect: { x, y: -tallest - 34, w, h: tallest + 42 },
      named: true,
    });
  }
  const headTop = -tallest - (grouped ? 34 : 0) - 8;

  // ---- the messages, frames and notes, from the top down ----
  const index = new Map(edges.map((e, i) => [e.id, i]));
  const spans = spansOf(view.frames ?? [], index);

  // How wide each frame is: its own messages' lifelines and notes, and its frames inside.
  const wide = new Map<Span, { lo: number; hi: number }>();
  const widthOf = (span: Span): { lo: number; hi: number } => {
    let lo = Number.POSITIVE_INFINITY;
    let hi = Number.NEGATIVE_INFINITY;
    for (let i = span.from; i <= span.to; i++) {
      const e = edges[i] as DrawnEdge;
      const a = centre(e.from);
      const b = centre(e.to);
      lo = Math.min(lo, a, b);
      hi = Math.max(hi, a, b, e.from === e.to ? a + pitch - pad - 8 : b);
    }
    lo -= pad;
    hi += pad;
    for (const inner of span.inner) {
      const r = widthOf(inner);
      lo = Math.min(lo, r.lo - NEST);
      hi = Math.max(hi, r.hi + NEST);
    }
    wide.set(span, { lo, hi });
    return { lo, hi };
  };
  for (const span of spans) if (span.depth === 0) widthOf(span);

  const routes = new Map<string, Route>();
  const lines: Line[] = [];
  const areas: Scene['areas'] = [];
  let y = 18;
  const notes = [...(view.notes ?? [])].map((note, n) => ({
    note,
    n,
    after: note.after === undefined ? -1 : (index.get(note.after) ?? edges.length - 1),
  }));
  const open: { span: Span; top: number; branch: number }[] = [];

  const writeNote = ({ note, n }: (typeof notes)[number]) => {
    const columns = note.over.flatMap((id) => column.get(id) ?? []);
    if (!columns.length) return;
    const lo = Math.min(...columns) * pitch + head_ / 2;
    const hi = Math.max(...columns) * pitch + head_ / 2;
    // Over one participant, about its head's room; over several, past the outer lifelines.
    const half = lo === hi ? (narrow ? 68 : 106) : narrow ? 64 : 90;
    const x = lo - half;
    const w = hi - lo + half * 2;
    const rows = linesIn(note.text, w - 24, char);
    const h = rows.length * line + 14;
    texts.push({ key: `note:${n}`, kind: 'note', rect: { x, y, w, h }, text: note.text });
    y += h + 12;
  };

  // The notes that follow a message are written where the drawing is in the frame, and the part
  // of it, they were written in; one that says no frame goes outside those that end there.
  const here = () => {
    const top = open.at(-1);
    return { frame: top?.span.frame.id, branch: top?.branch ?? 0 };
  };
  const take = (waiting: typeof notes) => {
    const now = here();
    for (let i = 0; i < waiting.length; ) {
      const at = waiting[i] as (typeof notes)[number];
      const fits =
        at.note.frame === now.frame &&
        (now.frame === undefined || (at.note.branch ?? 0) === now.branch);
      if (fits) {
        writeNote(at);
        waiting.splice(i, 1);
      } else i++;
    }
  };
  // Whether the drawing will stand, before the next message, in the place a note was written in.
  const later = (at: (typeof notes)[number], next: number): boolean => {
    const { frame, branch = 0 } = at.note;
    const closed = open.filter((o) => o.span.to < next).length;
    const staying = open.slice(0, open.length - closed);
    const starts = spans.filter((s) => s.from === next);
    if (frame === undefined) return staying.length === 0;
    if (starts.some((s) => s.frame.id === frame)) return true;
    const found = [...staying, ...open.slice(staying.length)].find(
      (o) => o.span.frame.id === frame,
    );
    if (!found) return false;
    return found.branch <= branch;
  };

  const header = (span: Span) => {
    const { lo, hi } = wide.get(span) as { lo: number; hi: number };
    const label = span.frame.label ?? '';
    const rows = label ? linesIn(label, Math.max(120, hi - lo - 170), char).length : 1;
    const h = rows * line + 10;
    texts.push({
      key: `frame:${span.frame.id}`,
      kind: 'frame',
      frame: span.frame.kind,
      rect: { x: lo, y, w: hi - lo, h },
      text: label,
    });
    open.push({ span, top: y, branch: 0 });
    y += h + 8;
  };
  const close = () => {
    const at = open.pop() as (typeof open)[number];
    const { lo, hi } = wide.get(at.span) as { lo: number; hi: number };
    y += 4;
    areas.push({
      key: at.span.frame.id,
      rect: { x: lo, y: at.top, w: hi - lo, h: y - at.top },
    });
    y += 12;
  };

  for (let i = -1; i < edges.length; i++) {
    if (i >= 0) {
      const e = edges[i] as DrawnEdge;
      const a = centre(e.from);
      const b = centre(e.to);
      const self = e.from === e.to;
      const span = self ? 1 : Math.abs((column.get(e.to) ?? 0) - (column.get(e.from) ?? 0));
      // On a narrow window the words of a long one start where it leaves, to be read without
      // going after its middle.
      const leftward = across && !self && span > 1;
      const room = self
        ? pitch - SEQ.selfOut - 14
        : Math.min(span * pitch, across ? pitch * 1.5 : span * pitch) - 16;
      const text = e.label ? linesIn(signOf(e) + e.label, room, char) : [];
      const block = text.length * line;
      const arrowY = y + Math.max(block, 8) + 8;
      let points: Point[];
      let head: string;
      let d: string;
      let label: Route['label'];
      if (self) {
        const out = a + SEQ.selfOut;
        points = [
          { x: a, y: arrowY },
          { x: out, y: arrowY },
          { x: out, y: arrowY + SEQ.selfDown },
          { x: a, y: arrowY + SEQ.selfDown },
        ];
        d = `M${a} ${arrowY}H${out - 8}Q${out} ${arrowY} ${out} ${arrowY + 8}V${arrowY + SEQ.selfDown - 8}Q${out} ${arrowY + SEQ.selfDown} ${out - 8} ${arrowY + SEQ.selfDown}H${a}`;
        head = arrowHead(points[3] as Point, -1, e.arrow);
        label = { x: a + 8, y: arrowY - 6 - block / 2, vertical: false };
        const wide_ = Math.max(0, ...text.map((t) => t.length)) * char;
        hanging.push({ x: a + 8, y, w: wide_, h: block });
      } else {
        points = [
          { x: a, y: arrowY },
          { x: b, y: arrowY },
        ];
        d = `M${a} ${arrowY}H${b}`;
        head = arrowHead(points[1] as Point, b > a ? 1 : -1, e.arrow);
        label = {
          x: leftward ? Math.min(a, b) + 14 : (a + b) / 2,
          y: arrowY - 6 - block / 2,
          vertical: false,
        };
      }
      const route: Route = {
        points,
        d,
        head,
        label,
        ports: [
          { side: 'r', rank: 0 },
          { side: self || b > a ? 'l' : 'r', rank: 0 },
        ],
        lines: text,
        lineHeight: line,
        ...(self || leftward ? { anchor: 'start' as const } : {}),
      };
      routes.set(e.id, route);
      y = arrowY + (self ? SEQ.selfDown : 0) + 18;
    }

    // ---- between this message and the next ----
    const waiting = notes.filter((n) => n.after === i);
    take(waiting);
    while (open.length && (open.at(-1) as (typeof open)[number]).span.to <= i) {
      // A note of the frame that ends here, or of one inside it, has had its turn above.
      close();
      take(waiting);
    }
    const next = i + 1;
    for (const at of open) {
      const branches = at.span.frame.branches ?? [];
      const found = branches.findIndex((b) => index.get(b.from) === next);
      if (found < 0) continue;
      const { lo, hi } = wide.get(at.span) as { lo: number; hi: number };
      y += 6;
      lines.push({
        key: `branch:${at.span.frame.id}:${found}`,
        from: { x: lo, y },
        to: { x: hi, y },
        kind: 'branch',
      });
      const label = branches[found]?.label ?? '';
      const rows = label ? linesIn(label, hi - lo - 60, char).length : 1;
      texts.push({
        key: `branch:${at.span.frame.id}:${found}`,
        kind: 'branch',
        frame: at.span.frame.kind,
        rect: { x: lo, y: y + 4, w: hi - lo, h: rows * line + 4 },
        text: label,
      });
      y += rows * line + 14;
      at.branch = found + 1;
      take(waiting);
    }
    for (const span of spans.filter((s) => s.from === next)) {
      // What follows the message and belongs to no frame still to open goes before it.
      for (const at of waiting.filter((n) => !later(n, next))) {
        writeNote(at);
        waiting.splice(waiting.indexOf(at), 1);
      }
      header(span);
      take(waiting);
    }
    // What said a place this gap has not: at its end rather than lost.
    for (const at of waiting) writeNote(at);
  }
  while (open.length) close();

  const end = y + 10;
  for (const n of nodes) {
    const x = centre(n.id);
    lines.push({ key: `life:${n.id}`, from: { x, y: 0 }, to: { x, y: end }, kind: 'lifeline' });
  }
  areas.sort((a, b) => b.rect.w * b.rect.h - a.rect.w * a.rect.h);

  const scene = {
    positions,
    grounds,
    lines,
    dots: [],
    texts,
    areas,
    routes,
    heads: {
      boxes: new Set(nodes.map((n) => n.id)),
      texts: new Set<string>(),
      top: headTop,
      foot: 2,
    },
  };
  return { ...scene, bounds: boundsOf(scene, nodes, hanging), least: LEAST };
}
