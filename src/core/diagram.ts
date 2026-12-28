// The diagrams agents hand in, in two forms read into one model. Otea's own (`*.diagram.json`,
// format 1: zones, nodes and edges with ids the agent keeps between rounds) and Mermaid, without
// running Mermaid: a strict subset of a flowchart (`flowchart` or `graph`, LR/RL/TD/TB/BT,
// `id[label]`-style nodes, `-->`-style edges with an optional `|label|`, `subgraph` blocks as zones)
// and of a `sequenceDiagram` (core/diagram-sequence.ts). Nothing in a file is run or read as HTML. A
// Mermaid file outside the subset does not parse: the module shows its source and the line that
// stopped the parser. A `.diagram.json` that does not read is refused when attached. The diagram
// module (ui/src/diagram.ts) lays out what `parseDiagram` returns. Every text of a file is an
// agent's: it is kept on one line, and quoted where it is read in a sentence.

import {
  type FormPart,
  type Frame,
  formChanges,
  framesOf,
  messageLines,
  type OtherView,
  rowLines,
  type SeqNote,
  type StoryStep,
  storyLines,
  storyOf,
  VIEWS,
} from './diagram-forms.ts';
import { DIAGRAM_LIMITS } from './diagram-limits.ts';
import {
  type BoxShape,
  HUES,
  type Hue,
  ICONS,
  type IconName,
  LINES,
  type Line,
  RESERVED_COLOURS,
  SHAPES,
} from './diagram-look.ts';
import {
  type Entry,
  entriesOf,
  fail,
  idOf,
  isEntry,
  optional,
  textOf,
  Unreadable,
} from './diagram-read.ts';
import { parseSequence, SEQUENCE_HEADER, type SequenceExtras } from './diagram-sequence.ts';
import { type AnyPlace, boxNamed, type EdgeStyle } from './note-place.ts';
import { oneLine, quoteAgent } from './quote.ts';

export {
  FRAME_KINDS,
  type Frame,
  type FrameKind,
  type SeqNote,
  type StoryStep,
  VIEWS,
  type View,
} from './diagram-forms.ts';
export { DIAGRAM_LIMITS } from './diagram-limits.ts';

export type Direction = 'LR' | 'RL' | 'TD' | 'BT';

export type DiagramNode = {
  id: string;
  // The label's first part, and what follows its first " · " as a second, quieter line.
  title: string;
  sub?: string;
  shape: 'box' | 'round' | 'diamond';
  // The subgraph it stands in.
  zone?: string;
  // Declared as `actor` in a sequence.
  actor?: true;
};

// `headless`: written with no arrowhead (`---`, `-.-`).
export type DiagramEdge = {
  from: string;
  to: string;
  label?: string;
  dashed: boolean;
  headless?: true;
  // A sequence's `-x` (lost) and `-)` (open arrowhead).
  end?: 'cross' | 'open';
};

export type DocZone = { id: string; label: string; parent?: string; color?: Hue };

export type Diagram = {
  direction: Direction;
  nodes: DiagramNode[];
  edges: DiagramEdge[];
  zones?: DocZone[];
  // What a sequence has besides its participants and messages.
  sequence?: SequenceExtras;
};

// A failure says why as data (`why`, and `at`, the text it stopped at) for the page to word in its
// language; `message` is the English the CLI and agents read.
export type ParseFailure = 'header' | 'unread' | 'edge' | 'edgeEnd' | 'empty' | 'limit';

export type Parsed =
  | { ok: true; diagram: Diagram }
  | { ok: false; line: number; message: string; why: ParseFailure; at?: string };

const HEADER = /^(?:flowchart|graph)\s+(LR|RL|TD|TB|BT)\s*;?$/;
const IGNORED = /^(?:classDef|class|style|linkStyle|click|subgraph|end|direction)\b/;
const NODE =
  /^([A-Za-z0-9_]+)(?:(\[\[|\[\(|\(\(|\(\[|\[|\(|\{)(.*?)(\]\]|\)\]|\)\)|\]\)|\]|\)|\}))?(?::::[\w-]+)?/;
const EDGE = /^(-\.->|==>|-->|---|-\.-|--\s+([^-][^>]*?)\s+-->)(?:\|([^|]*)\|)?/;

function labelOf(raw: string): { title: string; sub?: string } {
  const text = oneLine(oneLine(raw).replace(/^"(.*)"$/, '$1'));
  const split = text.indexOf(' · ');
  if (split < 0) return { title: text };
  return { title: text.slice(0, split).trim(), sub: text.slice(split + 3).trim() };
}

const shapeOf = (open: string | undefined): DiagramNode['shape'] =>
  open === '{' ? 'diamond' : open === '(' || open === '((' || open === '([' ? 'round' : 'box';

const SUBGRAPH = /^subgraph\b\s*(.*)$/;
const SUBGRAPH_NAMED = /^([A-Za-z0-9_]+)\s*\[(.*)\]$/;

// `subgraph id[Label]`, or `subgraph A title`, whose id is the title with what an id cannot hold
// taken out. An untitled one takes the first free `zone1`, `zone2`..., which no other line moves.
// Never a failure: a subgraph line was always accepted.
function zoneOfLine(rest: string, taken: ReadonlyMap<string, DocZone>): DocZone {
  const named = SUBGRAPH_NAMED.exec(rest);
  const said = oneLine(oneLine(named?.[2] ?? rest).replace(/^"(.*)"$/, '$1'));
  let id = named?.[1] ?? said.replace(/[^\p{L}\p{N}_]+/gu, '_');
  for (let n = 1; id === ''; n++) if (!taken.has(`zone${n}`)) id = `zone${n}`;
  return { id, label: said || id };
}

