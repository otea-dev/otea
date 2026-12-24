// A Mermaid flowchart read line by line, keeping where each thing is written, so that a change in the
// drawing can touch only the words that say it (mermaid-write.ts). Nothing is run and nothing is
// read as HTML. A line it cannot read is reported and left as it is; the rest is still read.

import { HUES, type Hue } from '../../../../../src/core/diagram-look.ts';
import { say } from '../seams/lang.ts';
import { clean, LIMITS } from './diagram.ts';

export type Bracket =
  | 'rect'
  | 'rounded'
  | 'pill'
  | 'circle'
  | 'double'
  | 'diamond'
  | 'hexagon'
  | 'drum'
  | 'sub'
  | 'asym'
  | 'para';

// Longest openings first: `((` before `(`.
const BRACKETS: readonly (readonly [string, string, Bracket])[] = [
  ['(((', ')))', 'double'],
  ['[[', ']]', 'sub'],
  ['[(', ')]', 'drum'],
  ['((', '))', 'circle'],
  ['([', '])', 'pill'],
  ['{{', '}}', 'hexagon'],
  ['[/', '/]', 'para'],
  ['[/', '\\]', 'para'],
  ['[\\', '\\]', 'para'],
  ['[\\', '/]', 'para'],
  ['[', ']', 'rect'],
  ['(', ')', 'rounded'],
  ['{', '}', 'diamond'],
  ['>', ']', 'asym'],
];

export type ArrowKind = { dashed: boolean; thick: boolean; headless: boolean };

export type NodeToken = {
  id: string;
  start: number;
  end: number;
  bracket?: Bracket | undefined;
  label?: string | undefined;
  classes?: string | undefined;
};

export type ChainLink = {
  from: NodeToken;
  to: NodeToken;
  // Where the arrow and its words are written.
  start: number;
  end: number;
  label: string;
  kind: ArrowKind;
};

export type Line =
  | { t: 'header'; zone?: string | undefined }
  | { t: 'blank' | 'comment' | 'meta' | 'front' | 'other'; zone?: string | undefined }
  | { t: 'subgraph'; zone?: string | undefined; id: string; label: string }
  | { t: 'end'; zone?: string | undefined; id: string }
  | { t: 'direction'; zone?: string | undefined }
  | { t: 'chain'; zone?: string | undefined; tokens: NodeToken[]; links: ChainLink[] }
  | { t: 'classDef'; zone?: string | undefined; names: string[] }
  | { t: 'class'; zone?: string | undefined; ids: string[]; name: string }
  | { t: 'linkStyle'; zone?: string | undefined }
  | { t: 'bad'; zone?: string | undefined };

export type TextNode = {
  id: string;
  label: string;
  bracket: Bracket;
  zone?: string | undefined;
  hue?: Hue | undefined;
};
export type TextEdge = { from: string; to: string; label: string; kind: ArrowKind };
export type TextZone = { id: string; label: string; parent?: string | undefined };

export type Problem = { line: number; text: string };

export type Parsed = {
  lines: Line[];
  raw: string[];
  nodes: Map<string, TextNode>;
  edges: TextEdge[];
  zones: TextZone[];
  title?: string | undefined;
  problems: Problem[];
};

// Entity codes are Mermaid's way of writing what would end a label.
export function decodeLabel(raw: string): string {
  const text = raw
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/#(quot|amp|lt|gt|nbsp);/g, (_, name: string) =>
      name === 'quot'
        ? '"'
        : name === 'amp'
          ? '&'
          : name === 'lt'
            ? '<'
            : name === 'gt'
              ? '>'
              : ' ',
    )
    .replace(/#(\d{1,6});/g, (all, code: string) => {
      const n = Number(code);
      return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : all;
    });
  return clean(text, LIMITS.label);
}

const unquoted = (s: string): string => {
  const t = s.trim();
  return t.length > 1 && t.startsWith('"') && t.endsWith('"') ? t.slice(1, -1) : t;
};

const ID = /^[A-Za-z0-9_\u00c0-\u024f]+/;

type Fail = { why: string };
const isFail = (v: object): v is Fail => 'why' in v;

