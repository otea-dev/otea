import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Truth audit rc12 (D-63e73e, two laptops): at 1366x768 the heading, the strip and the suggestions
// left Talk's thread 310 px, so a question card or a send-back card showed its top and its buttons
// sat below the box, out of sight. A desk window as tall as a 768 px laptop gives the height back:
// a slim heading, no suggestions.

const css = readFileSync(new URL('./hablar.css', import.meta.url), 'utf8')
  .replace(/\r/g, '')
  .replace(/\/\*[\s\S]*?\*\//g, '');

// The body of every `@media (min-width: 721px) and (max-height: Npx)` block, by its height.
function deskShortBlocks(): { height: number; body: string }[] {
  const out: { height: number; body: string }[] = [];
  for (const match of css.matchAll(
    /@media \(min-width: 721px\) and \(max-height: (\d+)px\) \{([\s\S]*?)\n\}/g,
  )) {
    out.push({ height: Number(match[1]), body: match[2] ?? '' });
  }
  return out;
}

describe('Talk on a short desk window', () => {
  it('keeps the thread tall at 768 px: the suggestions go and the heading is slim', () => {
    const blocks = deskShortBlocks().filter(({ height }) => height >= 768);
    expect(blocks.length).toBeGreaterThan(0);
    const body = blocks.map((block) => block.body).join('\n');
    expect(body).toMatch(/\.hb-suggs\s*\{\s*display:\s*none/);
    expect(body).toMatch(/\.hb-main > \.head \.dek[\s\S]*?display:\s*none/);
  });
});
