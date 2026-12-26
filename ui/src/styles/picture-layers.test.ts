import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync(new URL('./viewer.css', import.meta.url), 'utf8').replace(
  /\/\*[\s\S]*?\*\//g,
  '',
);
const rules = (selector: string) =>
  [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter(([, on]) => (on ?? '').includes(selector))
    .map(([, , body]) => body ?? '')
    .join('\n');

// What only a browser's compositor shows: both of these were seen on an Android emulator.
describe('a picture of the stage', () => {
  it('is never held at one raster scale: a big one showed the ground where no tile was', () => {
    expect(rules('.vw-world')).not.toContain('will-change');
  });

  it('paints above its small copy, which lies under it', () => {
    expect(rules('.vw-under')).toContain('position: absolute');
    expect(rules('.vw-img')).toContain('position: relative');
  });
});