function readToken(line: string, at: number): NodeToken | Fail {
  const found = ID.exec(line.slice(at));
  if (!found) return { why: say('esperaba el nombre de una caja', 'expected the name of a box') };
  const id = found[0];
  let end = at + id.length;
  const token: NodeToken = { id, start: at, end };
  if (line.startsWith('@{', end))
    return {
      why: say(
        'la forma escrita con @ todavía no se entiende aquí',
        'a shape written with @ is not understood here yet',
      ),
    };
  for (const [open, close, bracket] of BRACKETS) {
    if (!line.startsWith(open, end)) continue;
    let from = end + open.length;
    while (line[from] === ' ') from++;
    let stop: number;
    let label: string;
    if (line[from] === '"') {
      const quote = line.indexOf('"', from + 1);
      if (quote < 0)
        return { why: say('falta cerrar las comillas', 'a quotation mark is not closed') };
      label = line.slice(from + 1, quote);
      stop = quote + 1;
      while (line[stop] === ' ') stop++;
      if (!line.startsWith(close, stop)) {
        // Another closing of the same opening (`[/a/]` and `[/a\]`) is tried next.
        continue;
      }
    } else {
      stop = line.indexOf(close, from);
      if (stop < 0) continue;
      label = line.slice(end + open.length, stop);
      if (/[[\](){}]/.test(label) && bracket !== 'para') continue;
    }
    token.bracket = bracket;
    token.label = decodeLabel(label);
    end = stop + close.length;
    break;
  }
  if (!token.bracket && /^[[({>]/.test(line.slice(end)))
    return {
      why: say(`falta cerrar el ${line[end]} de ${id}`, `the ${line[end]} of ${id} is not closed`),
    };
  const cls = /^:::([\w-]+)/.exec(line.slice(end));
  if (cls) {
    token.classes = cls[1];
    end += cls[0].length;
  }
  token.end = end;
  return token;
}

// An arrow with its words, in any of the ways Mermaid writes them.
const WORDED = [
  /^<?--(?![->ox.])\s*(.+?)\s*(-{2,}>|-{3,}|--[ox](?![A-Za-z0-9_]))/,
  /^<?==(?![=>])\s*(.+?)\s*(={2,}>|={3,})/,
  /^<?-\.(?![-.])\s*(.+?)\s*(\.+->|\.+-)/,
];
const PLAIN = /^<?(-\.+->|-\.+-|={2,}>|={3,}|-{2,}>|-{3,}|--[ox](?![A-Za-z0-9_])|~~~)/;

function readArrow(line: string, at: number) {
  const rest = line.slice(at);
  let text = '';
  let arrow: string;
  let length: number;
  const plain = PLAIN.exec(rest);
  if (plain) {
    arrow = plain[1] as string;
    length = plain[0].length;
    const piped = /^\s*\|\s*("[^"]*"|[^|]*?)\s*\|/.exec(rest.slice(length));
    if (piped) {
      text = piped[1] as string;
      length += piped[0].length;
    } else if (/^\s*\|/.test(rest.slice(length)))
      return { why: say('falta cerrar el texto con |', 'the text needs a closing |') };
  } else {
    const worded = WORDED.map((r) => r.exec(rest)).find(Boolean);
    if (!worded) return undefined;
    text = worded[1] as string;
    const open = rest.startsWith('<') ? rest.slice(1) : rest;
    arrow = (open.startsWith('==') ? '==' : open.startsWith('-.') ? '-.' : '--') + worded[2];
    length = worded[0].length;
  }
  const kind: ArrowKind = {
    dashed: arrow.includes('.'),
    thick: arrow.includes('='),
    headless: !/[>ox]$/.test(arrow),
  };
  return { end: at + length, label: decodeLabel(unquoted(text)), kind };
}

function readChain(line: string): { tokens: NodeToken[]; links: ChainLink[] } | Fail {
  const tokens: NodeToken[] = [];
  const links: ChainLink[] = [];
  let at = 0;
  const skip = () => {
    while (line[at] === ' ' || line[at] === '\t') at++;
  };
  const group = (): NodeToken[] | Fail => {
    const out: NodeToken[] = [];
    for (;;) {
      skip();
      const token = readToken(line, at);
      if (isFail(token)) return token;
      out.push(token);
      tokens.push(token);
      at = token.end;
      skip();
      if (line[at] !== '&') return out;
      at++;
    }
  };
  skip();
  while (at < line.length) {
    let left = group();
    if (!Array.isArray(left)) return left;
    for (;;) {
      skip();
      if (at >= line.length) break;
      if (line[at] === ';') {
        at++;
        break;
      }
      const start = at;
      const arrow = readArrow(line, at);
      if (!arrow) {
        const rest = clean(line.slice(at), 30);
        return { why: say(`no entiendo «${rest}»`, `cannot read “${rest}”`) };
      }
      if ('why' in arrow) return arrow as Fail;
      at = arrow.end;
      skip();
      if (at >= line.length)
        return {
          why: say('falta la caja a la que apunta la flecha', 'the arrow points at no box'),
        };
      const right = group();
      if (!Array.isArray(right)) return right;
      for (const from of left)
        for (const to of right)
          links.push({
            from,
            to,
            start,
            end: arrow.end,
            label: arrow.label ?? '',
            kind: arrow.kind as ArrowKind,
          });
      left = right;
    }
    skip();
  }
  return { tokens, links };
}

const HEADER = /^\s*(?:flowchart|graph)(?:\s+(?:LR|RL|TD|TB|BT))?\s*;?\s*$/;
export const META = /^\s*%%\s*otea(?:\.[a-z]+)?\s/;

export function readMermaid(source: string): Parsed {
  const raw = source.replace(/\r\n?/g, '\n').split('\n');
  const lines: Line[] = [];
  const nodes = new Map<string, TextNode & { named?: boolean }>();
  const edges: TextEdge[] = [];
  const zones: TextZone[] = [];
  const problems: Problem[] = [];
  const within: string[] = [];
  const classes = new Map<string, string>();
  let header = false;
  let front = false;
  let title: string | undefined;
  const bad = (i: number, text: string) => {
    if (problems.length < 20) problems.push({ line: i + 1, text });
    lines.push({ t: 'bad', zone: within.at(-1) });
  };

  if (source.length > LIMITS.bytes)
    return {
      lines: [],
      raw: [],
      nodes,
      edges,
      zones,
      problems: [{ line: 1, text: say('el texto es demasiado largo', 'the text is too long') }],
    };

  for (const [i, text] of raw.entries()) {
    const line = text.trim();
    const zone = within.at(-1);
    if (front) {
      if (line === '---') front = false;
      else if (line.startsWith('title:')) title = clean(unquoted(line.slice(6)), LIMITS.label);
      lines.push({ t: 'front' });
      continue;
    }
    if (line === '') {
      lines.push({ t: 'blank', zone });
      continue;
    }
    if (line === '---' && !header) {
      front = true;
      lines.push({ t: 'front' });
      continue;
    }
    if (line.startsWith('%%')) {
      lines.push({ t: META.test(text) ? 'meta' : 'comment', zone });
      continue;
    }
    if (!header) {
      if (!HEADER.test(text)) {
        bad(
          i,
          say(
            'la primera línea tiene que decir «flowchart LR» (o TD, RL, BT)',
            'the first line has to say “flowchart LR” (or TD, RL, BT)',
          ),
        );
        // Read the rest anyway, as a flowchart.
        header = true;
        continue;
      }
      header = true;
      lines.push({ t: 'header' });
      continue;
    }
    const sub = /^subgraph\b\s*(.*?)\s*;?$/.exec(line);
    if (sub) {
      const rest = sub[1] ?? '';
      const named = /^([A-Za-z0-9_\u00c0-\u024f-]+)\s*\[(.*)\]$/.exec(rest);
      const label = decodeLabel(unquoted(named?.[2] ?? rest));
      let id = named?.[1] ?? label.replace(/[^A-Za-z0-9_\u00c0-\u024f]+/g, '_');
      const stem = say('zona', 'zone');
      for (let n = 1; !id; n++) if (!zones.some((z) => z.id === `${stem}${n}`)) id = `${stem}${n}`;
      if (!zones.some((z) => z.id === id))
        zones.push({
          id,
          label: label || id,
          ...(zone && zone !== id ? { parent: zone } : {}),
        });
      lines.push({ t: 'subgraph', zone, id, label: label || id });
      within.push(id);
      continue;
    }
    if (/^end\s*;?$/.test(line)) {
      const id = within.pop();
      if (id === undefined)
        bad(i, say('este «end» no cierra ningún subgraph', 'this “end” closes no subgraph'));
      else lines.push({ t: 'end', zone: within.at(-1), id });
      continue;
    }
    if (/^direction\s+(LR|RL|TD|TB|BT)\s*;?$/.test(line)) {
      lines.push({ t: 'direction', zone });
      continue;
    }
    const def = /^classDef\s+([\w,-]+)\s+/.exec(line);
    if (def) {
      lines.push({ t: 'classDef', zone, names: (def[1] as string).split(',') });
      continue;
    }
    const cls = /^class\s+([\w\u00c0-\u024f]+(?:\s*,\s*[\w\u00c0-\u024f]+)*)\s+([\w-]+)\s*;?$/.exec(
      line,
    );
    if (cls) {
      const ids = (cls[1] as string).split(',').map((s) => s.trim());
      for (const id of ids) classes.set(id, cls[2] as string);
      lines.push({ t: 'class', zone, ids, name: cls[2] as string });
      continue;
    }
    if (/^linkStyle\s/.test(line)) {
      lines.push({ t: 'linkStyle', zone });
      continue;
    }
    if (/^(?:style|click|accTitle|accDescr)\b/.test(line)) {
      lines.push({ t: 'other', zone });
      continue;
    }
    const chain = readChain(text);
    if (isFail(chain)) {
      bad(i, chain.why);
      continue;
    }
    lines.push({ t: 'chain', zone, ...chain });
    for (const token of chain.tokens) {
      const known = nodes.get(token.id);
      const node = known ?? { id: token.id, label: token.id, bracket: 'rect' as Bracket };
      // A node belongs to the first subgraph a line inside it names it in.
      if (node.zone === undefined && zone !== undefined) node.zone = zone;
      if (token.bracket) {
        node.bracket = token.bracket;
        node.label = token.label || token.id;
      }
      if (token.classes) classes.set(token.id, token.classes);
      nodes.set(token.id, node);
    }
    for (const link of chain.links)
      edges.push({ from: link.from.id, to: link.to.id, label: link.label, kind: link.kind });
    if (nodes.size > LIMITS.nodes || edges.length > LIMITS.edges || zones.length > LIMITS.zones) {
      problems.push({
        line: i + 1,
        text: say('el diagrama es demasiado grande', 'the diagram is too large'),
      });
      break;
    }
  }
  // An arrow to a subgraph is an arrow to a zone, which this drawing does not have.
  for (const zone of zones) {
    if (!nodes.has(zone.id)) continue;
    const at = lines.findIndex(
      (l) => l.t === 'chain' && l.tokens.some((token) => token.id === zone.id),
    );
    problems.push({
      line: at + 1,
      text: say(
        `«${clean(zone.id, 30)}» es un subgraph: aquí las flechas van de caja a caja`,
        `“${clean(zone.id, 30)}” is a subgraph: here arrows go from box to box`,
      ),
    });
  }
  if (within.length)
    problems.push({
      line: raw.length,
      text: say('falta un «end» para cerrar el subgraph', 'an “end” is missing for a subgraph'),
    });
  if (!header) problems.push({ line: 1, text: say('el texto está vacío', 'the text is empty') });
  for (const [id, name] of classes) {
    const node = nodes.get(id);
    if (node && (HUES as readonly string[]).includes(name)) node.hue = name as Hue;
  }
  return { lines, raw, nodes, edges, zones, title, problems };
}

export const looksLikeMermaid = (text: string): boolean =>
  /^\s*(?:---[\s\S]*?\n---\s*\n)?(?:\s*%%[^\n]*\n)*\s*(?:flowchart|graph)\b/.test(text);
