// The diagram as Mermaid text. Two ways of writing: the whole of it, fresh; and, over a text the
// person already has, only the lines that a change in the drawing needs (their comments, their order
// and their spacing stay). What Mermaid cannot hold travels in `%% otea` comments that other tools
// ignore, written so that nothing in them can break a reader: no braces and no `%` inside.

import { type BoxShape, HUES, type Hue } from '../../../../../src/core/diagram-look.ts';
import { say } from '../seams/lang.ts';
import { hueHex } from './colour.ts';
import type { Box, Diagram, Link, Zone } from './diagram.ts';
import {
  type ArrowKind,
  type Bracket,
  type ChainLink,
  type Line,
  META,
  type NodeToken,
  type Parsed,
  readMermaid,
} from './mermaid-read.ts';

// How a box is dressed, told by the page (it knows the kinds): the shape it is seen in and its hue.
export type Dress = (
  box: Box,
  doc: Diagram,
) => { shape: BoxShape | undefined; hue: Hue | undefined };

const BRACKET_OF: Record<BoxShape, Bracket> = {
  rect: 'rect',
  rounded: 'rounded',
  pill: 'pill',
  diamond: 'diamond',
  ellipse: 'circle',
  hexagon: 'hexagon',
  drum: 'drum',
  queue: 'sub',
  document: 'rect',
  note: 'asym',
};

export const SHAPE_OF: Partial<Record<Bracket, BoxShape>> = {
  rounded: 'rounded',
  pill: 'pill',
  circle: 'ellipse',
  double: 'ellipse',
  diamond: 'diamond',
  hexagon: 'hexagon',
  drum: 'drum',
  sub: 'queue',
  asym: 'note',
};

export const bracketOf = (shape: BoxShape | undefined): Bracket =>
  shape ? BRACKET_OF[shape] : 'rect';

const OPEN: Record<Bracket, readonly [string, string]> = {
  rect: ['[', ']'],
  rounded: ['(', ')'],
  pill: ['([', '])'],
  circle: ['((', '))'],
  double: ['(((', ')))'],
  diamond: ['{', '}'],
  hexagon: ['{{', '}}'],
  drum: ['[(', ')]'],
  sub: ['[[', ']]'],
  asym: ['>', ']'],
  para: ['[/', '/]'],
};

