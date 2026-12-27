// How wide words are drawn, so lines break where the box ends and not at a count of characters.
// The page's own measure where there is one; else an estimate by kind of letter.

export type Face = { font: string; size: number };

export const DETAIL_FACE: Face = {
  font: '400 13px "Schibsted Grotesk Variable", "Schibsted Grotesk", Arial, sans-serif',
  size: 13,
};
export const NAME_FACE: Face = {
  font: '460 16.5px "Newsreader Variable", "Newsreader", Georgia, serif',
  size: 16.5,
};

let pen: CanvasRenderingContext2D | null | undefined;

const EM: readonly [RegExp, number][] = [
  [/[ijlI.,;:'!|]/, 0.27],
  [/[ frt()[\]-]/, 0.33],
  [/[mwMW@]/, 0.82],
  [/[A-ZÁÉÍÓÚÑ]/, 0.64],
];

export function textWidth(text: string, face: Face): number {
  if (pen === undefined)
    pen =
      typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d');
  if (pen) {
    pen.font = face.font;
    return pen.measureText(text).width;
  }
  let em = 0;
  for (const c of text) em += EM.find(([kind]) => kind.test(c))?.[1] ?? 0.52;
  return em * face.size;
}

// The line in as many lines as it takes to stand in `wide`: between words, and inside one only
// where the word alone is wider.
export function fitLines(line: string, wide: number, face: Face): string[] {
  if (textWidth(line, face) <= wide) return [line];
  const out: string[] = [];
  let at = '';
  for (let word of line.split(/\s+/).filter(Boolean)) {
    const joined = at ? `${at} ${word}` : word;
    if (textWidth(joined, face) <= wide) {
      at = joined;
      continue;
    }
    if (at) out.push(at);
    while (word.length > 1 && textWidth(word, face) > wide) {
      // The longest start that stands: by halves, as a word of a thousand letters is measured often,
      // and never past the letters a line could hold.
      let cut = 1;
      let over = Math.min(word.length, Math.ceil(wide / (face.size * 0.15)) + 1);
      while (over - cut > 1) {
        const half = (cut + over) >> 1;
        if (textWidth(word.slice(0, half), face) <= wide) cut = half;
        else over = half;
      }
      out.push(word.slice(0, cut));
      word = word.slice(cut);
    }
    at = word;
  }
  if (at) out.push(at);
  return out;
}