// The one reading of a diagram file's text, for whatever draws it.
export function parseDiagram(source: string): Parsed {
  if (source.trimStart().startsWith('{')) {
    const json = readDiagramJson(source);
    if (json.ok) return { ok: true, diagram: drawnOf(json.doc) };
  }
  return parseMermaid(source);
}

const isTooLarge = (source: string): boolean =>
  source.length > DIAGRAM_LIMITS.bytes ||
  new TextEncoder().encode(source).length > DIAGRAM_LIMITS.bytes;

const tooLarge = (line: number, over: string): Parsed => ({
  ok: false,
  line,
  message: `${over}, so it is not read as a diagram`,
  why: 'limit',
});

function parseMermaid(source: string): Parsed {
  // Past the limits of a diagram (the same as Otea's own format) the file is not read: before
  // anything is split or matched.
  if (isTooLarge(source)) return tooLarge(1, `it is over ${DIAGRAM_LIMITS.bytes / 1024} KB`);
  const lines = source.split(/\r?\n/);
  const first = lines.findIndex((raw) => {
    const line = raw.trim();
    return line !== '' && !line.startsWith('%%');
  });
  if (SEQUENCE_HEADER.test((lines[first] ?? '').trim())) return parseSequence(lines, first);
  const nodes = new Map<string, DiagramNode>();
  const edges: DiagramEdge[] = [];
  const zones = new Map<string, DocZone>();
  const within: string[] = [];
  let direction: Direction | undefined;
  const fail = (line: number, message: string, why: ParseFailure, at?: string): Parsed => ({
    ok: false,
    line,
    message: oneLine(message),
    why,
    ...(at === undefined ? {} : { at: oneLine(at) }),
  });
  const over = () =>
    nodes.size > DIAGRAM_LIMITS.nodes
      ? `it has more than ${DIAGRAM_LIMITS.nodes} boxes`
      : edges.length > DIAGRAM_LIMITS.edges
        ? `it has more than ${DIAGRAM_LIMITS.edges} connections`
        : zones.size > DIAGRAM_LIMITS.zones
          ? `it has more than ${DIAGRAM_LIMITS.zones} zones`
          : within.length > DIAGRAM_LIMITS.depth
            ? `it has more than ${DIAGRAM_LIMITS.depth} zones inside one another`
            : undefined;
  const node = (id: string, open?: string, label?: string) => {
    const known = nodes.get(id);
    // A node belongs to the first subgraph a line inside it names it in.
    const zone = known?.zone ?? within.at(-1);
    const placed = zone === undefined ? {} : { zone };
    if (known && label === undefined) {
      Object.assign(known, placed);
      return;
    }
    nodes.set(id, {
      id,
      ...labelOf(label ?? known?.title ?? id),
      shape: shapeOf(open),
      ...placed,
    });
  };
  for (const [index, raw] of lines.entries()) {
    const line = raw.trim().replace(/;$/, '');
    if (line === '' || line.startsWith('%%')) continue;
    if (direction === undefined) {
      const header = HEADER.exec(line);
      if (!header)
        return fail(index + 1, 'expected "flowchart LR" (or TD, RL, BT) first', 'header');
      const named = header[1] === 'TB' ? 'TD' : header[1];
      direction = named as Direction;
      continue;
    }
    const block = SUBGRAPH.exec(line);
    if (block) {
      const zone = zoneOfLine(block[1] ?? '', zones);
      const parent = within.at(-1);
      if (!zones.has(zone.id))
        zones.set(zone.id, {
          ...zone,
          ...(parent === undefined || parent === zone.id ? {} : { parent }),
        });
      within.push(zone.id);
      const past = over();
      if (past) return tooLarge(index + 1, past);
      continue;
    }
    if (/^end\s*;?\s*(?:%%.*)?$/.test(line)) {
      within.pop();
      continue;
    }
    if (IGNORED.test(line)) continue;
    let rest = line;
    let previous: string | undefined;
    let pending: Omit<DiagramEdge, 'from' | 'to'> | undefined;
    while (rest !== '') {
      const found = NODE.exec(rest);
      if (!found) return fail(index + 1, `cannot read "${rest}"`, 'unread', rest);
      const [whole, id = '', open, label] = found;
      node(id, open, label);
      if (previous !== undefined && pending) edges.push({ from: previous, to: id, ...pending });
      previous = id;
      pending = undefined;
      rest = rest.slice(whole.length).trim();
      if (rest === '') break;
      const edge = EDGE.exec(rest);
      if (!edge)
        return fail(index + 1, `expected an edge such as --> before "${rest}"`, 'edge', rest);
      const [arrow, kind = '', inline, piped] = edge;
      const text = oneLine(piped ?? inline ?? '');
      pending = {
        dashed: kind.startsWith('-.'),
        ...(text ? { label: text } : {}),
        ...(kind === '---' || kind === '-.-' ? { headless: true as const } : {}),
      };
      rest = rest.slice(arrow.length).trim();
      if (rest === '') return fail(index + 1, 'an edge needs a node after it', 'edgeEnd');
    }
    const past = over();
    if (past) return tooLarge(index + 1, past);
  }
  if (direction === undefined) return fail(1, 'the file is empty', 'empty');
  return {
    ok: true,
    diagram: {
      direction,
      nodes: [...nodes.values()],
      edges,
      ...(zones.size === 0 ? {} : { zones: [...zones.values()] }),
    },
  };
}

// --- Otea's format ------------------------------------------------------------------------------

export const DIAGRAM_SUFFIX = '.diagram.json';

