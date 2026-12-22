import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// While a view transition runs, the browser gives a tap to nothing on the page (no style changes
// that). So the change of project's cord is over, and the new page free, within 250 ms.

const css = readFileSync(new URL('../styles/project-switch.css', import.meta.url), 'utf8');
const ms = (time: string) =>
  time.endsWith('ms') ? Number.parseFloat(time) : Number(time.slice(0, -1)) * 1000;

describe('the change of project', () => {
  it('holds the page no longer than 250 ms', () => {
    const lengths = [...css.matchAll(/animation:\s*([^;]+);/g)]
      .flatMap((m) => (m[1] ?? '').split(','))
      // a duration, then a delay where it has one
      .map((one) => (one.match(/(?<![\w.-])[\d.]+m?s\b/g) ?? []).reduce((a, b) => a + ms(b), 0));
    expect(lengths.length).toBeGreaterThan(1);
    expect(Math.max(...lengths)).toBeLessThanOrEqual(250);
  });
});
