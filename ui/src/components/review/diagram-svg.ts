import { compareDiagrams, type DiagramDoc } from '../../../../src/core/diagram.ts';
import { type Diagram, type Drawing, layoutDiagram, parseDiagram } from '../../diagram.ts';
import { t } from '../../i18n/i18n.ts';
import { rv } from './words.ts';

// A Mermaid flowchart drawn to an SVG of its own, so it can be looked at as any capture is: zoomed,
// laid beside the round before, slid over it, marked. The parser and the layout are the product's
// (src/core/diagram.ts, ui/src/diagram.ts): nothing is run, and nothing the file says reaches the
// page but as text.

export type Read = { diagram: Diagram; drawing: Drawing } | { error: string };

export function readDiagram(source: string): Read {
  const parsed = parseDiagram(source);
  if (!parsed.ok) return { error: parsed.message };
  return { diagram: parsed.diagram, drawing: layoutDiagram(parsed.diagram) };
}

export type DiagramChanges = {
  nodesAdded: string[];
  nodesRemoved: string[];
  nodesRenamed: { from: string; to: string }[];
  edgesAdded: string[];
  edgesRemoved: string[];
};

const edgeWord = (d: Diagram, from: string, to: string, label?: string) => {
  const name = (id: string) => d.nodes.find((n) => n.id === id)?.title ?? id;
  return `${name(from)} → ${name(to)}${label ? ` (${label})` : ''}`;
};

export function changesOf(before: Diagram | undefined, after: Diagram): DiagramChanges {
  const none: DiagramChanges = {
    nodesAdded: [],
    nodesRemoved: [],
    nodesRenamed: [],
    edgesAdded: [],
    edgesRemoved: [],
  };
  if (!before) return none;
  const was = new Map(before.nodes.map((n) => [n.id, n]));
  const now = new Map(after.nodes.map((n) => [n.id, n]));
  const key = (e: { from: string; to: string; label?: string | undefined }) =>
    `${e.from}->${e.to}|${e.label ?? ''}`;
  const edgesWas = new Map(before.edges.map((e) => [key(e), e]));
  const edgesNow = new Map(after.edges.map((e) => [key(e), e]));
  return {
    nodesAdded: [...now.values()].filter((n) => !was.has(n.id)).map((n) => n.title),
    nodesRemoved: [...was.values()].filter((n) => !now.has(n.id)).map((n) => n.title),
    nodesRenamed: [...now.values()]
      .filter((n) => was.has(n.id) && was.get(n.id)?.title !== n.title)
      .map((n) => ({ from: was.get(n.id)?.title ?? '', to: n.title })),
    edgesAdded: [...edgesNow.entries()]
      .filter(([k]) => !edgesWas.has(k))
      .map(([, e]) => edgeWord(after, e.from, e.to, e.label)),
    edgesRemoved: [...edgesWas.entries()]
      .filter(([k]) => !edgesNow.has(k))
      .map(([, e]) => edgeWord(before, e.from, e.to, e.label)),
  };
}

export type ChangeLine = {
  key: string;
  status: 'add' | 'remove' | 'change';
  // What kind of line it is, before its name («New node»); a change says its fields after it.
  word?: string;
  // A renamed box, under the name it had.
  from?: string;
  name: string;
  sub?: string;
  // The box a note from this line goes on, by its label.
  pin?: string;
  // The boxes the change is at, by id.
  at?: readonly string[];
};

const STATUS = { added: 'add', removed: 'remove', changed: 'change', moved: 'change' } as const;

const zoneName = (doc: DiagramDoc, id: string | undefined) =>
  id === undefined ? t('live.noZone') : (doc.zones.find((z) => z.id === id)?.label ?? id);