export const isDiagramJson = (filename: string): boolean =>
  filename.toLowerCase().endsWith(DIAGRAM_SUFFIX);

// The format in one line, said with a refusal.
export const DIAGRAM_FORMAT =
  '{"format": 1, "title"?, "view"?: "flow"|"map"|"sequence"|"timeline"|"compare", "why"?, "zones"?: [{"id", "label", "parent"?, "color"?}], "nodes": [{"id", "label", "kind"?, "zone"?, "status"?, "description"?, "files"?, "shape"?, "color"?, "icon"?, "image"?, "when"?, "row"?}], "edges"?: [{"id", "from", "to", "label"?, "style"?: "sync"|"async"|"secret", "color"?, "line"?: "solid"|"dashed"|"dotted"}], "frames"?: [{"id", "label"?, "kind": "loop"|"either"|"optional"|"together", "from", "to", "branches"?: [{"from", "label"?}]}], "story"?: [{"id", "say", "nodes"?, "edges"?, "carries"?, "becomes"?}]}';

// The names a look may have, for an agent to read with a refusal or a fallback.
export const LOOK_NAMES = `shape: ${SHAPES.join(', ')}; color: ${HUES.join(', ')} (green and red are for a drawing that compares nothing: beside a previous version they mean added and removed, and a box given one is drawn plain there; blue is the person's, not a colour here); icon: ${ICONS.join(', ')}; line: ${LINES.join(', ')}; view: ${VIEWS.join(', ')}`;

export type DocNode = {
  id: string;
  label: string;
  kind?: string;
  zone?: string;
  status?: string;
  description?: string;
  files?: string[];
  // How the file asks it to look. The person's own choice on the canvas wins over these, and no
  // change of them counts as a change between rounds; except the shape of a Mermaid node, which is
  // part of what it draws (`( )` rounded, `{ }` a decision).
  shape?: BoxShape;
  color?: Hue;
  icon?: IconName;
  // The file name of a picture attached to the same item: a look, like the shape.
  image?: string;
  // A timeline's moment, and what a comparison's box answers (its zone is the option).
  when?: string;
  row?: string;
};

export type DocEdge = {
  id: string;
  from: string;
  to: string;
  label?: string;
  style?: EdgeStyle;
  color?: Hue;
  line?: Line;
  // Mermaid's: a line with no arrowhead, one that ends in a cross or in an open head.
  arrow?: 'none' | 'cross' | 'open';
};

// `from`: read from Mermaid, whose arrows have no id of their own (see `docOfMermaid`).
export type DiagramDoc = {
  format: 1;
  title?: string;
  zones: DocZone[];
  nodes: DocNode[];
  edges: DocEdge[];
  from?: 'mermaid';
  // Looks the file names that Otea does not have, each drawn as if it said nothing.
  looksDropped?: string[];
  // The form, when it is not a flow, and why it was chosen (the agent's words).
  view?: OtherView;
  why?: string;
  frames?: Frame[];
  story?: StoryStep[];
  // A Mermaid sequence's notes; Otea's format has none.
  notes?: SeqNote[];
};

export type DocRead = { ok: true; doc: DiagramDoc } | { ok: false; why: string };

// As `textOf`, keeping the lines apart: a box's description says one detail per line.
function linesOf(entry: Entry, key: string, at: string, max: number): string | undefined {
  textOf(entry, key, at, max);
  const value = entry[key];
  if (typeof value !== 'string') return undefined;
  return value.split(/\r?\n/).map(oneLine).filter(Boolean).join('\n') || undefined;
}

// A picture by its name among the item's files, never a way to another file or place. A drawing in
// the conversation has no item: whatever it names is kept as said, and the page draws it only when
// it is a path inside the project.
function imageOf(entry: Entry, at: string, said: boolean): string | undefined {
  const name = textOf(entry, 'image', at, said ? DIAGRAM_LIMITS.description : DIAGRAM_LIMITS.name);
  if (!said && name !== undefined && (/[\\/:]/.test(name) || name.includes('..')))
    fail(`${at}: "image" is the file name of a picture attached to this item, not a path or a URL`);
  return name;
}

// A look by its name from a closed list: another is never a reason to refuse the file, it is left
// out and said.
function lookOf<T extends string>(
  entry: Entry,
  key: string,
  list: readonly T[],
  at: string,
  dropped: string[],
): T | undefined {
  const value = entry[key];
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value === 'string' && (list as readonly string[]).includes(value)) return value as T;
  const said = typeof value === 'string' ? quoteAgent(value, 24) : 'a value that is no name';
  const taken = key === 'color' && (RESERVED_COLOURS as readonly unknown[]).includes(value);
  dropped.push(`${at}: ${key} ${said}${taken ? ' (reserved)' : ''}`);
  return undefined;
}

function zonesOf(raw: Entry, dropped: string[]): DocZone[] {
  const seen = new Set<string>();
  const zones = entriesOf(raw, 'zones', 'zone', DIAGRAM_LIMITS.zones).map((entry, at) => {
    const id = idOf(entry, 'zone', at, seen);
    return {
      id,
      label: textOf(entry, 'label', `zone ${id}`, DIAGRAM_LIMITS.label) ?? id,
      ...optional('parent', textOf(entry, 'parent', `zone ${id}`, DIAGRAM_LIMITS.id)),
      ...optional('color', lookOf(entry, 'color', HUES, `zone ${id}`, dropped)),
    };
  });
  const byId = new Map(zones.map((zone) => [zone.id, zone]));
  for (const zone of zones) {
    if (zone.parent !== undefined && !byId.has(zone.parent))
      fail(`zone ${zone.id}: parent ${zone.parent} does not exist`);
  }
  for (const zone of zones) {
    const path = [zone.id];
    for (let up = zone.parent; up !== undefined; up = byId.get(up)?.parent) {
      if (path.includes(up))
        fail(`zone ${zone.id}: its parents go in a circle (${[...path, up].join(' -> ')})`);
      path.push(up);
    }
    if (path.length > DIAGRAM_LIMITS.depth)
      fail(`zone ${zone.id}: at most ${DIAGRAM_LIMITS.depth} zones inside one another`);
  }
  return zones;
}

