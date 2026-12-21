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
