import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (name: string) => readFileSync(new URL(name, import.meta.url), 'utf8');
const item = read('./item-v2.css');

// The declarations of the rule whose selector list holds `selector`.
const rule = (selector: string): string =>
  [...item.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter(([, selectors]) =>
      (selectors ?? '')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .split(',')
        .some((each) => each.trim() === selector),
    )
    .map(([, , body]) => body)
    .join('');

describe('the reading text of an item’s page on the desk', () => {
  it('ends at one measure in px, so no block has a width of its own font', () => {
    expect(read('./tokens.css')).toMatch(/--read:\s*\d+px;/);
    expect(item).toMatch(/\.d-grid\.iv2\s+:is\(\s*\.headline,/);
    expect(item).toMatch(/max-width:\s*var\(--read\);/);
  });

  it('draws the notes down the left edge, never one at each side', () => {
    expect(rule('.d-grid.iv2 .nt-msg')).toMatch(/justify-self:\s*stretch;/);
    expect(rule('.d-grid.iv2 .nt-ex .when::before')).toMatch(/display:\s*none;/);
    expect(rule('.d-grid.iv2 .nt-msg.you .by')).toMatch(/justify-content:\s*flex-start;/);
  });

  it('wraps what a note says it is about, so it never runs past its card', () => {
    const small = [...read('./notes.css').matchAll(/\.nt-cite \.tx small \{([^}]*)\}/g)];
    expect(small[0]?.[1]).not.toMatch(/white-space:\s*nowrap/);
  });
});
