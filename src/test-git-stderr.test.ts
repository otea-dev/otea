import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

// A failed git call of a test says what git said, whatever stdio the test gave it: with stderr
// thrown away, CI's «Command failed: git init --quiet» left nothing to find the cause with.
describe('a failed git call in a test', () => {
  let dir: string | undefined;
  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true, maxRetries: 10 });
    dir = undefined;
  });

  const failing = (stdio: unknown) => {
    dir = mkdtempSync(join(tmpdir(), 'otea-gitmsg-'));
    return () =>
      execFileSync('git', ['rev-parse', '--verify', 'no-such-ref'], {
        cwd: dir,
        stdio: stdio as 'ignore',
      });
  };

  it.each([['ignore'], [['ignore', 'ignore', 'ignore']]])(
    'keeps git’s own words in the error when stderr is thrown away (%j)',
    (stdio) => {
      expect(failing(stdio)).toThrow(/fatal|not a git repository|needed a single revision/i);
    },
  );

  it('leaves the output of a call that works as it was', () => {
    dir = mkdtempSync(join(tmpdir(), 'otea-gitmsg-'));
    const out = execFileSync('git', ['--version'], { cwd: dir, encoding: 'utf8', stdio: 'pipe' });
    expect(out).toMatch(/^git version /);
    expect(execFileSync('git', ['--version'], { cwd: dir, stdio: 'ignore' })).toBeNull();
  });
});
