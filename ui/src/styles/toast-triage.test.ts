import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Field study s-real (D-5dc01e), DR3-14, rc13 n6: a toast at the foot of the desk covered Aprobar and
// Devolver in Triage, the reader's note box and the sheet's action row. It now stands in the middle of
// the top bar, where only the mark is (B1): one place for every view, so no view needs a rule of
// its own. `npm run check:toast` measures it in a browser; this keeps the rule from going back to a
// pile of `body:has()` overrides.

const css = readFileSync(new URL('./pops.css', import.meta.url), 'utf8')
  .replace(/\r/g, '')
  .replace(/\/\*[\s\S]*?\*\//g, '');

// The declarations of every top-level rule whose selector list holds `selector`.
function rules(selector: string): string {
  const out: string[] = [];
  const re = /(?<=^|\})\s*([^{}@]+)\{([^{}]*)\}/g;
  for (let m = re.exec(css); m; m = re.exec(css)) {
    const sels = (m[1] ?? '').split(',').map((s) => s.trim().replace(/\s+/g, ' '));
    if (sels.includes(selector)) out.push(m[2] ?? '');
  }
  return out.join(';');
}

describe('a toast on the desk', () => {
  it('stands in the top bar, from the top, never at the foot', () => {
    const r = rules('.toast');
    expect(r).toMatch(/top:\s*8px/);
    expect(r).not.toMatch(/bottom:/);
  });

  it('keeps clear of the two pills by what the window leaves, never over them', () => {
    const r = rules('.toast');
    // 260 px on each side: the pill's 228 and the bar's gaps.
    expect(r).toMatch(/--tl:\s*var\(--toast-l, 260px\)/);
    expect(r).toMatch(/--tr:\s*var\(--toast-r, 260px\)/);
    expect(r).toMatch(/width:\s*var\(--tw\)/);
  });

  it('has no rule for a view: nothing is keyed on what the page holds', () => {
    expect(css).not.toMatch(/body:has\([^)]*\)\s+\.toast/);
  });
});
