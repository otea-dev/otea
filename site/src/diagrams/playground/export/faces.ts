// Which of the page's font files a drawing's words are set in: the SVG carries those inside it, and no
// other, so that it reads the same wherever it is opened and asks for nothing.

export type Face = {
  family: string;
  italic: boolean;
  weight: [number, number];
  ranges: [number, number][];
};
export type Written = { family: string; italic: boolean; weight: number; text: string };

// A stylesheet's `unicode-range`: «U+0-FF, U+131, U+4??». None said is every character.
export const rangesOf = (said: string): [number, number][] =>
  (said.trim() || 'U+0-10FFFF').split(',').map((part) => {
    const [from = '', to] = part.trim().slice(2).split('-');
    return [
      Number.parseInt(from.replaceAll('?', '0'), 16),
      Number.parseInt(to ?? from.replaceAll('?', 'F'), 16),
    ];
  });

// The faces the browser would draw these words with, in the order they were declared: of those of one
// family, style and weight that hold a character, the last declared has it.
export function facesFor<F extends Face>(faces: readonly F[], written: readonly Written[]): F[] {
  const wanted = new Set<F>();
  for (const { family, italic, weight, text } of written) {
    const own = faces.filter((f) => f.family === family);
    const styled = own.filter((f) => f.italic === italic);
    const style = styled.length ? styled : own;
    const heavy = style.filter((f) => weight >= f.weight[0] && weight <= f.weight[1]);
    const pool = heavy.length ? heavy : style;
    for (const c of text) {
      const code = c.codePointAt(0) as number;
      const face = pool.findLast((f) => f.ranges.some(([a, b]) => code >= a && code <= b));
      if (face) wanted.add(face);
    }
  }
  return faces.filter((f) => wanted.has(f));
}
