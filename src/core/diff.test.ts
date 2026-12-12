import { describe, expect, it } from 'vitest';
import { decodeText, parseDiff, unreadableDiff } from './diff.ts';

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

describe('a diff as PowerShell 5, git and the merge commands write it', () => {
  const diff = [
    'diff --git a/b.txt b/b.txt',
    '--- a/b.txt',
    '+++ b/b.txt',
    '@@ -1 +1,2 @@',
    ' a',
    '+b',
    '',
  ];

  it('reads UTF-16 with a byte order mark (git diff > x.diff in PowerShell 5) and UTF-8 with one', () => {
    const text = diff.join('\n');
    const utf16le = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')]);
    const utf16be = Buffer.from(utf16le);
    utf16be.swap16();
    utf16be.writeUInt16BE(0xfeff, 0);
    const utf8 = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(text, 'utf8')]);

    for (const bytes of [utf16le, utf16be, utf8, Buffer.from(text)]) {
      expect(decodeText(bytes)).toBe(text);
      expect(unreadableDiff(decodeText(bytes))).toBe(false);
    }
  });

  it('reads a diff with Windows line breaks', () => {
    const files = parseDiff(diff.join('\r\n'));

    expect(files).toHaveLength(1);
    expect(files[0]?.additions).toBe(1);
    expect(unreadableDiff(diff.join('\r\n'))).toBe(false);
  });

  it('reads a combined diff of a merge (diff --cc, @@@) with its two columns', () => {
    const merge = [
      'diff --cc shared.txt',
      'index 1111111,2222222..3333333',
      '--- a/shared.txt',
      '+++ b/shared.txt',
      '@@@ -1,3 -1,3 +1,4 @@@',
      '  one',
      '+ two',
      ' +three',
      '  four',
      '',
    ];

    const files = parseDiff(merge.join('\n'));

    expect(unreadableDiff(merge.join('\n'))).toBe(false);
    expect(files).toHaveLength(1);
    expect(files[0]?.path).toBe('shared.txt');
    expect(files[0]?.hunks[0]?.lines.map(({ kind, text }) => [kind, text])).toEqual([
      ['ctx', 'one'],
      ['add', 'two'],
      ['add', 'three'],
      ['ctx', 'four'],
    ]);
  });
});
