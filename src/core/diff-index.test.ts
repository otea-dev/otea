import { describe, expect, it } from 'vitest';
import { entryOf, generatedByName, pageOfDiff, parsedDiff } from './diff-index.ts';
import { bigDiff } from './facts-testing.ts';
import { attributesOf, foldersOf } from './gitattributes.ts';

describe('which files nobody writes', () => {
  it('knows lockfiles, bundles and build folders by their name', () => {
    expect(generatedByName('package-lock.json')).toBe('lockfile');
    expect(generatedByName('web/pnpm-lock.yaml')).toBe('lockfile');
    expect(generatedByName('public/app.min.js')).toBe('minified');
    expect(generatedByName('dist/index.js')).toBe('build');
    expect(generatedByName('api/user_pb2.py')).toBe('generated-name');
    expect(generatedByName('src/app.ts')).toBeUndefined();
  });

  it('lets the repository say it first: linguist-generated set, or unset', () => {
    const attributes = attributesOf([
      {
        dir: '',
        text: [
          '# generated',
          '*.gen.ts linguist-generated',
          'docs/api/** linguist-generated=true',
          'dist/keep.js -linguist-generated',
          '"odd name.txt" linguist-generated',
        ].join('\n'),
      },
      { dir: 'web', text: '*.gen.ts -linguist-generated\nschema.sql linguist-generated' },
    ]);
    expect(attributes.generated('src/user.gen.ts')).toBe(true);
    expect(attributes.generated('docs/api/deep/page.md')).toBe(true);
    expect(attributes.generated('web/user.gen.ts')).toBe(false);
    expect(attributes.generated('web/db/schema.sql')).toBe(true);
    expect(attributes.generated('schema.sql')).toBeUndefined();
    expect(attributes.generated('odd name.txt')).toBe(true);
    expect(attributes.generated('src/user.ts')).toBeUndefined();
    // Unset by the repository beats what the name would say.
    const entry = (path: string) =>
      entryOf({ path, meta: [], hunks: [], additions: 0, deletions: 0 }, attributes);
    expect(entry('src/user.gen.ts')).toMatchObject({ generated: true, why: 'attributes' });
    expect(entry('dist/keep.js')).toMatchObject({ generated: false });
    expect(entry('dist/other.js')).toMatchObject({ generated: true, why: 'build' });
  });

  it('lists the folders whose .gitattributes can speak of the paths', () => {
    expect(foldersOf(['a/b/c.ts', 'a/d.ts', 'e.ts']).sort()).toEqual(['', 'a', 'a/b']);
  });
});

// The review draws no file past a size: the index says each one's.
describe('the size of each file', () => {
  it('is the characters of its lines, both sides', () => {
    const text = [
      'diff --git a/a.ts b/a.ts',
      '--- a/a.ts',
      '+++ b/a.ts',
      '@@ -1,2 +1,2 @@',
      ' keep',
      '-old line',
      '+new',
      '',
    ].join('\n');
    const page = pageOfDiff(parsedDiff(text), undefined, { from: 0, limit: 10, hunks: false });
    // 'keep', 'old line' and 'new', a line break each.
    expect(page.files).toEqual([expect.objectContaining({ path: 'a.ts', size: 18 })]);
  });
});

describe('the blob ids and modes of each file', () => {
  const entries = (text: string) => parsedDiff(text).files.map((file) => entryOf(file));

  it('gives the ids and modes git writes, and none it does not', () => {
    const text = [
      'diff --git a/a.ts b/a.ts',
      'index 83db48f..bf269f4 100644',
      '--- a/a.ts',
      '+++ b/a.ts',
      '@@ -1 +1 @@',
      '-a',
      '+b',
      'diff --git a/run.sh b/run.sh',
      'old mode 100644',
      'new mode 100755',
      'diff --git a/logo.png b/logo.png',
      'new file mode 100644',
      'index 0000000..1111111',
      'Binary files /dev/null and b/logo.png differ',
      'diff --git a/old.txt b/old.txt',
      'deleted file mode 100644',
      'index e69de29..0000000',
      'diff --git a/by-hand.txt b/by-hand.txt',
      '--- a/by-hand.txt',
      '+++ b/by-hand.txt',
      '@@ -1 +1 @@',
      '-x',
      '+y',
      // What follows a patch is not this file's header.
      '-- ',
      'index 2222222..3333333',
      'new mode 100755',
    ].join('\n');
    const read = entries(text).map(({ path, oldBlob, newBlob, oldMode, newMode }) => ({
      path,
      oldBlob,
      newBlob,
      oldMode,
      newMode,
    }));
    expect(read).toEqual([
      {
        path: 'a.ts',
        oldBlob: '83db48f',
        newBlob: 'bf269f4',
        oldMode: '100644',
        newMode: '100644',
      },
      { path: 'run.sh', oldMode: '100644', newMode: '100755' },
      { path: 'logo.png', oldBlob: '0000000', newBlob: '1111111', newMode: '100644' },
      { path: 'old.txt', oldBlob: 'e69de29', newBlob: '0000000', oldMode: '100644' },
      { path: 'by-hand.txt' },
    ]);
    expect(entries(text)[4]).not.toHaveProperty('oldBlob');
  });

  it("gives no ids for a merge's combined diff, which has one for each parent", () => {
    const [entry] = entries(
      'diff --cc a.ts\nindex 1111111,2222222..3333333\n--- a/a.ts\n+++ b/a.ts\n@@@ -1 -1 +1 @@@\n--a\n -b\n++c\n',
    );
    expect(entry).not.toHaveProperty('newBlob');
  });
});