export const escapeLabel = (label: string): string =>
  label.replace(/[#"%<>`]/g, (c) => (c === '"' ? '#quot;' : `#${c.charCodeAt(0)};`));

const token = (id: string, bracket: Bracket, label: string, classes?: string): string => {
  const [open, close] = OPEN[bracket];
  const cls = classes ? `:::${classes}` : '';
  if (label === id && bracket === 'rect') return `${id}${cls}`;
  return `${id}${open}"${escapeLabel(label)}"${close}${cls}`;
};

const arrowOf = (kind: ArrowKind, label: string): string => {
  const arrow = kind.dashed
    ? kind.headless
      ? '-.-'
      : '-.->'
    : kind.thick
      ? kind.headless
        ? '==='
        : '==>'
      : kind.headless
        ? '---'
        : '-->';
  return label ? `${arrow}|"${escapeLabel(label).replace(/\|/g, '#124;')}"|` : arrow;
};

// ---- what the text can say of a diagram ----

type Said = {
  nodes: Map<string, { label: string; bracket: Bracket; zone?: string; hue?: Hue }>;
  edges: { from: string; to: string; label: string; kind: ArrowKind; color?: Hue }[];
  zones: Zone[];
};

export const kindOfLink = (e: Link): ArrowKind => {
  const line =
    e.line ?? (e.style === 'async' ? 'dashed' : e.style === 'secret' ? 'dotted' : 'solid');
  const dashed = line !== 'solid';
  return { dashed, thick: !dashed && e.width === 'thick', headless: !!e.headless };
};

export function saidBy(doc: Diagram, dress: Dress): Said {
  const zones = new Set(doc.zones.map((z) => z.id));
  return {
    nodes: new Map(
      doc.nodes.map((n) => {
        const d = dress(n, doc);
        return [
          n.id,
          {
            label: n.label,
            bracket: bracketOf(d.shape),
            ...(n.zone && zones.has(n.zone) ? { zone: n.zone } : {}),
            ...(d.hue ? { hue: d.hue } : {}),
          },
        ];
      }),
    ),
    edges: doc.edges.map((e) => ({
      from: e.from,
      to: e.to,
      label: e.label ?? '',
      kind: kindOfLink(e),
      ...(doc.style.colour && e.color && e.color !== 'none' ? { color: e.color } : {}),
    })),
    zones: doc.zones,
  };
}

const sameKind = (a: ArrowKind, b: ArrowKind) =>
  a.dashed === b.dashed && a.thick === b.thick && a.headless === b.headless;
const pair = (e: { from: string; to: string }) => `${e.from}>${e.to}`;

// Which arrows of the text are which of the drawing: between the same two boxes, those that say the
// same first, then in order. Returns, for each arrow of the text, its index in the drawing.
export function matchEdges(
  text: readonly { from: string; to: string; label: string; kind: ArrowKind }[],
  doc: readonly { from: string; to: string; label: string; kind: ArrowKind }[],
): (number | undefined)[] {
  const out: (number | undefined)[] = text.map(() => undefined);
  const taken = new Set<number>();
  const passes = [
    (a: (typeof text)[number], b: (typeof doc)[number]) =>
      a.label === b.label && sameKind(a.kind, b.kind),
    (a: (typeof text)[number], b: (typeof doc)[number]) => a.label === b.label,
    () => true,
  ];
  for (const same of passes)
    for (const [i, a] of text.entries()) {
      if (out[i] !== undefined) continue;
      const j = doc.findIndex((b, k) => !taken.has(k) && pair(a) === pair(b) && same(a, b));
      if (j < 0) continue;
      out[i] = j;
      taken.add(j);
    }
  return out;
}

// ---- the whole text, fresh ----

const classDef = (hue: Hue): string => {
  const c = hueHex(hue);
  return `  classDef ${hue} fill:${c.fill},stroke:${c.stroke},color:${c.ink}`;
};
const linkStyle = (index: number, hue: Hue): string =>
  `  linkStyle ${index} stroke:${hueHex(hue).stroke},stroke-width:1.5px`;
const OUR_LINK_STYLE = /^\s*linkStyle \d+ stroke:#[0-9a-f]{6},stroke-width:1\.5px\s*$/;
const isHue = (name: string): name is Hue => (HUES as readonly string[]).includes(name);
const OUR_CLASSDEF = (line: string): boolean => {
  const name = /^\s*classDef (\w+) /.exec(line)?.[1];
  return !!name && isHue(name) && line.trim() === classDef(name).trim();
};

const zoneLine = (z: Zone, indent: string) =>
  `${indent}subgraph ${z.id}["${escapeLabel(z.label)}"]`;

function body(said: Said, parent: string | undefined, indent: string, out: string[]): void {
  for (const z of said.zones) {
    if (z.parent !== parent) continue;
    out.push(zoneLine(z, indent));
    body(said, z.id, `${indent}  `, out);
    out.push(`${indent}end`);
  }
  for (const [id, n] of said.nodes)
    if (n.zone === parent) out.push(indent + token(id, n.bracket, n.label));
}

export function writeMermaid(doc: Diagram, dress: Dress): string {
  const said = saidBy(doc, dress);
  const out = ['flowchart LR'];
  body(said, undefined, '  ', out);
  for (const e of said.edges) out.push(`  ${e.from} ${arrowOf(e.kind, e.label)} ${e.to}`);
  const hues = new Map<Hue, string[]>();
  for (const [id, n] of said.nodes) if (n.hue) hues.set(n.hue, [...(hues.get(n.hue) ?? []), id]);
  for (const hue of hues.keys()) out.push(classDef(hue));
  for (const [hue, ids] of hues) out.push(`  class ${ids.join(',')} ${hue}`);
  for (const [i, e] of said.edges.entries()) if (e.color) out.push(linkStyle(i, e.color));
  return `${out.join('\n')}\n`;
}

// ---- what Mermaid cannot hold ----

// JSON with nothing that any version of Mermaid reads as its own: no braces (`%%{` is a directive),
// no `%`.
const safe = (value: unknown): string =>
  JSON.stringify(value).replace(
    /[{}%\u2028\u2029]/g,
    (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`,
  );

const pairs = (entries: [string, unknown][]) => entries.filter(([, v]) => v !== undefined);

export function metaLines(doc: Diagram, dress: Dress): string[] {
  const out = ['%% otea 1'];
  const add = (key: string, value: unknown) => out.push(`%% otea.${key} ${safe(value)}`);
  if (doc.title) add('title', [doc.title]);
  for (const n of doc.nodes) {
    const p = doc.positions[n.id];
    if (p) add('pos', [n.id, p.x, p.y]);
  }
  const said = saidBy(doc, dress);
  for (const n of doc.nodes) {
    const seen = said.nodes.get(n.id);
    const more = pairs([
      ['kind', n.kind],
      ['shape', n.shape],
      ['color', n.color],
      ['icon', n.icon],
      ['status', n.status],
      // The bracket and the colour written above for it: read back, they are not taken as a choice
      // of the person's, only a bracket or a class changed by hand is.
      [
        'as',
        seen && (seen.bracket !== 'rect' || seen.hue) ? [seen.bracket, seen.hue ?? ''] : undefined,
      ],
    ]);
    if (more.length) add('box', [n.id, ...more]);
  }
  const nth = new Map<string, number>();
  for (const [i, e] of doc.edges.entries()) {
    const key = pair(e);
    const n = (nth.get(key) ?? 0) + 1;
    nth.set(key, n);
    const more = pairs([
      ['style', e.style],
      ['color', e.color],
      ['line', e.line],
      ['width', e.width],
    ]);
    if (more.length && said.edges[i]) add('edge', [e.from, e.to, n, ...more]);
    const hand = Object.hasOwn(doc.paths, e.id) ? doc.paths[e.id] : undefined;
    if (!hand) continue;
    const { path, label } = hand;
    add('path', [
      e.from,
      e.to,
      n,
      ...pairs([
        ['from', path && [path.from.side, path.from.at]],
        ['to', path && [path.to.side, path.to.at]],
        ['via', path?.via],
        ['label', label],
      ]),
    ]);
  }
  for (const z of doc.zones) if (z.color) add('zone', [z.id, ['color', z.color]]);
  const s = doc.style;
  if (!s.colour || !s.kinds || !s.icons) add('style', [s.colour, s.kinds, s.icons]);
  for (const r of doc.routes) {
    add('route', [r.id, r.name, r.icon, r.mode]);
    for (const step of r.steps) add('step', [r.id, step.box, ...(step.text ? [step.text] : [])]);
  }
  return out;
}

export const stripMeta = (text: string): string =>
  text
    .split('\n')
    .filter((l) => !META.test(l))
    .join('\n');

// What a `%% otea` line is about, and what it says of it: two with the same subject stand for the
// same thing, however each is spaced. A route and its steps are one subject.
function subject(line: string): { about: string; says: string } {
  const found = /^\s*%%\s*otea\.([a-z]+)\s+(\[.*\])\s*$/.exec(line);
  if (!found) return { about: line.trim().replace(/\s+/g, ' '), says: '' };
  const [, name = '', text = ''] = found;
  let value: unknown[];
  try {
    value = JSON.parse(text) as unknown[];
  } catch {
    return { about: line.trim(), says: '' };
  }
  const about =
    name === 'title' || name === 'style'
      ? name
      : name === 'edge' || name === 'path'
        ? `${name} ${value[0]}>${value[1]}#${value[2]}`
        : `${name === 'step' ? 'route' : name} ${value[0]}`;
  return { about, says: `${name} ${JSON.stringify(value)}` };
}

type Subject = { lines: string[]; says: string };

function subjects(lines: readonly string[]): Map<string, Subject> {
  const out = new Map<string, Subject>();
  for (const line of lines) {
    const { about, says } = subject(line);
    const at = out.get(about) ?? { lines: [], says: '' };
    out.set(about, { lines: [...at.lines, line], says: `${at.says}\n${says}` });
  }
  return out;
}

// The `%% otea` lines a person has in front of them, made to say what the drawing says now: a line
// that still holds stays as they left it, where they left it.
function syncMeta(kept: readonly string[], want: readonly string[]): string[] {
  const now = subjects(want);
  const before = subjects(kept);
  const out: string[] = [];
  for (const [about, had] of before) {
    const next = now.get(about);
    if (next) out.push(...(next.says === had.says ? had.lines : next.lines));
  }
  for (const [about, next] of now) if (!before.has(about)) out.push(...next.lines);
  return out;
}

// The text with its `%% otea` lines in sight, under the diagram's own. `shown` is what was in front
// of the person, `text` the diagram's lines now.
export function fullText(shown: string, text: string, doc: Diagram, dress: Dress): string {
  const kept = shown.split('\n').filter((l) => META.test(l));
  const lines = syncMeta(kept, metaLines(doc, dress));
  return `${stripMeta(text).trimEnd()}\n${lines.join('\n')}\n`;
}

// What is copied to paste elsewhere: the text, and under it what only this page reads.
export const fullMermaid = (text: string, doc: Diagram, dress: Dress): string =>
  `${stripMeta(syncMermaid(text, doc, dress)).trimEnd()}\n${metaLines(doc, dress).join('\n')}\n`;

// What is copied to ask an agent for a change: the rules that keep the rest as it is, then the
// code, then the place for the change. In the page's language: the person reads what they paste.
export const forAgent = (code: string): string =>
  [
    say(
      'Este es un diagrama en Mermaid. Haz solo el cambio que te pido al final.',
      'This is a diagram in Mermaid. Make only the change I ask for at the end.',
    ),
    say(
      '- Cambia únicamente las líneas que el cambio necesite.',
      '- Change only the lines the change needs.',
    ),
    say('- Conserva todos los ids tal como están.', '- Keep every id as it is.'),
    say(
      '- Las líneas que empiezan con %% otea guardan posiciones y recorridos: no las modifiques ni agregues otras.',
      '- Lines that start with %% otea hold positions and walkthroughs: do not change them or add others.',
    ),
    say(
      '- Devuelve el texto completo, en un solo bloque mermaid.',
      '- Return the whole text, in a single mermaid block.',
    ),
    '',
    '```mermaid',
    code.trimEnd(),
    '```',
    '',
    say('Cambio: ', 'Change: '),
  ].join('\n');

// ---- only the lines a change needs ----

type Edit = { replace?: string[]; after?: string[] };

function apply(raw: readonly string[], edits: Map<number, Edit>): string {
  const out: string[] = [];
  for (const [i, line] of raw.entries()) {
    const edit = edits.get(i);
    out.push(...(edit?.replace ?? [line]));
    if (edit?.after) out.push(...edit.after);
  }
  return out.join('\n');
}

const at = (edits: Map<number, Edit>, i: number): Edit => {
  const edit = edits.get(i) ?? {};
  edits.set(i, edit);
  return edit;
};

const indentOf = (line: string | undefined) => /^[ \t]*/.exec(line ?? '')?.[0] ?? '';

// Where the drawing's own lines end: before what styles them and the comments at the foot.
function foot(p: Parsed): number {
  for (let i = p.lines.length - 1; i >= 0; i--) {
    const l = p.lines[i] as Line;
    if (
      (l.t === 'chain' && l.zone === undefined) ||
      l.t === 'end' ||
      l.t === 'header' ||
      l.t === 'bad'
    )
      return i;
  }
  return p.lines.length - 1;
}

const lineIndent = (p: Parsed): string => {
  const i = p.lines.findIndex((l) => l.t === 'chain' && l.zone === undefined);
  return i < 0 ? '  ' : indentOf(p.raw[i]);
};

// Splices `text` with replacements of its own spans.
function spliced(text: string, parts: { start: number; end: number; with: string }[]): string {
  let out = text;
  for (const p of [...parts].sort((a, b) => b.start - a.start))
    out = out.slice(0, p.start) + p.with + out.slice(p.end);
  return out;
}

// The edges of the text in its order, each with the line and link that write it.
function linksOf(p: Parsed): { line: number; link: ChainLink }[] {
  return p.lines.flatMap((l, line) =>
    l.t === 'chain' ? l.links.map((link) => ({ line, link })) : [],
  );
}

// A line with some of its arrows or boxes taken out: what stays is written with the person's own
// words for it.
function rewrite(
  text: string,
  line: Extract<Line, { t: 'chain' }>,
  keepLink: (link: ChainLink) => boolean,
  keepNode: (t: NodeToken) => boolean,
): string[] {
  const indent = indentOf(text);
  const word = (t: NodeToken) => text.slice(t.start, t.end);
  const links = line.links.filter(keepLink);
  const out: { nodes: NodeToken[]; text: string }[] = [];
  const written = new Set<NodeToken>();
  // A definition is written the first time its box comes; the second time by its name alone.
  const name = (t: NodeToken) => {
    if (written.has(t)) return t.id;
    written.add(t);
    return word(t);
  };
  for (const link of links) {
    const last = out[out.length - 1];
    const arrow = text.slice(link.start, link.end).trim();
    if (last && last.nodes[last.nodes.length - 1] === link.from) {
      last.text += ` ${arrow} ${name(link.to)}`;
      last.nodes.push(link.to);
    } else {
      const from = name(link.from);
      out.push({ nodes: [link.from, link.to], text: `${from} ${arrow} ${name(link.to)}` });
    }
  }
  const lines = out.map((o) => indent + o.text);
  const named = new Set(links.flatMap((l) => [l.from.id, l.to.id]));
  const alone = line.tokens.filter(
    (t) => !written.has(t) && keepNode(t) && (t.label !== undefined || !named.has(t.id)),
  );
  return [...alone.map((t) => indent + word(t)), ...lines];
}

// The text changed as little as it takes to say what the drawing says.
export function syncMermaid(source: string, doc: Diagram, dress: Dress): string {
  const want = saidBy(doc, dress);
  let text = source.replace(/\r\n?/g, '\n');
  if (!/^\s*(?:flowchart|graph)\b/m.test(text)) return writeMermaid(doc, dress);

  // 1. Take out the arrows and boxes that are gone.
  {
    const p = readMermaid(text);
    const match = matchEdges(p.edges, want.edges);
    const links = linksOf(p);
    const gone = new Set(links.filter((_, i) => match[i] === undefined).map((l) => l.link));
    const edits = new Map<number, Edit>();
    for (const [i, line] of p.lines.entries()) {
      if (line.t !== 'chain') continue;
      if (!line.links.some((l) => gone.has(l)) && line.tokens.every((t) => want.nodes.has(t.id)))
        continue;
      const rest = rewrite(
        p.raw[i] as string,
        line,
        (l) => !gone.has(l),
        (t) => want.nodes.has(t.id),
      );
      // A box left with no line of its own is written where it was, so it keeps its zone.
      at(edits, i).replace = rest;
    }
    for (const [i, line] of p.lines.entries()) {
      if (line.t !== 'class') continue;
      const ids = line.ids.filter((id) => want.nodes.has(id));
      if (ids.length === line.ids.length) continue;
      at(edits, i).replace = ids.length
        ? [`${indentOf(p.raw[i])}class ${ids.join(',')} ${line.name}`]
        : [];
    }
    if (edits.size) text = apply(p.raw, edits);
  }

  // 2. Names, shapes and arrows that changed, in their own words.
  {
    const p = readMermaid(text);
    const parts = new Map<number, { start: number; end: number; with: string }[]>();
    const put = (line: number, part: { start: number; end: number; with: string }) =>
      parts.set(line, [...(parts.get(line) ?? []), part]);
    for (const [id, now] of want.nodes) {
      const then = p.nodes.get(id);
      if (!then || (then.label === now.label && then.bracket === now.bracket)) continue;
      const mentions = p.lines.flatMap((l, line) =>
        l.t === 'chain' ? l.tokens.filter((t) => t.id === id).map((t) => ({ line, t })) : [],
      );
      const written = [...mentions].reverse().find((m) => m.t.bracket) ?? mentions[0];
      if (written)
        put(written.line, {
          start: written.t.start,
          end: written.t.end,
          with: token(id, now.bracket, now.label, written.t.classes),
        });
    }
    const match = matchEdges(p.edges, want.edges);
    const done = new Set<string>();
    for (const [i, { line, link }] of linksOf(p).entries()) {
      const j = match[i];
      const now = j === undefined ? undefined : want.edges[j];
      if (!now || (now.label === link.label && sameKind(now.kind, link.kind))) continue;
      // `a & b --> c` writes one arrow for two: it is written once, and checked below.
      if (done.has(`${line}:${link.start}`)) continue;
      done.add(`${line}:${link.start}`);
      const raw = p.raw[line] as string;
      const space = raw.slice(link.start, link.end).endsWith(' ') ? ' ' : '';
      put(line, { start: link.start, end: link.end, with: arrowOf(now.kind, now.label) + space });
    }
    if (parts.size)
      text = apply(
        p.raw,
        new Map(
          [...parts].map(([line, list]) => [
            line,
            { replace: [spliced(p.raw[line] as string, list)] },
          ]),
        ),
      );
  }

  // 3. Boxes that changed zone: their lines leave the old one and they are named in the new one.
  for (let round = 0; round < 3; round++) {
    const p = readMermaid(text);
    const moved = [...want.nodes].filter(([id, n]) => {
      const then = p.nodes.get(id);
      return then && then.zone !== n.zone;
    });
    if (!moved.length) break;
    const edits = new Map<number, Edit>();
    const out: string[] = [];
    const into = new Map<string, string[]>();
    const leaving = new Set<number>();
    for (const [id, now] of moved) {
      let defined: string | undefined;
      for (const [i, line] of p.lines.entries()) {
        if (line.t !== 'chain' || line.zone === undefined || line.zone === now.zone) continue;
        if (!line.tokens.some((t) => t.id === id)) continue;
        const raw = p.raw[i] as string;
        if (!line.links.length && line.tokens.length === 1) defined = raw.trim().replace(/;$/, '');
        else if (!leaving.has(i)) out.push(lineIndent(p) + raw.trim());
        leaving.add(i);
      }
      if (now.zone !== undefined)
        into.set(now.zone, [...(into.get(now.zone) ?? []), defined ?? id]);
      else if (defined) out.push(lineIndent(p) + defined);
    }
    for (const i of leaving) at(edits, i).replace = [];
    for (const [zone, words] of into) {
      const end = p.lines.findIndex((l) => l.t === 'end' && l.id === zone);
      if (end < 0) continue;
      const indent = `${indentOf(p.raw[end])}  `;
      const before = at(edits, end - 1);
      before.after = [...(before.after ?? []), ...words.map((w) => indent + w)];
    }
    if (out.length) {
      const edit = at(edits, foot(p));
      edit.after = [...(edit.after ?? []), ...out];
    }
    if (!edits.size) break;
    text = apply(p.raw, edits);
  }

  // 4. Zones that are new, and names of zones.
  {
    const p = readMermaid(text);
    const edits = new Map<number, Edit>();
    for (const [i, line] of p.lines.entries()) {
      if (line.t !== 'subgraph') continue;
      const now = want.zones.find((z) => z.id === line.id);
      if (now && now.label !== line.label)
        at(edits, i).replace = [zoneLine(now, indentOf(p.raw[i]))];
    }
    const fresh = want.zones.filter((z) => !p.zones.some((q) => q.id === z.id));
    if (fresh.length) {
      const edit = at(edits, foot(p));
      edit.after = fresh.flatMap((z) => [
        zoneLine(z, '  '),
        ...[...want.nodes].filter(([, n]) => n.zone === z.id).map(([id]) => `    ${id}`),
        '  end',
      ]);
    }
    if (edits.size) text = apply(p.raw, edits);
  }

  // 5. New boxes and new arrows, after the last line of their kind.
  {
    const p = readMermaid(text);
    const edits = new Map<number, Edit>();
    const indent = lineIndent(p);
    const add = (line: number, words: string[]) => {
      const edit = at(edits, line);
      edit.after = [...(edit.after ?? []), ...words];
    };
    for (const [id, now] of want.nodes) {
      if (p.nodes.has(id)) continue;
      const end =
        now.zone === undefined ? -1 : p.lines.findIndex((l) => l.t === 'end' && l.id === now.zone);
      const word = token(id, now.bracket, now.label);
      if (end >= 0) add(end - 1, [`${indentOf(p.raw[end])}  ${word}`]);
      else add(foot(p), [indent + word]);
    }
    const match = matchEdges(p.edges, want.edges);
    const written = new Set(match.filter((j) => j !== undefined));
    const news = want.edges.filter((_, j) => !written.has(j));
    if (news.length)
      add(
        foot(p),
        news.map((e) => `${indent}${e.from} ${arrowOf(e.kind, e.label)} ${e.to}`),
      );
    if (edits.size) text = apply(p.raw, edits);
  }

  // 6. Colours.
  text = colours(text, want);
  text = lineColours(text, want);

  // What is written is read back: if any of it does not say the drawing, the whole is written anew,
  // keeping the person's comments at the top.
  if (!says(readMermaid(text), want)) {
    const kept = readMermaid(source)
      .raw.filter((l) => l.trim().startsWith('%%') && !META.test(l))
      .join('\n');
    return (kept ? `${kept}\n` : '') + writeMermaid(doc, dress);
  }
  return text;
}

function colours(text: string, want: Said): string {
  const p = readMermaid(text);
  if ([...want.nodes].every(([id, n]) => p.nodes.get(id)?.hue === n.hue)) return text;
  const edits = new Map<number, Edit>();
  const wrong = new Set(
    [...want.nodes].filter(([id, n]) => p.nodes.get(id)?.hue !== n.hue).map(([id]) => id),
  );
  let where: number | undefined;
  const kept = new Map<string, string[]>();
  for (const [i, line] of p.lines.entries()) {
    if (line.t === 'class' && isHue(line.name)) {
      where ??= i;
      at(edits, i).replace = [];
      for (const id of line.ids)
        if (!wrong.has(id) && want.nodes.has(id))
          kept.set(line.name, [...(kept.get(line.name) ?? []), id]);
    }
    if (line.t === 'chain') {
      // `a:::amber` says it in the box's own word.
      const parts = line.tokens
        .filter((t) => t.classes && isHue(t.classes) && wrong.has(t.id))
        .map((t) => ({
          start: t.end - (t.classes as string).length - 3,
          end: t.end,
          with: '',
        }));
      if (parts.length) at(edits, i).replace = [spliced(p.raw[i] as string, parts)];
    }
  }
  for (const id of wrong) {
    const hue = want.nodes.get(id)?.hue;
    if (hue) kept.set(hue, [...(kept.get(hue) ?? []), id]);
  }
  const defined = new Set(p.lines.flatMap((l) => (l.t === 'classDef' ? l.names : [])));
  for (const [i, line] of p.lines.entries())
    if (line.t === 'classDef' && OUR_CLASSDEF(p.raw[i] as string)) {
      if (!kept.has(line.names[0] as string)) at(edits, i).replace = [];
    }
  const words = [
    ...[...kept.keys()].filter((h) => !defined.has(h)).map((h) => classDef(h as Hue)),
    ...[...kept].map(([hue, ids]) => `  class ${ids.join(',')} ${hue}`),
  ];
  if (words.length) {
    const i = where ?? trimmedEnd(p.raw);
    const edit = at(edits, i);
    if (where === undefined) edit.after = [...(edit.after ?? []), ...words];
    else edit.replace = words;
  }
  return apply(p.raw, edits);
}

const trimmedEnd = (raw: readonly string[]) => {
  let i = raw.length - 1;
  while (i > 0 && !raw[i]?.trim()) i--;
  return i;
};

// Mermaid names an arrow's colour by the arrow's number, so ours follow the order of the text.
function lineColours(text: string, want: Said): string {
  const p = readMermaid(text);
  const match = matchEdges(p.edges, want.edges);
  const lines = match.flatMap((j, i) => {
    const hue = j === undefined ? undefined : want.edges[j]?.color;
    return hue ? [linkStyle(i, hue)] : [];
  });
  const ours = p.raw.flatMap((l, i) => (OUR_LINK_STYLE.test(l) ? [i] : []));
  if (ours.map((i) => p.raw[i]?.trim()).join() === lines.map((l) => l.trim()).join()) return text;
  const edits = new Map<number, Edit>();
  for (const i of ours) at(edits, i).replace = [];
  const [first] = ours;
  if (first !== undefined) at(edits, first).replace = lines;
  else {
    const edit = at(edits, trimmedEnd(p.raw));
    edit.after = [...(edit.after ?? []), ...lines];
  }
  return apply(p.raw, edits);
}

function says(p: Parsed, want: Said): boolean {
  if (p.nodes.size !== want.nodes.size || p.edges.length !== want.edges.length) return false;
  for (const [id, n] of want.nodes) {
    const got = p.nodes.get(id);
    if (!got || got.label !== n.label || got.bracket !== n.bracket) return false;
    if (got.zone !== n.zone || got.hue !== n.hue) return false;
  }
  const match = matchEdges(p.edges, want.edges);
  return p.edges.every((e, i) => {
    const j = match[i];
    const now = j === undefined ? undefined : want.edges[j];
    return !!now && now.label === e.label && sameKind(now.kind, e.kind);
  });
}
