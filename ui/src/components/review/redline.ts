import { renderMarkdown } from '../../markdown.ts';
import { diffSeq, type SeqOp } from './seq-diff.ts';

// What changed in a document, marked inside its own shape: a heading stays a heading, a list its
// items, a table its cells, a link its address, with the words that came and went inside them. The
// Markdown is drawn by the product's own safe renderer and read back as a tree of a few known tags;
// the view draws that tree itself, so nothing of the document is ever set as HTML.

export type MdNode = { tag: string; attrs: Record<string, string>; kids: (MdNode | string)[] };

export type ProseBlock = {
  kind: 'same' | 'added' | 'removed' | 'changed';
  node: MdNode;
  // Its place in the new document, from 0; for one that left, where it would stand.
  at: number;
  text: string;
};

export type Redline = {
  blocks: ProseBlock[];
  changedShare: number;
  // The plain text of each block of the document before.
  was: string[];
};

// ---- the tree ----
const KEPT = new Set(
  'p h1 h2 h3 h4 h5 h6 ul ol li blockquote pre code table thead tbody tr th td em strong a br hr'.split(
    ' ',
  ),
);
const SAFE_URL = /^(https?:|mailto:|#|\/(?!\/)|\.{0,2}\/|[^:]*$)/i;
const HOLDS_BLOCKS = new Set('ul ol table thead tbody tr blockquote li'.split(' '));
const BLOCKS = new Set(
  'p h1 h2 h3 h4 h5 h6 ul ol li blockquote pre table thead tbody tr th td hr'.split(' '),
);

const node = (tag: string, kids: (MdNode | string)[] = [], attrs: Record<string, string> = {}) => ({
  tag,
  attrs,
  kids,
});

function readNode(el: Node): (MdNode | string)[] {
  if (el.nodeType === 3) return [el.textContent ?? ''];
  if (el.nodeType !== 1) return [];
  const element = el as Element;
  const tag = element.tagName.toLowerCase();
  // An image is its words and where it points, as text: the review asks nothing of the network for
  // a document.
  if (tag === 'img') {
    const alt = element.getAttribute('alt') ?? '';
    const src = element.getAttribute('src') ?? '';
    return [node('img', [src ? `${alt}${alt ? ' ' : ''}(${src})` : alt || '()'])];
  }
  const holds = HOLDS_BLOCKS.has(tag);
  let kids = [...element.childNodes].flatMap(readNode);
  // The line breaks between the tags of a list or a table are not of the document.
  if (holds) kids = kids.filter((k) => typeof k !== 'string' || k.trim() !== '');
  if (!KEPT.has(tag)) return kids;
  if (tag === 'pre' || tag === 'code') return [node(tag, kids)];
  const attrs: Record<string, string> = {};
  if (tag === 'a') {
    const href = element.getAttribute('href') ?? '';
    if (href && SAFE_URL.test(href)) attrs.href = href;
  }
  if (tag === 'ol') {
    const start = element.getAttribute('start');
    if (start) attrs.start = start;
    if (element.getAttribute('class') === 'paren') attrs.class = 'paren';
  }
  const align = /text-align:\s*(left|right|center)/.exec(element.getAttribute('style') ?? '')?.[1];
  if (align) attrs.align = align;
  // A list item's text keeps no line break at its ends.
  if (tag === 'li') {
    const first = kids[0];
    const last = kids.at(-1);
    if (typeof first === 'string') kids[0] = first.replace(/^\n+/, '');
    if (typeof last === 'string') kids[kids.length - 1] = last.replace(/\n+$/, '');
    kids = kids.filter((k) => k !== '');
  }
  return [node(tag, kids, attrs)];
}

export function treeOf(markdown: string): MdNode[] {
  const doc = new DOMParser().parseFromString(
    `<!doctype html><body>${renderMarkdown(markdown)}</body>`,
    'text/html',
  );
  return [...doc.body.childNodes]
    .flatMap(readNode)
    .flatMap((n) => (typeof n === 'string' ? (n.trim() ? [node('p', [n])] : []) : [n]));
}

export function textOf(n: MdNode | string): string {
  if (typeof n === 'string') return n;
  if (n.tag === 'br') return ' ';
  const sep = HOLDS_BLOCKS.has(n.tag) && n.tag !== 'li' ? ' ' : '';
  return n.kids.map(textOf).join(sep);
}

// ---- marking ----
type Words = { changed: number; all: number };

const count = (text: string) => text.match(/[^\s]+/g)?.length ?? 0;
const signature = (n: MdNode | string): string => JSON.stringify(n);
const marked = (n: MdNode, mark: 'ins' | 'del'): MdNode => ({
  ...n,
  attrs: { ...n.attrs, 'data-mark': mark },
});

// The share of words two blocks have in common.
function likeness(a: MdNode, b: MdNode): number {
  const x =
    textOf(a)
      .toLowerCase()
      .match(/[\p{L}\p{N}_]+/gu) ?? [];
  const y =
    textOf(b)
      .toLowerCase()
      .match(/[\p{L}\p{N}_]+/gu) ?? [];
  if (x.length === 0 || y.length === 0) return 0;
  const have = new Map<string, number>();
  for (const w of x) have.set(w, (have.get(w) ?? 0) + 1);
  let both = 0;
  for (const w of y) {
    const n = have.get(w) ?? 0;
    if (n > 0) {
      both++;
      have.set(w, n - 1);
    }
  }
  return (2 * both) / (x.length + y.length);
}

const family = (tag: string) =>
  /^(p|h\d)$/.test(tag) ? 'text' : /^[ou]l$/.test(tag) ? 'list' : tag;

type Step =
  | { op: 'same'; b: MdNode }
  | { op: 'del'; a: MdNode }
  | { op: 'ins'; b: MdNode }
  | { op: 'pair'; a: MdNode; b: MdNode };

// Blocks of one version against the other: the same ones hold them together; between, each old block
// pairs with the next new one like it (rows and cells of a table pair by their place).
function align(a: readonly MdNode[], b: readonly MdNode[]): Step[] {
  const out: Step[] = [];
  let gone: MdNode[] = [];
  let came: MdNode[] = [];
  const flush = () => {
    let from = 0;
    for (const old of gone) {
      const byPlace = /^(tr|th|td)$/.test(old.tag);
      let found = -1;
      for (let j = from; j < Math.min(came.length, from + 20) && found < 0; j++) {
        const other = came[j] as MdNode;
        if (family(other.tag) !== family(old.tag)) continue;
        if (byPlace || likeness(old, other) >= 0.3) found = j;
      }
      if (found < 0) out.push({ op: 'del', a: old });
      else {
        for (let j = from; j < found; j++) out.push({ op: 'ins', b: came[j] as MdNode });
        out.push({ op: 'pair', a: old, b: came[found] as MdNode });
        from = found + 1;
      }
    }
    for (let j = from; j < came.length; j++) out.push({ op: 'ins', b: came[j] as MdNode });
    gone = [];
    came = [];
  };
  for (const op of diffSeq(a.map(signature), b.map(signature))) {
    if (op.op === 'del') gone.push(a[op.a] as MdNode);
    else if (op.op === 'ins') came.push(b[op.b] as MdNode);
    else {
      flush();
      out.push({ op: 'same', b: b[op.b] as MdNode });
    }
  }
  flush();
  return out;
}

// The children of a block that holds blocks, each run of text between them as one of its own.
function parts(n: MdNode): MdNode[] {
  const out: MdNode[] = [];
  let run: (MdNode | string)[] = [];
  const close = () => {
    if (run.length > 0) out.push(node('#inline', run));
    run = [];
  };
  for (const kid of n.kids) {
    if (typeof kid !== 'string' && BLOCKS.has(kid.tag)) {
      close();
      out.push(kid);
    } else run.push(kid);
  }
  close();
  return out;
}

function mergeNode(a: MdNode, b: MdNode, words: Words): MdNode {
  if (family(a.tag) !== family(b.tag)) {
    words.changed += count(textOf(a)) + count(textOf(b));
    words.all += count(textOf(a)) + count(textOf(b));
    return node('#inline', [marked(a, 'del'), marked(b, 'ins')]);
  }
  if (b.tag === 'pre') return mergeLines(a, b, words);
  const holds = (n: MdNode) =>
    HOLDS_BLOCKS.has(n.tag) && n.kids.some((k) => typeof k !== 'string' && BLOCKS.has(k.tag));
  if (holds(a) || holds(b)) {
    const kids = align(parts(a), parts(b)).map((step) => {
      if (step.op === 'same') {
        words.all += 2 * count(textOf(step.b));
        return step.b;
      }
      if (step.op === 'pair') return mergeNode(step.a, step.b, words);
      const one = step.op === 'del' ? step.a : step.b;
      words.changed += count(textOf(one));
      words.all += count(textOf(one));
      return marked(one, step.op);
    });
    return { ...b, kids };
  }
  return { ...b, kids: mergeInline(a, b, words) };
}

// A code block, line by line.
function mergeLines(a: MdNode, b: MdNode, words: Words): MdNode {
  const x = textOf(a).replace(/\n$/, '').split('\n');
  const y = textOf(b).replace(/\n$/, '').split('\n');
  const kids: (MdNode | string)[] = [];
  let run: { op: SeqOp['op']; text: string } | undefined;
  const close = () => {
    if (run) kids.push(run.op === 'same' ? run.text : node(run.op, [run.text]));
    run = undefined;
  };
  for (const op of diffSeq(x, y)) {
    const line = `${op.op === 'del' ? x[op.a] : y[op.b]}\n`;
    words.all += count(line);
    if (op.op !== 'same') words.changed += count(line);
    if (run?.op === op.op) run.text += line;
    else {
      close();
      run = { op: op.op, text: line };
    }
  }
  close();
  return node('pre', [node('code', kids)]);
}

// The inline content as words, spaces and signs, each with the marks it stands in.
type Token = { text: string; marks: MdNode[]; key: string };

function tokensOf(n: MdNode): Token[] {
  const out: Token[] = [];
  const walk = (kid: MdNode | string, marks: MdNode[], under: string) => {
    if (typeof kid === 'string') {
      for (const [text] of kid.matchAll(/\s+|[\p{L}\p{N}_]+|[^\s\p{L}\p{N}_]/gu))
        out.push({ text, marks, key: `${text}\u0000${under}` });
    } else if (kid.tag === 'br') out.push({ text: '\n', marks, key: `br\u0000${under}` });
    else if (kid.tag === 'img') {
      // An image is one thing: all of the old one left and all of the new one came.
      const text = textOf(kid);
      out.push({ text, marks: [...marks, kid], key: `${text}\u0000${under}<img>` });
    } else {
      const next = [...marks, kid];
      const key = `${under}<${kid.tag} ${kid.attrs.href ?? ''}>`;
      for (const k of kid.kids) walk(k, next, key);
    }
  };
  for (const kid of n.kids) walk(kid, [], '');
  return out;
}

// Two images side by side are two, whatever their marks share.
const sameMark = (a: MdNode | undefined, b: MdNode | undefined) =>
  !!a && !!b && a.tag === b.tag && a.attrs.href === b.attrs.href && (a.tag !== 'img' || a === b);

// Tokens back into a tree: consecutive ones under the same mark share it.
function build(tokens: readonly Token[], depth: number): (MdNode | string)[] {
  const out: (MdNode | string)[] = [];
  for (let i = 0; i < tokens.length; ) {
    const first = tokens[i] as Token;
    const mark = first.marks[depth];
    let j = i + 1;
    while (j < tokens.length) {
      const next = tokens[j]?.marks[depth];
      if (mark ? !sameMark(mark, next) : next !== undefined) break;
      j++;
    }
    const run = tokens.slice(i, j);
    if (mark) out.push(node(mark.tag, build(run, depth + 1), mark.attrs));
    else if (first.text === '\n' && first.key.startsWith('br')) {
      out.push(node('br'));
      j = i + 1;
    } else {
      const at = run.findIndex((t) => t.key.startsWith('br\u0000'));
      if (at > 0) j = i + at;
      out.push(
        tokens
          .slice(i, j)
          .map((t) => t.text)
          .join(''),
      );
    }
    i = j;
  }
  return out;
}

function mergeInline(a: MdNode, b: MdNode, words: Words): (MdNode | string)[] {
  const x = tokensOf(a);
  const y = tokensOf(b);
  const ops = diffSeq(
    x.map((t) => t.key),
    y.map((t) => t.key),
  );
  words.all += x.filter((t) => t.text.trim()).length + y.filter((t) => t.text.trim()).length;
  const groups: { op: SeqOp['op']; tokens: Token[] }[] = [];
  const push = (op: SeqOp['op'], tokens: Token[]) => {
    if (tokens.length === 0) return;
    const last = groups.at(-1);
    if (last?.op === op) last.tokens.push(...tokens);
    else groups.push({ op, tokens });
  };
  // A run of changes held apart only by spaces reads as one change: what went, then what came.
  for (let i = 0; i < ops.length; ) {
    const op = ops[i] as SeqOp;
    if (op.op === 'same') {
      push('same', [y[op.b] as Token]);
      i++;
      continue;
    }
    const gone: Token[] = [];
    const came: Token[] = [];
    while (i < ops.length) {
      const one = ops[i] as SeqOp;
      if (one.op === 'del') gone.push(x[one.a] as Token);
      else if (one.op === 'ins') came.push(y[one.b] as Token);
      else {
        const space = /^\s+$/.test(y[one.b]?.text ?? '');
        if (!space || !ops[i + 1] || ops[i + 1]?.op === 'same') break;
        gone.push(x[one.a] as Token);
        came.push(y[one.b] as Token);
      }
      i++;
    }
    words.changed += [...gone, ...came].filter((t) => t.text.trim()).length;
    push('del', gone);
    push('ins', came);
  }
  return groups.flatMap((g) =>
    g.op === 'same' ? build(g.tokens, 0) : [node(g.op, build(g.tokens, 0))],
  );
}

// Two paragraphs of plain text (a PDF's), word by word as a document's are: signs apart from words,
// so a comma that came marks no word, and what went kept apart from what came.
export function plainMarks(
  before: string,
  after: string,
): { op: 'same' | 'del' | 'ins'; text: string }[] {
  const words: Words = { changed: 0, all: 0 };
  const out: { op: 'same' | 'del' | 'ins'; text: string }[] = [];
  for (const kid of mergeInline(node('p', [before]), node('p', [after]), words)) {
    const op = typeof kid === 'string' ? 'same' : (kid.tag as 'del' | 'ins');
    const text = typeof kid === 'string' ? kid : textOf(kid);
    const last = out.at(-1);
    if (op === 'ins' && last?.op === 'del' && !/\s$/.test(last.text) && !/^\s/.test(text))
      out.push({ op: 'same', text: ' ' });
    out.push({ op, text });
  }
  return out;
}

export function redline(before: string | undefined, after: string): Redline {
  const now = treeOf(after);
  if (before === undefined)
    return {
      blocks: now.map((n, at) => ({ kind: 'same', node: n, at, text: textOf(n) })),
      changedShare: 0,
      was: [],
    };
  const words: Words = { changed: 0, all: 0 };
  let at = 0;
  const old = treeOf(before);
  const blocks = align(old, now).map((step): ProseBlock => {
    if (step.op === 'same') {
      words.all += 2 * count(textOf(step.b));
      return { kind: 'same', node: step.b, at: at++, text: textOf(step.b) };
    }
    if (step.op === 'pair') {
      const merged = mergeNode(step.a, step.b, words);
      return { kind: 'changed', node: merged, at: at++, text: textOf(step.b) };
    }
    const one = step.op === 'del' ? step.a : step.b;
    words.changed += count(textOf(one));
    words.all += count(textOf(one));
    return step.op === 'del'
      ? { kind: 'removed', node: one, at, text: textOf(one) }
      : { kind: 'added', node: one, at: at++, text: textOf(one) };
  });
  return {
    blocks,
    changedShare: words.all === 0 ? 0 : words.changed / words.all,
    was: old.map(textOf),
  };
}
