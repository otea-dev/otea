// The drawings in what the assistant writes: a ```diagram block (the JSON of a .diagram.json) or a
// ```mermaid block. Where they are, and what a short line says of them, which is never their source.
// The reading of a block is diagram.ts's; this piece stays small, every quote uses it.

export type SaidLang = 'diagram' | 'mermaid';

export type SaidBlock = {
  lang: SaidLang;
  code: string;
  // The lines it takes of the text, from 0: the fence that opens it and the one past its end.
  from: number;
  to: number;
  // It stands in a list or in HTML: the page shows its source there and draws nothing.
  inside: boolean;
};

// The words after the marks are trimmed apart: a pattern that also skipped the spaces round them took
// minutes over one long line of spaces.
const FENCE = /^( {0,3})(`{3,}|~{3,})([^`]*)$/;

function fenceOf(line = ''): { indent: number; marks: string; info: string } | undefined {
  const [, indent, marks, info] = FENCE.exec(line) ?? [];
  return marks === undefined
    ? undefined
    : { indent: indent?.length ?? 0, marks, info: info?.trim() ?? '' };
}

const ITEM = /^( {0,3}(?:[-+*]|\d{1,9}[.)]) {1,4})\S/;
const HTML = /^ {0,3}<\/?(?:details|summary|div|p|table|section|center|ul|ol|li)[\s>/]/i;

// Whether the line stands in an item of a list, or in HTML no blank line has closed.
function insideOther(lines: readonly string[], at: number, indent: number): boolean {
  for (let i = at - 1; i >= 0 && lines[i]?.trim(); i -= 1)
    if (HTML.test(lines[i] as string)) return true;
  if (indent < 2) return false;
  for (let i = at - 1; i >= 0; i -= 1) {
    const line = lines[i] as string;
    const item = ITEM.exec(line)?.[1];
    if (item !== undefined && item.length <= indent) return true;
    if (line.trim() && line.search(/\S/) < indent) return false;
  }
  return false;
}

// Every drawing block of a text, a fence inside another block being words of that block. One that
// never closes holds the rest of the text.
export function drawingsOf(text: string): SaidBlock[] {
  const lines = text.split(/\r?\n/);
  const found: SaidBlock[] = [];
  let at = 0;
  while (at < lines.length) {
    const fence = fenceOf(lines[at]);
    if (!fence) {
      at += 1;
      continue;
    }
    let end = at + 1;
    for (; end < lines.length; end += 1) {
      const closing = fenceOf(lines[end]);
      if (closing && closing.info === '' && closing.marks.startsWith(fence.marks)) break;
    }
    if (fence.info === 'diagram' || fence.info === 'mermaid')
      found.push({
        lang: fence.info,
        code: lines.slice(at + 1, end).join('\n'),
        from: at,
        to: Math.min(lines.length, end + 1),
        inside: insideOther(lines, at, fence.indent),
      });
    at = end + 1;
  }
  return found;
}

// The language's word for a drawing.
export const drawingWord = (lang: string): string => (lang === 'es' ? 'diagrama' : 'diagram');

const WORDS_MOST = 60;

// What a ```diagram block calls itself: its title, else why it has its form, else its first boxes.
// A Mermaid block, and one that does not read, has no words of its own.
function wordsOf({ lang, code }: SaidBlock): string {
  if (lang !== 'diagram') return '';
  try {
    const raw = JSON.parse(code) as {
      title?: unknown;
      why?: unknown;
      nodes?: { label?: unknown }[];
    };
    const said = [raw.title, raw.why].find((each) => typeof each === 'string' && each.trim());
    const labels = () =>
      (Array.isArray(raw.nodes) ? raw.nodes : [])
        .flatMap((node) => (typeof node?.label === 'string' ? [node.label] : []))
        .slice(0, 3)
        .join(', ');
    const words = String(said ?? labels())
      .replace(/\s+/g, ' ')
      .trim();
    return words.length <= WORDS_MOST ? words : `${words.slice(0, WORDS_MOST - 1).trimEnd()}…`;
  } catch {
    return '';
  }
}

const capital = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);

// The text with each drawing said as words where it stood: «(diagrama: Cómo entra tu clave)».
export function withoutDrawings(text: string, word: string): string {
  const blocks = drawingsOf(text);
  if (blocks.length === 0) return text;
  const lines = text.split(/\r?\n/);
  for (const block of [...blocks].reverse()) {
    const words = wordsOf(block);
    lines.splice(block.from, block.to - block.from, words ? `(${word}: ${words})` : `(${word})`);
  }
  return lines.join('\n');
}

// One line for a text that holds a drawing: the word first, so a cut never takes it, then the first
// line of the words around it, else the drawing's own. A text with none is left to the caller.
export function drawingLine(text: string, word: string): string | undefined {
  const blocks = drawingsOf(text);
  if (blocks.length === 0) return undefined;
  const lines = text.split(/\r?\n/);
  const around = lines.filter((_, at) => !blocks.some((b) => at >= b.from && at < b.to));
  const said =
    around
      .map((line) => line.trim())
      .find(Boolean)
      ?.replace(/[:\s]+$/, '') ?? wordsOf(blocks[0] as SaidBlock);
  return said ? `${capital(word)}: ${said}` : capital(word);
}