function filesOf(entry: Entry, at: string): string[] | undefined {
  const { files } = entry;
  if (files === undefined || files === null) return undefined;
  if (!Array.isArray(files) || !files.every((file) => typeof file === 'string'))
    fail(`${at}: "files" must be a list of paths`);
  if (files.length > DIAGRAM_LIMITS.files)
    fail(`${at}: at most ${DIAGRAM_LIMITS.files} files a node`);
  if (files.some((file) => file.length > DIAGRAM_LIMITS.path))
    fail(`${at}: a path in "files" is over ${DIAGRAM_LIMITS.path} characters`);
  return files.length === 0 ? undefined : files.map(oneLine);
}

// The version a file says it is, in a few words: never the value written out, which may be of any
// size or depth.
function versionSaid(format: unknown): string {
  if (typeof format === 'string') return quoteAgent(format, 40);
  if (Array.isArray(format)) return 'a list';
  return isEntry(format) ? 'an object' : String(format);
}

function docOf(raw: Entry, said: boolean): DiagramDoc {
  if (raw.format === undefined) fail('it has no "format": 1');
  if (raw.format !== 1)
    fail(`format ${versionSaid(raw.format)} is not one Otea reads: it reads format 1`);
  const title = textOf(raw, 'title', 'the diagram', DIAGRAM_LIMITS.label);
  const dropped: string[] = [];
  // A form Otea does not have is drawn as a flow, and said first. `map`, the guide's name for boxes
  // with no arrows, is that flow and nothing to say.
  const view = raw.view === 'map' ? 'flow' : VIEWS.find((each) => each === raw.view);
  if (view === undefined && raw.view !== undefined && raw.view !== null && raw.view !== '') {
    const said =
      typeof raw.view === 'string' ? quoteAgent(raw.view, 24) : 'a value that is no name';
    dropped.push(`view ${said} (drawn as flow)`);
  }
  const zones = zonesOf(raw, dropped);
  const zoneIds = new Set(zones.map(({ id }) => id));
  const nodeIds = new Set<string>();
  const nodes = entriesOf(raw, 'nodes', 'node', DIAGRAM_LIMITS.nodes).map((entry, at): DocNode => {
    const id = idOf(entry, 'node', at, nodeIds);
    const where = `node ${id}`;
    const zone = textOf(entry, 'zone', where, DIAGRAM_LIMITS.id);
    if (zone !== undefined && !zoneIds.has(zone)) fail(`${where}: zone ${zone} does not exist`);
    return {
      id,
      label: textOf(entry, 'label', where, DIAGRAM_LIMITS.label) ?? id,
      ...optional('kind', textOf(entry, 'kind', where, DIAGRAM_LIMITS.word)),
      ...optional('zone', zone),
      ...optional('status', textOf(entry, 'status', where, DIAGRAM_LIMITS.word)),
      ...optional('description', linesOf(entry, 'description', where, DIAGRAM_LIMITS.description)),
      ...optional('files', filesOf(entry, where)),
      ...optional('shape', lookOf(entry, 'shape', SHAPES, where, dropped)),
      ...optional('color', lookOf(entry, 'color', HUES, where, dropped)),
      ...optional('icon', lookOf(entry, 'icon', ICONS, where, dropped)),
      ...optional('image', imageOf(entry, where, said)),
      ...optional('when', textOf(entry, 'when', where, DIAGRAM_LIMITS.word)),
      ...optional('row', textOf(entry, 'row', where, DIAGRAM_LIMITS.label)),
    };
  });
  if (nodes.length === 0) fail('it has no boxes ("nodes")');
  const edgeIds = new Set<string>();
  const edges = entriesOf(raw, 'edges', 'edge', DIAGRAM_LIMITS.edges).map((entry, at): DocEdge => {
    const id = idOf(entry, 'edge', at, edgeIds);
    const where = `edge ${id}`;
    const end = (key: 'from' | 'to'): string => {
      const named = textOf(entry, key, where, DIAGRAM_LIMITS.id);
      if (named === undefined) fail(`${where}: it needs "from" and "to"`);
      if (!nodeIds.has(named)) fail(`${where}: "${key}" names ${named}, which is no node`);
      return named;
    };
    const { style } = entry;
    return {
      id,
      from: end('from'),
      to: end('to'),
      ...optional('label', textOf(entry, 'label', where, DIAGRAM_LIMITS.label)),
      // A style Otea does not know is drawn as a plain arrow.
      ...(style === 'sync' || style === 'async' || style === 'secret' ? { style } : {}),
      ...optional('color', lookOf(entry, 'color', HUES, where, dropped)),
      ...optional('line', lookOf(entry, 'line', LINES, where, dropped)),
    };
  });
  return {
    format: 1,
    ...optional('title', title),
    zones,
    nodes,
    edges,
    ...(view === undefined || view === 'flow' ? {} : { view }),
    ...optional('why', textOf(raw, 'why', 'the diagram', DIAGRAM_LIMITS.sentence)),
    ...optional('frames', framesOf(raw, edges)),
    ...optional('story', storyOf(raw, nodeIds, edgeIds)),
    ...(dropped.length ? { looksDropped: dropped.slice(0, 20) } : {}),
  };
}

