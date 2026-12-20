import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// The seams a test uses to end a landing at a named step (or make it throw there) are the test's: the
// code the package ships reads no variable of the environment for them, so nothing a person, a script
// or another program sets can end Otea's landing in the middle of a push.
const ROOT = fileURLToPath(new URL('../..', import.meta.url));

describe('the seams of the landing’s tests', () => {
  it('are not in what the package ships: the built command holds none, and says nothing of them', () => {
    const out = mkdtempSync(join(tmpdir(), 'otea-seams-'));
    try {
      execFileSync(process.execPath, ['scripts/build-cli.mjs', out], {
        cwd: ROOT,
        stdio: 'pipe',
        timeout: 300_000,
      });
      const text = readdirSync(out)
        .filter((name) => name.endsWith('.js'))
        .map((name) => readFileSync(join(out, name), 'utf8'))
        .join('\n');
      expect(text.length).toBeGreaterThan(100_000);
      expect(text).not.toContain('OTEA_LAND_CRASH');
      expect(text).not.toContain('OTEA_LAND_THROW');
    } finally {
      rmSync(out, { recursive: true, force: true, maxRetries: 10 });
    }
  }, 320_000);
});