// The changes between two versions in lines for the card: one for each that the server, the canvas
// and `otea show` count (compareDiagrams), so every place gives the same number.
export function changeLines(was: DiagramDoc, now: DiagramDoc): ChangeLine[] {
  return compareDiagrams(was, now).map((c, place): ChangeLine => {
    if (c.change === 'retitled')
      return { key: 'title', status: 'change', name: t('live.retitled') };
    if (c.change === 'form')
      // With its place: one note edited is one removed and one added under the same number.
      return { key: `form:${c.what}:${c.id}:${place}`, status: 'change', name: t('live.reshaped') };
    const key = `${c.change}:${c.what}:${c.id}`;
    const status = STATUS[c.change];
    const doc = c.change === 'removed' ? was : now;
    const nameOf = (id: string) => doc.nodes.find((n) => n.id === id)?.label ?? id;
    let name: string;
    let at: readonly string[] = [];
    if (c.what === 'connection') {
      const e = doc.edges.find((x) => x.id === c.id);
      name = e ? `${nameOf(e.from)} → ${nameOf(e.to)}${e.label ? ` (${e.label})` : ''}` : c.id;
      if (e) at = [e.from, e.to];
    } else if (c.what === 'zone') {
      name = t('live.zoneNamed', { name: doc.zones.find((z) => z.id === c.id)?.label ?? c.id });
    } else {
      name = nameOf(c.id);
      at = [c.id];
    }
    if (c.change === 'added' || c.change === 'removed') {
      const added = c.change === 'added';
      return {
        key,
        status,
        name,
        at,
        ...(c.what === 'box'
          ? { word: rv(added ? 'diagram.nodeAdded' : 'diagram.nodeRemoved') }
          : {}),
        ...(c.what === 'connection'
          ? { word: rv(added ? 'diagram.edgeAdded' : 'diagram.edgeRemoved') }
          : {}),
        ...(c.what === 'box' && added ? { pin: name } : {}),
      };
    }
    const fields = c.change === 'changed' ? c.fields : [];
    const renamed = c.what === 'box' ? fields.find((f) => f.field === 'label') : undefined;
    const sub =
      c.change === 'moved'
        ? t('live.movedZone', { from: zoneName(was, c.from), to: zoneName(now, c.to) })
        : fields
            .filter((f) => f !== renamed)
            .map((f) =>
              f.field === 'zone'
                ? t('live.movedZone', {
                    from: zoneName(was, f.before),
                    to: zoneName(now, f.after),
                  })
                : t(`live.field.${f.field as 'label'}`),
            )
            .join(', ');
    return {
      key,
      status,
      name,
      at,
      ...(renamed?.before === undefined ? {} : { from: renamed.before }),
      ...(sub ? { sub } : {}),
      ...(c.what === 'box' ? { pin: name } : {}),
    };
  });
}

const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// The least a still drawing is shown at, for a box's name (16px) to be read at about 11px; how tall
// a part of one is drawn; and how tall a whole one may be.
const STILL_K = 0.7;
const PART_TALL = 320;
const WHOLE_TALL = 640;

export type Frame = { x: number; y: number; w: number; h: number };

// The part of a drawing to show in `wide` pixels when the whole could not be read there: around the
// boxes in `at` (what changed), or around the first of them when they lie too far apart, or at the
// start of the flow when there are none. None: the whole reads.
export function partOf(drawing: Drawing, at: readonly string[], wide: number): Frame | undefined {
  const { width, height, nodes, edges } = drawing;
  const fit = wide / width;
  if (fit >= STILL_K && height * fit <= WHOLE_TALL) return undefined;
  const w = Math.min(width, wide / STILL_K);
  const h = Math.min(height, PART_TALL / (wide / w));
  const boxes = at.flatMap((id) => nodes.filter((n) => n.id === id));
  const left = Math.min(...boxes.map((n) => n.x));
  const top = Math.min(...boxes.map((n) => n.y));
  const right = Math.max(...boxes.map((n) => n.x + n.w));
  const bottom = Math.max(...boxes.map((n) => n.y + n.h));
  const pointed = new Set(edges.map((e) => e.to));
  const start = [...nodes.filter((n) => !pointed.has(n.id)), ...nodes].slice(0, 1)[0];
  const first = boxes[0] ?? start;
  if (!first) return undefined;
  const together = boxes.length > 0 && right - left <= w && bottom - top <= h;
  // At the start, the first box stands at the left; else what is shown stands in the middle.
  const cx = together
    ? (left + right) / 2
    : boxes.length
      ? first.x + first.w / 2
      : first.x - 16 + w / 2;
  const cy = together ? (top + bottom) / 2 : first.y + first.h / 2;
  const within = (from: number, long: number, all: number) =>
    Math.max(0, Math.min(all - long, from));
  return { x: within(cx - w / 2, w, width), y: within(cy - h / 2, h, height), w, h };
}