// The model of a `.diagram.json`, or why it is none, with where. Fields it does not know are left
// alone and never a reason to refuse.
export function readDiagramJson(text: string, { said = false } = {}): DocRead {
  try {
    if (isTooLarge(text))
      fail(`it is over ${DIAGRAM_LIMITS.bytes / 1024} KB, more than Otea reads of a diagram`);
    let raw: unknown;
    try {
      raw = JSON.parse(text.replace(/^\uFEFF/, ''));
    } catch (error) {
      fail(`it is not valid JSON (${oneLine((error as Error).message)})`);
    }
    if (!isEntry(raw)) fail('it must be a JSON object');
    return { ok: true, doc: docOf(raw, said) };
  } catch (error) {
    if (error instanceof Unreadable) return { ok: false, why: error.message };
    throw error;
  }
}

// Mermaid as the same model. Its ids are its names; its arrows have none, so each takes `from->to`,
// and `from->to#2` for the next between the same two, in the order the file has them.
export function docOfMermaid(diagram: Diagram): DiagramDoc {
  const between = new Map<string, number>();
  const edges = diagram.edges.map(({ from, to, label, dashed, headless, end }): DocEdge => {
    const key = `${from}->${to}`;
    const nth = (between.get(key) ?? 0) + 1;
    between.set(key, nth);
    return {
      id: nth === 1 ? key : `${key}#${nth}`,
      from,
      to,
      ...optional('label', label),
      ...(dashed ? { style: 'async' as const } : {}),
      ...(headless ? { arrow: 'none' as const } : end ? { arrow: end } : {}),
    };
  });
  const { sequence } = diagram;
  const at = (place: number) => edges[place]?.id ?? '';
  const frames = sequence?.frames.map(
    ({ kind, label, from, to, branches }, n): Frame => ({
      id: `f${n + 1}`,
      ...optional('label', label),
      kind,
      from: at(from),
      to: at(to),
      ...(branches.length
        ? { branches: branches.map((each) => ({ ...each, from: at(each.from) })) }
        : {}),
    }),
  );
  const notes = sequence?.notes.map(
    ({ text, over, after, frame, branch }): SeqNote => ({
      text,
      over,
      ...(after === undefined ? {} : { after: at(after) }),
      ...(frame === undefined ? {} : { frame: `f${frame + 1}` }),
      ...optional('branch', branch),
    }),
  );
  return {
    format: 1,
    from: 'mermaid',
    zones: diagram.zones ?? [],
    nodes: diagram.nodes.map(({ id, title, sub, zone, shape, actor }) => ({
      id,
      label: title,
      ...optional('description', sub),
      ...optional('zone', zone),
      ...(shape === 'box'
        ? {}
        : { shape: shape === 'round' ? ('rounded' as const) : ('diamond' as const) }),
      ...(actor ? { icon: 'person' as const } : {}),
    })),
    edges,
    ...(sequence ? { view: 'sequence' as const } : {}),
    ...(frames?.length ? { frames } : {}),
    ...(notes?.length ? { notes } : {}),
  };
}

// A diagram file's model, whichever its form: the name says which.
export function readDiagramDoc(source: string, filename: string): DocRead {
  if (isDiagramJson(filename)) return readDiagramJson(source);
  const parsed = parseMermaid(source);
  return parsed.ok
    ? { ok: true, doc: docOfMermaid(parsed.diagram) }
    : { ok: false, why: `line ${parsed.line}: ${parsed.message}` };
}

// A zone's name with those of the zones around it.
function zonePath(zones: readonly DocZone[], id: string): string {
  const path: string[] = [];
  const seen = new Set<string>();
  for (let at: string | undefined = id; at !== undefined && !seen.has(at); ) {
    seen.add(at);
    const zone: DocZone | undefined = zones.find((each) => each.id === at);
    path.unshift(zone?.label ?? at);
    at = zone?.parent;
  }
  return path.join(' / ');
}

// What the diagram module draws of the model: boxes and arrows, each box's zone under its name.
function drawnOf(doc: DiagramDoc): Diagram {
  return {
    direction: 'LR',
    zones: doc.zones,
    nodes: doc.nodes.map(({ id, label, zone }) => ({
      id,
      title: label,
      shape: 'box',
      ...(zone === undefined ? {} : { zone, sub: zonePath(doc.zones, zone) }),
    })),
    edges: doc.edges.map(({ from, to, label, style }) => ({
      from,
      to,
      ...optional('label', label),
      dashed: style === 'async',
    })),
  };
}

// --- As text, for an agent ----------------------------------------------------------------------

const DESCRIPTION_SHOWN = 160;

// A kind, a state or a path as it is when it is one plain word, else quoted: never read as more
// of the line than it is.
const bare = (text: string) =>
  /^[\p{L}\p{N}_./\\@-]+$/u.test(text) ? text : quoteAgent(text, 300);

// The looks a file asks for, as the file names them.
const looksSaid = (of: {
  shape?: string;
  color?: string;
  icon?: string;
  line?: string;
}): string => {
  const said = (['shape', 'color', 'icon', 'line'] as const)
    .flatMap((key) => (of[key] === undefined ? [] : [`${key} ${of[key]}`]))
    .join(', ');
  return said ? ` · ${said}` : '';
};