describe('a diff in the parsed form', () => {
  it('says what happened to each file and how much', () => {
    const text = [
      'diff --git a/old.ts b/new.ts',
      'similarity index 90%',
      'rename from old.ts',
      'rename to new.ts',
      '--- a/old.ts',
      '+++ b/new.ts',
      '@@ -1 +1 @@',
      '-a',
      '+b',
      'diff --git a/added.ts b/added.ts',
      'new file mode 100644',
      '--- /dev/null',
      '+++ b/added.ts',
      '@@ -0,0 +1,2 @@',
      '+x',
      '+y',
      'diff --git a/logo.png b/logo.png',
      'index 1..2 100644',
      'Binary files a/logo.png and b/logo.png differ',
      '',
    ].join('\n');
    const page = pageOfDiff(parsedDiff(text), undefined, { from: 0, limit: 10, hunks: false });
    expect(page.files).toEqual([
      expect.objectContaining({
        path: 'new.ts',
        oldPath: 'old.ts',
        status: 'renamed',
        additions: 1,
        deletions: 1,
      }),
      expect.objectContaining({ path: 'added.ts', status: 'added', additions: 2 }),
      expect.objectContaining({ path: 'logo.png', status: 'binary', hunks: 0 }),
    ]);
  });

  it('pages a hundred files by file, with the totals of the whole', () => {
    const parsed = parsedDiff(bigDiff(100, ['package-lock.json', 'dist/app.min.js']));
    const first = pageOfDiff(parsed, undefined, { from: 0, limit: 40, hunks: true });
    expect(first).toMatchObject({
      total: 102,
      additions: 102,
      deletions: 102,
      generated: 2,
      from: 0,
    });
    expect(first.files).toHaveLength(40);
    expect(first.files[0]).toMatchObject({
      path: 'src/f1.ts',
      patch: [expect.objectContaining({ lines: expect.any(Array) })],
    });
    const last = pageOfDiff(parsed, undefined, { from: 80, limit: 40, hunks: true });
    expect(last.files.map((file) => file.path).slice(-3)).toEqual([
      'src/f100.ts',
      'package-lock.json',
      'dist/app.min.js',
    ]);
    expect(last.files).toHaveLength(22);
    const index = pageOfDiff(parsed, undefined, { from: 0, limit: 500, hunks: false });
    expect(index.files).toHaveLength(102);
    expect(index.files[0]).not.toHaveProperty('patch');
  });
});