// The drawing as SVG text. `added`: node ids (and edge keys) to light as new, `gone`: those that
// are drawn only because the round before had them. `part`: only that much of it.
export function svgOf(
  drawing: Drawing,
  mark: {
    added?: ReadonlySet<string>;
    gone?: ReadonlySet<string>;
    edgesAdded?: ReadonlySet<string>;
    edgesGone?: ReadonlySet<string>;
  } = {},
  part?: Frame,
): string {
  const { width, height } = drawing;
  const seen = part ?? { x: 0, y: 0, w: width, h: height };
  const parts: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.ceil(seen.w)}" height="${Math.ceil(seen.h)}" viewBox="${seen.x} ${seen.y} ${seen.w} ${seen.h}" font-family="Georgia, 'Times New Roman', serif">`,
    '<defs><marker id="a" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="context-stroke"/></marker></defs>',
    `<rect width="${width}" height="${height}" fill="#faf6ee"/>`,
  ];
  for (const e of drawing.edges) {
    const k = `${e.from}->${e.to}`;
    const added = mark.edgesAdded?.has(k);
    const gone = mark.edgesGone?.has(k);
    const stroke = added ? '#1f8a4c' : gone ? '#c0392b' : '#2a2622';
    parts.push(
      `<path d="${esc(e.d)}" fill="none" stroke="${stroke}" stroke-width="${added || gone ? 2.4 : 1.6}"${e.dashed || gone ? ' stroke-dasharray="6 5"' : ''} marker-end="url(#a)"/>`,
    );
    if (e.label)
      parts.push(
        `<text x="${e.lx}" y="${e.ly}" text-anchor="middle" font-size="12" fill="#5c544b" stroke="#faf6ee" stroke-width="4" paint-order="stroke">${esc(e.label)}</text>`,
      );
  }
  for (const n of drawing.nodes) {
    const added = mark.added?.has(n.id);
    const gone = mark.gone?.has(n.id);
    const stroke = added ? '#1f8a4c' : gone ? '#c0392b' : '#2a2622';
    const fill = added ? '#e6f4ea' : gone ? '#fbeaea' : '#ffffff';
    const sw = added || gone ? 2.6 : 1.5;
    const dash = gone ? ' stroke-dasharray="6 5"' : '';
    const cx = n.x + n.w / 2;
    const cy = n.y + n.h / 2;
    parts.push(
      n.shape === 'diamond'
        ? `<path d="M${cx} ${n.y} L${n.x + n.w} ${cy} L${cx} ${n.y + n.h} L${n.x} ${cy} Z" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"${dash}/>`
        : `<rect x="${n.x}" y="${n.y}" width="${n.w}" height="${n.h}" rx="${n.shape === 'round' ? n.h / 2 : 10}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"${dash}/>`,
    );
    parts.push(
      `<text x="${cx}" y="${n.sub ? cy - 4 : cy + 5}" text-anchor="middle" font-size="16" fill="#2a2622">${esc(n.title)}</text>`,
    );
    if (n.sub)
      parts.push(
        `<text x="${cx}" y="${cy + 14}" text-anchor="middle" font-size="12.5" fill="#5c544b">${esc(n.sub)}</text>`,
      );
  }
  parts.push('</svg>');
  return parts.join('');
}

export const blobOf = (svg: string): string =>
  URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
