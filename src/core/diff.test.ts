import { describe, expect, it } from 'vitest';
import { parseDiff, unreadableDiff } from './diff.ts';

describe('a diff as the page and the server read it', () => {
  it('lists a file git only names (a rename, a mode change, a binary file), so the page does not show it empty', () => {
    const files = parseDiff(
      [
        'diff --git a/old.txt b/new.txt',
        'similarity index 100%',
        'rename from old.txt',
        'rename to new.txt',
        'diff --git a/run.sh b/run.sh',
        'old mode 100644',
        'new mode 100755',
        '',
      ].join('\n'),
    );

    expect(files.map(({ path, hunks }) => [path, hunks.length])).toEqual([
      ['new.txt', 0],
      ['run.sh', 0],
    ]);
  });

  it('calls unreadable only text with no hunk and no file git named', () => {
    expect(unreadableDiff('--- a/b.txt\n+++ b/b.txt\n- a\n+ b\n')).toBe(true);
    expect(unreadableDiff('I changed the total.\n')).toBe(true);
    expect(unreadableDiff('--- b\n+++ b\n@@ -1 +1 @@\n-a\n+b\n')).toBe(false);
    expect(unreadableDiff('diff --git a/x b/x\nBinary files a/x and b/x differ\n')).toBe(false);
    // The branch changed nothing: git writes an empty diff, which is no problem.
    expect(unreadableDiff('')).toBe(false);
  });
});