export function diagramText(doc: DiagramDoc): string[] {
  const zones = doc.zones.map(
    ({ id, label, parent, color }) =>
      `${id} ${quoteAgent(label)}${parent === undefined ? '' : ` in ${parent}`}${looksSaid({ ...(color ? { color } : {}) })}`,
  );
  const nodes = doc.nodes.map((node) => {
    const kind = node.kind === undefined ? '' : ` [${bare(node.kind)}]`;
    const zone = node.zone === undefined ? '' : ` in ${node.zone}`;
    const about =
      node.description === undefined ? '' : `: ${quoteAgent(node.description, DESCRIPTION_SHOWN)}`;
    const status = node.status === undefined ? '' : ` · status: ${bare(node.status)}`;
    const files = node.files === undefined ? '' : ` · files: ${node.files.map(bare).join(', ')}`;
    const when = node.when === undefined ? '' : ` · when: ${quoteAgent(node.when)}`;
    const row = node.row === undefined ? '' : ` · row: ${quoteAgent(node.row)}`;
    const image = node.image === undefined ? '' : ` · picture: ${quoteAgent(node.image)}`;
    return `  ${node.id} ${quoteAgent(node.label)}${kind}${zone}${about}${status}${files}${when}${row}${image}${looksSaid(node)}`;
  });
  const ids = new Set(doc.edges.map(({ id }) => id));
  const edgeLine = ({ id, from, to, label, style, color, line, arrow }: DocEdge) => {
    const said = label === undefined ? '' : ` ${quoteAgent(label)}`;
    const how = style === undefined || style === 'sync' ? '' : ` (${style})`;
    const ends = arrow === 'cross' ? ' (lost)' : '';
    // A Mermaid arrow's id is its two ends, not said twice, but where several join the same two: a
    // note names one of them by it.
    const alone = doc.from === 'mermaid' && !id.includes('#') && !ids.has(`${id}#2`);
    const look = looksSaid({ ...(color ? { color } : {}), ...(line ? { line } : {}) });
    return `${alone ? '' : `${id} `}${from} -> ${to}${said}${how}${ends}${look}`;
  };
  const inOrder = doc.view === 'sequence' || doc.frames !== undefined;
  const edges = inOrder ? messageLines(doc, edgeLine) : doc.edges.map((e) => `  ${edgeLine(e)}`);
  const rows = rowLines(doc);
  return [
    ...(doc.view === undefined ? [] : [`Form: ${doc.view}`]),
    ...(doc.why === undefined ? [] : [`Why this form: ${quoteAgent(doc.why)}`]),
    ...(zones.length === 0 ? [] : [`Zones: ${zones.join('; ')}`]),
    doc.view === 'sequence' ? 'Participants:' : 'Boxes:',
    ...nodes,
    ...(edges.length === 0 ? [] : [inOrder ? 'Messages, in order:' : 'Connections:', ...edges]),
    ...(rows.length === 0 ? [] : ['By row:', ...rows]),
    ...(doc.story ? ['Story:', ...storyLines(doc.story)] : []),
    ...(doc.looksDropped
      ? [
          `Looks Otea does not have, drawn as if not said: ${doc.looksDropped.join('; ')}`,
          `The names it has: ${LOOK_NAMES}`,
        ]
      : []),
  ];
}

// --- What changed between two versions ----------------------------------------------------------

export type DiagramPart = 'zone' | 'box' | 'connection';

export type FieldChange = { field: string; before?: string; after?: string };

export type DiagramChange =
  // `name`: as a sentence says it, quoted.
  | { change: 'added' | 'removed'; what: DiagramPart; id: string; name: string }
  | { change: 'changed'; what: DiagramPart; id: string; fields: FieldChange[] }
  | { change: 'retitled'; before?: string; after?: string }
  | {
      change: 'moved';
      what: 'zone' | 'box';
      id: string;
      name: string;
      from?: string;
      to?: string;
    }
  // How it is told (core/diagram-forms.ts): the form, the place of a message in a sequence or of a
  // step in the story (`move`: `id`, and its places from 1), a frame, a note or a step (`id`, what
  // it says).
  | { change: 'form'; what: FormPart; id?: string; before?: string; after?: string; move?: true };

function fieldsBetween<T>(
  before: T,
  after: T,
  read: Record<string, (of: T) => string | undefined>,
) {
  return Object.entries(read).flatMap(([field, value]): FieldChange[] => {
    const was = value(before);
    const is = value(after);
    return was === is ? [] : [{ field, ...optional('before', was), ...optional('after', is) }];
  });
}

function byId<T extends { id: string }>(list: readonly T[]): Map<string, T> {
  return new Map(list.map((each) => [each.id, each]));
}

// Zones and boxes are the same ones when their ids are.
function partsBetween<T extends { id: string; label: string }>(
  what: 'zone' | 'box',
  before: readonly T[],
  after: readonly T[],
  parent: (of: T) => string | undefined,
  read: Record<string, (of: T) => string | undefined>,
): DiagramChange[] {
  const was = byId(before);
  const is = byId(after);
  const kept = after.flatMap((now) => {
    const then = was.get(now.id);
    return then ? [{ then, now }] : [];
  });
  return [
    ...after
      .filter(({ id }) => !was.has(id))
      .map(({ id, label }) => ({ change: 'added' as const, what, id, name: label })),
    ...before
      .filter(({ id }) => !is.has(id))
      .map(({ id, label }) => ({ change: 'removed' as const, what, id, name: label })),
    // One part, one change: moved as well as changed, its zone is one more thing that changed.
    ...kept.flatMap(({ then, now }): DiagramChange[] => {
      const fields = fieldsBetween(then, now, read);
      const [from, to] = [parent(then), parent(now)];
      if (fields.length === 0) {
        if (from === to) return [];
        const at = { ...optional('from', from), ...optional('to', to) };
        return [{ change: 'moved', what, id: now.id, name: now.label, ...at }];
      }
      if (from !== to)
        fields.push({ field: 'zone', ...optional('before', from), ...optional('after', to) });
      return [{ change: 'changed', what, id: now.id, fields }];
    }),
  ];
}

