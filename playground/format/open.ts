// Any file this page gives, or a Mermaid text, back as a diagram. Every file is hostile: its size is
// checked before it is read, only the data is taken out of it, and nothing in it is run or drawn
// as HTML.

import { type Diagram, IMAGE_BYTES, LIMITS, readDiagram } from './diagram.ts';
import { isPng, textOfPng, textOfSvg } from './embed.ts';
import { openMermaid } from './mermaid-apply.ts';
import { looksLikeMermaid } from './mermaid-read.ts';

export type Opened =
  // `source` is the Mermaid it was read from, kept as the person wrote it.
  { ok: true; diagram: Diagram; source?: string } | { ok: false; why: string };

const no = (why: string): Opened => ({ ok: false, why });

const BIG = 'El archivo es demasiado grande.';
const NONE = 'No lleva un diagrama dentro. Elige uno exportado desde aquí.';

// The first Mermaid block of a Markdown text, or the text itself.
const fenced = (text: string): string =>
  /^[ \t]*(```|~~~)[ \t]*mermaid[^\n]*\n([\s\S]*?)^[ \t]*\1[ \t]*$/m.exec(text)?.[2] ?? text;

export function openText(text: string): Opened {
  const plain = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const head = plain.trimStart();
  if (!head) return no('Está vacío.');
  if (head.startsWith('<')) {
    const inside = textOfSvg(plain);
    return inside === undefined ? no(NONE) : openJson(inside);
  }
  // A file of ours, or nothing: what follows is text, with its own limit.
  if (head.startsWith('{') && !head.startsWith('{{')) return openJson(plain);
  if (plain.length > LIMITS.bytes) return no(BIG);
  const source = fenced(plain);
  if (!looksLikeMermaid(source)) return no('No es un diagrama que esta página sepa abrir.');
  const applied = openMermaid(source);
  if (!applied.ok) {
    const first = applied.problems[0];
    return no(`Línea ${first?.line ?? 1}: ${first?.text ?? 'no la entiendo'}.`);
  }
  return { ok: true, diagram: applied.diagram, source };
}

function openJson(text: string): Opened {
  const read = readDiagram(text);
  return read.ok ? { ok: true, diagram: read.diagram } : no(read.why);
}

export function openBytes(bytes: Uint8Array): Opened {
  if (bytes.length > IMAGE_BYTES) return no(BIG);
  if (isPng(bytes)) {
    const inside = textOfPng(bytes);
    return inside === undefined ? no(NONE) : openJson(inside);
  }
  // Any other picture or program: it has zero bytes early on.
  if (bytes.subarray(0, 512).includes(0))
    return no('No es un diagrama que esta página sepa abrir.');
  return openText(new TextDecoder().decode(bytes));
}
