// A Mermaid `sequenceDiagram`, without running Mermaid: participants and actors (with `as`), the
// messages `->> -->> -> --> -x --x -) --)` (with `+` and `-`), `Note`, `loop`, `alt`/`else`, `opt`,
// `par`/`and`, `end`, `activate`, `deactivate` and `autonumber`. Outside that it does not parse, and
// says the line. Each pattern takes linear time on any line: the text is an agent's.

import type { Diagram, DiagramEdge, DiagramNode, Parsed, ParseFailure } from './diagram.ts';
import type { FrameKind } from './diagram-forms.ts';
import { DIAGRAM_LIMITS } from './diagram-limits.ts';
import { oneLine } from './quote.ts';

export const SEQUENCE_HEADER = /^sequenceDiagram\s*(?:;|$)/;
// A `;` ends a statement, but not the one that closes an entity (`#35;`, `#quot;`).
const STATEMENTS = /(?<!#\w{1,10});/;

// Each statement with its line; a `%%` comment takes the rest of its line.
function statementsOf(lines: readonly string[], header: number) {
  const out: { line: string; at: number }[] = [];
  for (let index = header; index < lines.length; index++) {
    const parts = (lines[index] as string).split(STATEMENTS);
    for (let n = index === header ? 1 : 0; n < parts.length; n++) {
      const line = (parts[n] as string).trim();
      if (line.startsWith('%%')) break;
      if (line !== '') out.push({ line, at: index + 1 });
    }
  }
  return out;
}

const NAME = '[\\p{L}\\p{N}_]+';
const MESSAGE = new RegExp(
  `^(${NAME})\\s*(-->>|->>|--x|-x|--\\)|-\\)|-->|->)\\s*(?:[+-]\\s*)?(${NAME})\\s*:([\\s\\S]*)$`,
  'u',
);
const PARTICIPANT = new RegExp(
  `^(participant|actor)\\s+(${NAME})(?:\\s+as\\s+([\\s\\S]*))?$`,
  'iu',
);
const NOTE = /^note\s+(?:over|left\s+of|right\s+of)(\s[^:]*):([\s\S]*)$/i;
const BLOCK = /^(loop|alt|opt|par|else|and)(?:\s+([\s\S]*))?$/i;
const ACTIVATION = new RegExp(`^(?:de)?activate\\s+${NAME}$`, 'iu');
const AUTONUMBER = /^autonumber(?:\s+(?:off|\d+(?:\s+\d+)?))?$/i;
const ONE_NAME = new RegExp(`^${NAME}$`, 'u');

const KINDS: Record<string, FrameKind> = {
  loop: 'loop',
  alt: 'either',
  opt: 'optional',
  par: 'together',
};

// What a label says: `<br/>` is Mermaid's line break, and nothing is read as HTML.
const said = (text: string) => oneLine(text.replace(/<br\s*\/?>/gi, ' '));

export type SequenceFrame = {
  kind: FrameKind;
  label?: string;
  // Places among the messages.
  from: number;
  to: number;
  branches: { from: number; label?: string }[];
};

export type SequenceExtras = {
  frames: SequenceFrame[];
  // `after`: the place of the message the note follows. `frame`: the place of the innermost frame
  // it stands in, and `branch` which part of that frame (absent: the first).
  notes: { text: string; over: string[]; after?: number; frame?: number; branch?: number }[];
};

export function parseSequence(lines: readonly string[], header: number): Parsed {
  const nodes = new Map<string, DiagramNode>();
  const edges: DiagramEdge[] = [];
  const notes: SequenceExtras['notes'] = [];
  const frames: SequenceFrame[] = [];
  const open: { frame: SequenceFrame; word: string; line: number; branch: number }[] = [];
  const failAt = (line: number, message: string, why: ParseFailure, at?: string): Parsed => ({
    ok: false,
    line,
    message: oneLine(message).slice(0, 300),
    why,
    ...(at === undefined ? {} : { at: oneLine(at).slice(0, 200) }),
  });
  const participant = (id: string, label?: string, actor?: boolean) => {
    const known = nodes.get(id);
    nodes.set(id, {
      id,
      title: label || known?.title || id,
      shape: 'box',
      ...(actor || known?.actor ? { actor: true as const } : {}),
    });
  };
  const over = () => {
    if (nodes.size > DIAGRAM_LIMITS.nodes) return `it has more than ${DIAGRAM_LIMITS.nodes} boxes`;
    if (edges.length > DIAGRAM_LIMITS.edges)
      return `it has more than ${DIAGRAM_LIMITS.edges} connections`;
    if (notes.length > DIAGRAM_LIMITS.notes)
      return `it has more than ${DIAGRAM_LIMITS.notes} notes`;
    if (frames.length > DIAGRAM_LIMITS.frames)
      return `it has more than ${DIAGRAM_LIMITS.frames} blocks`;
    if (open.length > DIAGRAM_LIMITS.depth)
      return `it has more than ${DIAGRAM_LIMITS.depth} blocks inside one another`;
    if ([...nodes.keys()].some((id) => id.length > DIAGRAM_LIMITS.id))
      return `a participant's name is over ${DIAGRAM_LIMITS.id} characters`;
    return undefined;
  };
  for (const { line, at } of statementsOf(lines, header)) {
    const unread = () => failAt(at, `cannot read "${line.slice(0, 200)}"`, 'unread', line);
    const message = MESSAGE.exec(line);
    const declared = PARTICIPANT.exec(line);
    const noted = NOTE.exec(line);
    const block = BLOCK.exec(line);
    if (message) {
      const [, from = '', arrow = '', to = '', text = ''] = message;
      if (!nodes.has(from)) participant(from);
      if (!nodes.has(to)) participant(to);
      const label = said(text);
      edges.push({
        from,
        to,
        ...(label ? { label } : {}),
        dashed: arrow.startsWith('--'),
        ...(arrow === '->' || arrow === '-->' ? { headless: true as const } : {}),
        ...(arrow.endsWith('x') ? { end: 'cross' as const } : {}),
        ...(arrow.endsWith(')') ? { end: 'open' as const } : {}),
      });
    } else if (declared) {
      const [, word = '', id = '', label] = declared;
      participant(
        id,
        label === undefined ? undefined : said(label),
        word.toLowerCase() === 'actor',
      );
    } else if (noted) {
      const [, names = '', text = ''] = noted;
      const beside = names.split(',').map((name) => name.trim());
      if (beside.length > 2 || !beside.every((name) => ONE_NAME.test(name))) return unread();
      for (const name of beside) if (!nodes.has(name)) participant(name);
      const inner = open.at(-1)?.frame;
      notes.push({
        text: said(text),
        over: beside,
        ...(edges.length ? { after: edges.length - 1 } : {}),
        ...(inner ? { frame: frames.indexOf(inner) } : {}),
        ...(inner?.branches.length ? { branch: inner.branches.length } : {}),
      });
    } else if (block) {
      const word = (block[1] ?? '').toLowerCase();
      const label = said(block[2] ?? '');
      const named = label ? { label } : {};
      const kind = KINDS[word];
      if (kind) {
        const frame: SequenceFrame = {
          kind,
          ...named,
          from: edges.length,
          to: edges.length,
          branches: [],
        };
        frames.push(frame);
        open.push({ frame, word, line: at, branch: edges.length });
      } else {
        const top = open.at(-1);
        if (!top || top.word !== (word === 'else' ? 'alt' : 'par')) return unread();
        if (edges.length === top.branch)
          return failAt(at, `a part of this ${top.word} has no message`, 'unread', line);
        top.branch = edges.length;
        top.frame.branches.push({ from: edges.length, ...named });
      }
    } else if (/^end$/i.test(line)) {
      const top = open.pop();
      if (!top) return unread();
      if (edges.length === top.branch)
        return failAt(at, `this ${top.word} ends with no message`, 'unread', line);
      top.frame.to = edges.length - 1;
    } else if (!ACTIVATION.test(line) && !AUTONUMBER.test(line)) return unread();
    const past = over();
    if (past) return failAt(at, `${past}, so it is not read as a diagram`, 'limit');
  }
  const unclosed = open.at(-1);
  if (unclosed)
    return failAt(
      unclosed.line,
      `this ${unclosed.word} has no "end"`,
      'unread',
      (lines[unclosed.line - 1] ?? '').trim(),
    );
  if (nodes.size === 0) return failAt(header + 1, 'the sequence has no participant', 'empty');
  const diagram: Diagram = {
    direction: 'LR',
    nodes: [...nodes.values()],
    edges,
    sequence: { frames, notes },
  };
  return { ok: true, diagram };
}