// The arrows of the two that are the same one, as [before, after]. By id in Otea's format. A Mermaid
// arrow has none: those between the same two boxes are paired by what they say, then in the order
// the file has them. So one turned round or moved to another box reads as removed and added, and of
// several between the same two that all changed their words, the order alone says which is which.
export function pairedEdges(before: DiagramDoc, after: DiagramDoc): Map<DocEdge, DocEdge> {
  const pairs = new Map<DocEdge, DocEdge>();
  if (before.from !== 'mermaid' && after.from !== 'mermaid') {
    const is = byId(after.edges);
    for (const then of before.edges) {
      const now = is.get(then.id);
      if (now) pairs.set(then, now);
    }
    return pairs;
  }
  const taken = new Set<DocEdge>();
  const pair = (same: (then: DocEdge, now: DocEdge) => boolean) => {
    for (const then of before.edges) {
      if (pairs.has(then)) continue;
      const now = after.edges.find(
        (each) =>
          !taken.has(each) && each.from === then.from && each.to === then.to && same(then, each),
      );
      if (!now) continue;
      pairs.set(then, now);
      taken.add(now);
    }
  };
  pair((then, now) => then.label === now.label && then.style === now.style);
  pair(() => true);
  return pairs;
}

const nameIn = (doc: DiagramDoc, id: string) =>
  doc.nodes.find((node) => node.id === id)?.label ?? id;

const edgeName = (doc: DiagramDoc, { from, to, label }: DocEdge) =>
  `${quoteAgent(nameIn(doc, from))} -> ${quoteAgent(nameIn(doc, to))}${label === undefined ? '' : ` ${quoteAgent(label)}`}`;

// What changed from one version of a diagram to the next: zones, boxes and arrows added, removed,
// changed (which fields) and moved to another zone.
export function compareDiagrams(before: DiagramDoc, after: DiagramDoc): DiagramChange[] {
  const pairs = pairedEdges(before, after);
  const kept = new Set(pairs.values());
  // A line gone only because its box went is part of that box's change, not one more.
  const stays = new Set(after.nodes.map((node) => node.id));
  // A JSON file's `shape` is a look and changes nothing; a Mermaid one's is what it draws.
  const drawn = before.from === 'mermaid' && after.from === 'mermaid';
  return [
    ...(before.title === after.title
      ? []
      : [
          {
            change: 'retitled' as const,
            ...optional('before', before.title),
            ...optional('after', after.title),
          },
        ]),
    ...partsBetween<DocZone>('zone', before.zones, after.zones, ({ parent }) => parent, {
      label: ({ label }) => label,
    }),
    ...partsBetween<DocNode>('box', before.nodes, after.nodes, ({ zone }) => zone, {
      label: ({ label }) => label,
      kind: ({ kind }) => kind,
      status: ({ status }) => status,
      description: ({ description }) => description,
      files: ({ files }) => files?.join(', '),
      when: ({ when }) => when,
      row: ({ row }) => row,
      shape: ({ shape }) => (drawn ? (shape ?? 'box') : 'box'),
    }),
    ...after.edges
      .filter((edge) => !kept.has(edge))
      .map((edge) => ({
        change: 'added' as const,
        what: 'connection' as const,
        id: edge.id,
        name: edgeName(after, edge),
      })),
    ...before.edges
      .filter((edge) => !pairs.has(edge) && stays.has(edge.from) && stays.has(edge.to))
      .map((edge) => ({
        change: 'removed' as const,
        what: 'connection' as const,
        id: edge.id,
        name: edgeName(before, edge),
      })),
    ...[...pairs].flatMap(([then, now]): DiagramChange[] => {
      const fields = fieldsBetween(then, now, {
        from: ({ from }) => from,
        to: ({ to }) => to,
        label: ({ label }) => label,
        style: ({ style }) => style ?? 'sync',
        arrow: ({ arrow }) => arrow ?? 'end',
      });
      return fields.length === 0
        ? []
        : [{ change: 'changed', what: 'connection', id: now.id, fields }];
    }),
    ...formChanges(before, after, pairs),
  ];
}

// One value that changed, before and after; said so when the two would read alike.
function changed({ before, after }: { before?: string; after?: string }): string {
  const shown = (value: string | undefined) =>
    value === undefined ? '(none)' : quoteAgent(value, DESCRIPTION_SHOWN);
  const [was, is] = [shown(before), shown(after)];
  if (was !== is) return `${was} -> ${is}`;
  return (before?.length ?? 0) > DESCRIPTION_SHOWN
    ? `${was}: they differ past the first ${DESCRIPTION_SHOWN} characters`
    : `${was}: they differ only in characters not shown here`;
}

export function diagramChangeText(change: DiagramChange): string {
  if (change.change === 'retitled') return `changed title: ${changed(change)}`;
  if (change.change === 'form') {
    const { what, id, before, after } = change;
    if (what === 'view') return `changed form: ${changed(change)}`;
    const part = {
      order: 'message',
      boxes: 'box',
      frames: 'frame',
      story: 'story step',
      notes: 'note',
    }[what];
    if (change.move) return `moved ${part} ${id} in the order: ${before} -> ${after}`;
    const how = before === undefined ? 'added' : after === undefined ? 'removed' : 'changed';
    const said =
      how === 'changed' ? changed(change) : quoteAgent(before ?? after ?? '', DESCRIPTION_SHOWN);
    return `${how} ${part}${what === 'notes' ? '' : ` ${id}`}: ${said}`;
  }
  if (change.change === 'changed') {
    const said = change.fields.map((field) => `${field.field} ${changed(field)}`);
    return `changed ${change.what} ${change.id}: ${said.join('; ')}`;
  }
  if (change.change === 'moved') {
    const zone = (id: string | undefined) => (id === undefined ? 'no zone' : `zone ${id}`);
    return `moved ${change.what} ${change.id} ${quoteAgent(change.name)}: ${zone(change.from)} -> ${zone(change.to)}`;
  }
  return change.what === 'connection'
    ? `${change.change} connection ${change.id} (${change.name})`
    : `${change.change} ${change.what} ${change.id} ${quoteAgent(change.name)}`;
}

