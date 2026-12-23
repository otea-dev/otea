import { describe, expect, it } from 'vitest';
import { pageOfDiff, parsedDiff } from '../../../../src/core/diff-index.ts';
import { openPaged, openText } from './diff-pages.ts';

const file = (i: number, line = `const value${i} = ${i};`) =>
  `diff --git a/src/f${i}.ts b/src/f${i}.ts\n--- a/src/f${i}.ts\n+++ b/src/f${i}.ts\n@@ -1 +1,2 @@\n keep\n+${line}\n`;
const diffOf = (n: number, edit?: (i: number) => string | null) =>
  Array.from({ length: n }, (_, i) => (edit ? (edit(i) ?? file(i)) : file(i))).join('');

// The server's answer to `?format=json`, by the server's own paging.
function server(texts: Record<string, string>) {
  const asked: URLSearchParams[] = [];
  const get = async (url: string) => {
    const [path = '', query] = url.split('?');
    const q = new URLSearchParams(query);
    asked.push(q);
    return Response.json(
      pageOfDiff(parsedDiff(texts[path] ?? ''), undefined, {
        from: Number(q.get('from') ?? 0),
        limit: Number(q.get('limit') ?? 20),
        hunks: q.get('hunks') !== '0',
      }),
    );
  };
  return { asked, get };
}

describe('a diff read a page at a time', () => {
  it('knows every file from the index and asks for hunks only by pages', async () => {
    const net = server({ '/now': diffOf(100) });
    const source = await openPaged('/now', undefined, net.get);
    expect(source.entries).toHaveLength(100);
    expect(net.asked).toHaveLength(1);
    expect(net.asked[0]?.get('hunks')).toBe('0');
    const first = await source.load(57);
    expect(first.file.path).toBe('src/f57.ts');
    expect(first.earlier).toBeUndefined();
    // The neighbours come in the same page.
    await source.load(58);
    expect(net.asked).toHaveLength(2);
    expect(Number(net.asked[1]?.get('limit'))).toBeLessThanOrEqual(10);
  });

  it('says what is new since the round before, without ever asking for a whole diff', async () => {
    const before = diffOf(100);
    const now = `${diffOf(100, (i) => (i === 40 ? file(40, 'const other = 1;') : null))}${file(200)}`;
    const net = server({ '/now': now, '/before': before });
    const source = await openPaged('/now', '/before', net.get);
    const since = new Map<string, string>();
    await source.scan(
      (step) => {
        for (const [path, value] of step.since) since.set(path, value);
      },
      () => false,
    );
    expect(since.get('src/f40.ts')).toBe('changed');
    expect(since.get('src/f41.ts')).toBe('same');
    expect(since.get('src/f200.ts')).toBe('new');
    expect(since.size).toBe(101);
    expect(net.asked.every((q) => q.get('hunks') === '0' || Number(q.get('limit')) <= 20)).toBe(
      true,
    );
    const changed = await source.load(40);
    expect(changed.earlier?.patch).toHaveLength(1);
  });

  it('says which files of the round before are not in this one', async () => {
    const net = server({ '/now': diffOf(2), '/before': diffOf(4) });
    const source = await openPaged('/now', '/before', net.get);
    expect(source.gone.map((e) => e.path)).toEqual(['src/f2.ts', 'src/f3.ts']);
    expect((await source.load(0)).earlier?.patch).toHaveLength(1);
  });

  it('reads two texts handed in whole as one file of a diff', async () => {
    const source = openText('src/a.ts', 'a\nb\nc\n', 'a\nB\nc\n');
    expect(source.entries).toMatchObject([{ path: 'src/a.ts', additions: 1, deletions: 1 }]);
    expect((await source.load(0)).file.patch[0]?.lines.map((l) => l.kind)).toEqual([
      'ctx',
      'del',
      'add',
      'ctx',
    ]);
  });
});
