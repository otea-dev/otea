// Whether words ask for a diagram, or name one: one small list in Spanish and English, read where an
// item's own words are (title, request, the person's notes) and where a picture's name or caption
// is. Only what surely means a drawing of boxes and arrows: «esquema» is left out (a database
// schema is one too), and so is any word inside code, a URL or a path.
const WORDS = [
  'diagrama',
  'diagramas',
  'flujograma',
  'flujogramas',
  'organigrama',
  'organigramas',
  'mapa mental',
  'mapas mentales',
  'mapa conceptual',
  'mapas conceptuales',
  'diagram',
  'diagrams',
  'flowchart',
  'flowcharts',
  'flow chart',
  'flow charts',
  'mind map',
  'mind maps',
  'mindmap',
  'mindmaps',
  'org chart',
  'org charts',
  'orgchart',
];

const ALTERNATIVES = WORDS.map((word) => word.replaceAll(' ', '\\s+')).join('|');
// A whole word of prose: nothing that joins an identifier or a file name on either side (a full stop
// that ends a sentence is no join).
const IN_PROSE = new RegExp(
  `(?<![\\p{L}\\p{N}_\\-.])(?:${ALTERNATIVES})(?![\\p{L}\\p{N}_\\-]|\\.[\\p{L}\\p{N}])`,
  'u',
);
// A name of a file: its words are split by anything that is no letter.
const IN_NAME = new RegExp(`(?<!\\p{L})(?:${ALTERNATIVES})(?!\\p{L})`, 'u');

// Accents and case aside.
const plain = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

const prose = (text: string) =>
  text
    .replace(/```[\s\S]*?(?:```|$)/g, ' ')
    .replace(/`[^`\n]*`/g, ' ')
    .replace(/\b[a-z][a-z0-9+.-]*:\/\/\S+/gi, ' ')
    .replace(/[^\s"'«»()]*[\\/][^\s"'«»()]*/g, ' ');

export function asksForDiagram(texts: readonly string[]): boolean {
  return texts.some((text) => IN_PROSE.test(plain(prose(text))));
}

// A picture that says it is a diagram: by its file name (without its extension) or its caption.
export function namesDiagram(filename: string, caption?: string | null): boolean {
  const stem = filename.replace(/\.[^.]*$/, '').replace(/[_\-.]+/g, ' ');
  return IN_NAME.test(plain(stem)) || asksForDiagram([caption ?? '']);
}