// --- The person's places on a diagram -----------------------------------------------------------

export type ProposedBox = { id: string; label: string };

// What the person has proposed on a file besides what it holds: the ids `taken` by new boxes still
// open, the boxes a new arrow may join (those, and the ones proposed in the same batch), and the
// new arrows a note may be on.
export type Proposed = {
  taken: readonly string[];
  joinable: readonly ProposedBox[];
  arrows?: readonly string[];
};

// A place on this diagram, checked against what it holds, with the names it has for what the place
// points at (names the caller sends are not taken); or why it points at nothing.
export function placeOnDiagram(
  place: AnyPlace,
  doc: DiagramDoc,
  file: string,
  proposed: Proposed = { taken: [], joinable: [] },
): { place: AnyPlace } | { error: string } {
  try {
    return { place: resolved(place, doc, file, proposed) };
  } catch (error) {
    if (error instanceof Unreadable) return { error: error.message };
    throw error;
  }
}

function resolved(place: AnyPlace, doc: DiagramDoc, file: string, proposed: Proposed): AnyPlace {
  const missing = (what: string, id: string): never => fail(`${what} ${id} is not in ${file}`);
  const node = (id: string) => doc.nodes.find((each) => each.id === id) ?? missing('node', id);
  const zone = (id: string) => doc.zones.find((each) => each.id === id) ?? missing('zone', id);
  const edge = (id: string) => doc.edges.find((each) => each.id === id) ?? missing('edge', id);
  const nodeName = (id: string) => node(id).label;
  const zoneName = (id: string) => zone(id).label;
  // An arrow as a sentence names it, quoted here: its ends, and what it says, which tells it from
  // another between the same two.
  const ends = ({ from, to, label }: DocEdge) =>
    `${boxNamed(from, nodeName(from))} → ${boxNamed(to, nodeName(to))}${label === undefined ? '' : ` ${quoteAgent(label)}`}`;
  if (place.kind === 'edge') {
    // One the person proposed is in the file only once the agent draws it.
    if (proposed.arrows?.includes(place.edge)) return { kind: 'edge', edge: place.edge };
    const found = edge(place.edge);
    return {
      kind: 'edge',
      edge: place.edge,
      name: ends(found),
      ...(doc.view === 'sequence'
        ? { message: doc.edges.indexOf(found) + 1, ...optional('says', found.label) }
        : {}),
    };
  }
  if (place.kind === 'node') {
    // A node named by its label (the diagram as drawn) or gone since is kept as it is said.
    const found = doc.nodes.find((each) => each.id === place.node);
    return found
      ? { kind: 'node', node: place.node, name: found.label }
      : { kind: 'node', node: place.node };
  }
  if (place.kind !== 'proposal') return place;
  switch (place.op) {
    case 'add-edge': {
      const end = (id: string) =>
        proposed.joinable.find((each) => each.id === id)?.label ?? nodeName(id);
      const { from, to, label, style } = place;
      return {
        kind: 'proposal',
        op: 'add-edge',
        from,
        to,
        ...optional('label', label),
        ...optional('style', style),
        fromName: end(from),
        toName: end(to),
        ...(doc.view === 'sequence' ? { sequence: true as const } : {}),
      };
    }
    case 'add-node': {
      const { id, label, nodeKind } = place;
      if (id !== undefined && doc.nodes.some((each) => each.id === id))
        fail(`node ${id} is already in ${file}`);
      if (id !== undefined && proposed.taken.includes(id))
        fail(`node ${id} is already proposed on ${file}: give the new box another id`);
      return {
        kind: 'proposal',
        op: 'add-node',
        ...optional('id', id),
        label,
        ...optional('nodeKind', nodeKind),
        ...(place.zone === undefined ? {} : { zone: place.zone, zoneName: zoneName(place.zone) }),
      };
    }
    case 'move-zone': {
      const from = node(place.node).zone;
      if (from === place.zone)
        fail(
          from === undefined
            ? `node ${place.node} is already in no zone`
            : `node ${place.node} is already in zone ${from}`,
        );
      return {
        kind: 'proposal',
        op: 'move-zone',
        node: place.node,
        name: nodeName(place.node),
        ...(place.zone === undefined ? {} : { zone: place.zone, zoneName: zoneName(place.zone) }),
        ...(from === undefined ? {} : { fromZone: from, fromZoneName: zoneName(from) }),
      };
    }
    default: {
      const target =
        place.node !== undefined
          ? { node: place.node, name: nodeName(place.node) }
          : place.zone !== undefined
            ? { zone: place.zone, name: zoneName(place.zone) }
            : { edge: place.edge ?? '', name: ends(edge(place.edge ?? '')) };
      if (place.op === 'remove') return { kind: 'proposal', op: 'remove', ...target };
      const was = place.edge === undefined ? undefined : edge(place.edge).label;
      return {
        kind: 'proposal',
        op: 'rename',
        ...target,
        to: place.to,
        ...optional('was', was),
      };
    }
  }
}