// Patterns a repository's own file holds can be written to hurt: the matcher is linear, capped, and says
// when it stopped for time.
describe('hostile .gitattributes', () => {
  const deep = Array.from({ length: 60 }, (_, n) => `d${n}`).join('/');

  it('matches a pattern of stacked ** against a deep path in no time', () => {
    // What is tried here is the matcher, not its time budget: 200 ms of a busy machine would stop
    // the lookups with no answer (the budget has its own test below).
    const attributes = attributesOf(
      [
        {
          dir: '',
          text: `${'**/'.repeat(40)}x linguist-generated\n${'**/'.repeat(40)}never linguist-generated\n`,
        },
      ],
      { budgetMs: 60_000 },
    );
    const started = performance.now();
    for (let n = 0; n < 200; n++) {
      expect(attributes.generated(`${deep}/y`)).toBeUndefined();
      expect(attributes.generated(`${deep}/x`)).toBe(true);
    }
    // The room for 400 lookups; a backtracking expression would take minutes.
    expect(performance.now() - started).toBeLessThan(1000);
  });

  it('matches * and ? and sets by segment, and keeps what git means', () => {
    const attributes = attributesOf([
      {
        dir: '',
        text: [
          'a/**/b.txt linguist-generated',
          '*.[ch] linguist-generated',
          'lib/?ar* linguist-generated',
          'out/** linguist-generated',
          'x\\*y linguist-generated',
        ].join('\n'),
      },
    ]);
    expect(attributes.generated('a/b.txt')).toBe(true);
    expect(attributes.generated('a/x/y/b.txt')).toBe(true);
    expect(attributes.generated('c/a/b.txt')).toBeUndefined();
    expect(attributes.generated('deep/dir/file.c')).toBe(true);
    expect(attributes.generated('deep/file.cc')).toBeUndefined();
    expect(attributes.generated('lib/bark.js')).toBe(true);
    expect(attributes.generated('lib/ar.js')).toBeUndefined();
    expect(attributes.generated('out/a/b')).toBe(true);
    expect(attributes.generated('out')).toBeUndefined();
    expect(attributes.generated('x*y')).toBe(true);
    expect(attributes.generated('xzy')).toBeUndefined();
  });

  it('ignores a pattern or a path over its cap, and more rules than the cap', () => {
    const long = 'a'.repeat(5000);
    const attributes = attributesOf([
      { dir: '', text: `${long} linguist-generated\n*.ok linguist-generated\n` },
    ]);
    expect(attributes.generated(`${long}`)).toBeUndefined();
    expect(attributes.generated('f.ok')).toBe(true);
    expect(attributes.generated(`${'p/'.repeat(1000)}f.ok`)).toBeUndefined();
    const many = Array.from({ length: 5000 }, (_, n) => `f${n}.x linguist-generated`).join('\n');
    const capped = attributesOf([{ dir: '', text: `${many}\nlast.y linguist-generated` }]);
    expect(capped.generated('f1.x')).toBe(true);
    expect(capped.generated('last.y')).toBeUndefined();
  });

  it('stops at its time and says it did, so what is counted is told as part', () => {
    const rules = Array.from(
      { length: 2000 },
      (_, n) => `${'*a'.repeat(20)}${n}z linguist-generated`,
    ).join('\n');
    const attributes = attributesOf([{ dir: '', text: rules }], { budgetMs: 0 });
    expect(attributes.generated('some/path/aaaaaaaaaaaaaaaaaaaaaaaaaaaaa')).toBeUndefined();
    expect(attributes.exhausted()).toBe(true);
    expect(attributesOf([{ dir: '', text: '*.x linguist-generated' }]).exhausted()).toBe(false);
  });
});

describe('the pages of a parsed diff', () => {
  it('says a binary file was added or deleted', () => {
    const entry = (meta: string) =>
      pageOfDiff(parsedDiff(`diff --git a/i.png b/i.png\n${meta}`), undefined, {
        from: 0,
        limit: 1,
        hunks: false,
      }).files[0];
    expect(
      entry(
        'deleted file mode 100644\nindex 1111111..0000000\nBinary files a/i.png and /dev/null differ\n',
      ),
    ).toMatchObject({ status: 'deleted', binary: true });
    expect(
      entry(
        'new file mode 100644\nindex 0000000..1111111\nBinary files /dev/null and b/i.png differ\n',
      ),
    ).toMatchObject({ status: 'added', binary: true });
    expect(
      entry('index 1111111..2222222 100644\nBinary files a/i.png and b/i.png differ\n'),
    ).toMatchObject({ status: 'binary', binary: true });
  });

  it('decides each file once, however many pages are asked for', () => {
    const text = [1, 2, 3, 4, 5]
      .map(
        (n) =>
          `diff --git a/f${n}.js b/f${n}.js\n--- a/f${n}.js\n+++ b/f${n}.js\n@@ -1 +1 @@\n-a\n+b\n`,
      )
      .join('');
    const parsed = parsedDiff(text);
    let asked = 0;
    const attributes = {
      generated: () => {
        asked += 1;
        return undefined;
      },
      exhausted: () => false,
    };
    pageOfDiff(parsed, attributes, { from: 0, limit: 2, hunks: false });
    const first = asked;
    const next = pageOfDiff(parsed, attributes, { from: 2, limit: 2, hunks: true });
    expect(asked).toBe(first);
    expect(next.files.map((f) => f.path)).toEqual(['f3.js', 'f4.js']);
    expect(next.total).toBe(5);
  });
});
