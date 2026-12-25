import { describe, expect, it } from 'vitest';
import { wordPieces } from '../../word-pieces.ts';
import { readDiff, splitRows, unifiedOf } from './code-diff.ts';

const round1 = `diff --git a/src/cart.js b/src/cart.js
index 1..2 100644
--- a/src/cart.js
+++ b/src/cart.js
@@ -3,7 +3,7 @@ export function total(items) {
   let sum = 0;
   for (const item of items) {
-    sum += item.price * item.qty;
+    sum += item.price * item.qty * (1 - (item.discount ?? 0));
   }
   return sum;
 }
@@ -30,3 +30,3 @@ export function label(items) {
-  return describe(items);
+  return describe(items) + '!';
 }
diff --git a/src/price.js b/src/price.js
index 1..2 100644
--- a/src/price.js
+++ b/src/price.js
@@ -1,13 +1,13 @@
 // Prices are kept in cents.

-export function formatPrice(value) {
-  return '$' + value.toFixed(2);
-}
-
 export function parsePrice(text) {
   return Number(text.replace('$', ''));
 }

 export function sameMoney(a, b) {
   return Math.abs(a - b) < 0.005;
 }
+
+export function formatPrice(value) {
+  return '$' + value.toFixed(2);
+}
diff --git a/package-lock.json b/package-lock.json
index 1..2 100644
--- a/package-lock.json
+++ b/package-lock.json
@@ -1,3 +1,3 @@
 {
-  "version": "1.0.0",
+  "version": "1.1.0",
 }
diff --git a/src/Card.css b/src/card.css
similarity index 60%
rename from src/Card.css
rename to src/card.css
index 1..2 100644
--- a/src/Card.css
+++ b/src/card.css
@@ -1,3 +1,3 @@
 .card {
-  border-radius: 12px;
+  border-radius: 20px;
 }
`;

// The first file's content changed, and with it its new blob id.
const otherBlob = (text: string) => text.replace('index 1..2', 'index 1..3');
const round2 = otherBlob(round1).replace(
  '+    sum += item.price * item.qty * (1 - (item.discount ?? 0));',
  '+    sum += Math.round(item.price * item.qty * (1 - (item.discount ?? 0)) * 100) / 100;',
);

describe('reading a code diff', () => {
  it('marks the words that changed inside a changed line', () => {
    const pieces = wordPieces('  return total(items);', '  return Math.round(total(items));') ?? [];
    expect(
      pieces
        .filter((p) => p.op === 'ins')
        .map((p) => p.text)
        .join(''),
    ).toContain('Math.round(');
    expect(pieces.some((p) => p.op === 'del')).toBe(false);
    // Two lines with nothing in common are not one line edited.
    expect(wordPieces('alpha beta gamma', 'ZZZ 999 !!!')).toBeNull();
  });

  it('puts the words on both ends of a changed line', () => {
    const [cart] = readDiff(round1).files;
    const del = cart?.hunks[0]?.lines.find((l) => l.kind === 'del');
    const add = cart?.hunks[0]?.lines.find((l) => l.kind === 'add');
    expect(del?.words?.some((p) => p.op === 'del')).toBe(false);
    expect(
      add?.words
        ?.filter((p) => p.op === 'ins')
        .map((p) => p.text)
        .join(''),
    ).toContain('discount');
  });

  it('says how many unchanged lines lie between two hunks', () => {
    const [cart] = readDiff(round1).files;
    expect(cart?.hunks[0]?.gap).toBe(2);
    expect(cart?.hunks[1]?.gap).toBeGreaterThan(15);
  });

  it('knows a block that only moved', () => {
    const price = readDiff(round1).files.find((f) => f.path === 'src/price.js');
    expect(price?.moved).toBeGreaterThanOrEqual(1);
    const lines = price?.hunks.flatMap((h) => h.lines) ?? [];
    const moved = lines.filter((l) => l.moved !== undefined && l.text.includes('formatPrice'));
    expect(moved.map((l) => l.kind).sort()).toEqual(['add', 'del']);
    // An edited line is not a moved one.
    expect(readDiff(round1).files[0]?.hunks[0]?.lines.some((l) => l.moved !== undefined)).toBe(
      false,
    );
  });

  it('folds what nobody writes by hand, and says a rename for what it is', () => {
    const { files, adds } = readDiff(round1);
    expect(files.find((f) => f.path === 'package-lock.json')?.generated).toBe('lockfile');
    const rename = files.find((f) => f.path === 'src/card.css');
    expect(rename).toMatchObject({ status: 'renamed', from: 'src/Card.css' });
    // The lockfile's lines are not in the count the person is asked to read.
    expect(adds).toBe(files.filter((f) => !f.generated).reduce((s, f) => s + f.adds, 0));
  });

  it('opens only what is new since the diff the person read', () => {
    const diff = readDiff(round2, round1);
    const by = (path: string) => diff.files.find((f) => f.path === path);
    expect(by('src/cart.js')?.since).toBe('changed');
    expect(by('src/cart.js')?.hunks.map((h) => h.fresh)).toEqual([true, false]);
    expect(by('src/price.js')?.since).toBe('same');
    expect(by('src/card.css')?.since).toBe('same');
    expect(readDiff(round1).files.every((f) => f.since === 'none')).toBe(true);
    // A hunk the person read and the round dropped is a change too, not «the same».
    const dropped = otherBlob(round1).replace(/@@ -30,3[\s\S]*?(?=diff --git a\/src\/price)/, '');
    expect(readDiff(dropped, round1).files[0]?.since).toBe('changed');
  });

  it('knows a block that moved to another file of the same diff', () => {
    const block = [
      'export function formatPrice(value) {',
      '  const fixed = value.toFixed(2);',
      "  return 'USD ' + fixed;",
      '}',
    ];
    const hunk = (mark: '+' | '-') =>
      `@@ -${mark === '-' ? '1,4 +0,0' : '0,0 +1,4'} @@\n${block.map((l) => `${mark}${l}`).join('\n')}`;
    const text = `diff --git a/a.js b/a.js\n--- a/a.js\n+++ b/a.js\n${hunk('-')}\ndiff --git a/b.js b/b.js\n--- a/b.js\n+++ b/b.js\n${hunk('+')}\n`;
    const [from, to] = readDiff(text).files;
    expect(from?.moved).toBe(1);
    expect(to?.moved).toBe(1);
    expect(from?.hunks[0]?.lines.every((l) => l.moved === 1 || l.text === '}')).toBe(true);
    // One line that appears in two places is no block that moved.
    const one = `diff --git a/a.js b/a.js\n--- a/a.js\n+++ b/a.js\n@@ -1 +0,0 @@\n-const theSharedSetting = readSetting();\ndiff --git a/b.js b/b.js\n--- a/b.js\n+++ b/b.js\n@@ -0,0 +1 @@\n+const theSharedSetting = readSetting();\n`;
    expect(readDiff(one).files.map((f) => f.moved)).toEqual([0, 0]);
  });

  it('diffs two long texts without a table of one by the other', () => {
    const before = Array.from({ length: 50_000 }, (_, i) => `row ${i}`);
    const after = [...before];
    after[25_000] = 'row changed';
    const [file] = readDiff(unifiedOf('long.txt', before.join('\n'), after.join('\n'))).files;
    expect({ adds: file?.adds, dels: file?.dels, gap: file?.hunks[0]?.gap }).toEqual({
      adds: 1,
      dels: 1,
      gap: 24_997,
    });
  });

  const of = (path: string, ...hunks: string[]) =>
    `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n${hunks.join('\n')}\n`;

  it('never calls a file with no lines to compare the same', () => {
    const binary =
      'diff --git a/logo.png b/logo.png\nindex 1..2 100644\nBinary files a/logo.png and b/logo.png differ\n';
    const mode = 'diff --git a/run.sh b/run.sh\nold mode 100644\nnew mode 100755\n';
    const gone =
      'diff --git a/empty.txt b/empty.txt\ndeleted file mode 100644\nindex e69de29..0000000\n';
    // No blob ids given: a binary and a change of mode cannot be compared. An empty file that left
    // says its ids, and they are the same.
    const bare = binary.replace('index 1..2 100644\n', '');
    const { files } = readDiff(bare + mode + gone, bare + mode + gone);
    expect(files.map((f) => f.since)).toEqual(['unchecked', 'unchecked', 'same']);
  });

  it('knows a file by its blob ids, a binary one too', () => {
    const binary = (old: string, now: string) =>
      `diff --git a/logo.png b/logo.png\nindex ${old}..${now} 100644\nBinary files a/logo.png and b/logo.png differ\n`;
    const since = (was: string, is: string) => readDiff(is, was).files[0]?.since;
    expect(since(binary('1111111', '2222222'), binary('1111111', '2222222'))).toBe('same');
    // Shortened to other lengths, the same blobs.
    expect(since(binary('1111111', '2222222'), binary('11111111', '32222222'))).toBe('changed');
    expect(since(binary('1111111', '2222222'), binary('11111118', '22222228'))).toBe('same');
    expect(since(binary('1111111', '2222222'), binary('1111111', '3333333'))).toBe('changed');
    // The same hunks over another base are another file.
    const text = (now: string) =>
      `diff --git a/a.js b/a.js\nindex 1111111..${now} 100644\n--- a/a.js\n+++ b/a.js\n@@ -1 +1 @@\n-a\n+b\n`;
    expect(since(text('2222222'), text('3333333'))).toBe('changed');
    // And the same blobs are the same file, however much context each diff keeps.
    const wider = text('2222222').replace('@@ -1 +1 @@\n', '@@ -1,2 +1,2 @@\n more\n');
    expect(since(text('2222222'), wider)).toBe('same');
    expect(readDiff(wider, text('2222222')).files[0]?.hunks[0]?.fresh).toBe(false);
  });

  it('counts a change of mode as a change', () => {
    const file = (modes: string) =>
      `diff --git a/run.sh b/run.sh\n${modes}--- a/run.sh\n+++ b/run.sh\n@@ -1 +1 @@\n-a\n+b\n`;
    const plain = file('index 1111111..2222222 100644\n');
    const executable = file('old mode 100644\nnew mode 100755\nindex 1111111..2222222\n');
    expect(readDiff(executable, plain).files[0]?.since).toBe('changed');
  });

  it('says a second copy of a change, and the same line put elsewhere, are new', () => {
    const at = (line: number, before: string, after: string) =>
      `@@ -${line},2 +${line},3 @@\n ${before}\n+log();\n ${after}`;
    const once = of('a.js', at(1, 'one()', 'two()'));
    const twice = of('a.js', at(1, 'one()', 'two()'), at(20, 'one()', 'two()'));
    expect(readDiff(twice, once).files[0]?.hunks.map((h) => h.fresh)).toEqual([false, true]);
    const elsewhere = of('a.js', at(20, 'nine()', 'ten()'));
    expect(readDiff(elsewhere, once).files[0]).toMatchObject({
      since: 'changed',
      hunks: [{ fresh: true }],
    });
  });

  it('lists what the round before changed and this one no longer does', () => {
    const hunk = (line: number, text: string) =>
      `@@ -${line},2 +${line},3 @@\n a${line}\n+${text}\n b${line}`;
    const before = of('a.js', hunk(2, 'kept()'), hunk(40, 'reverted()')) + of('g.js', hunk(1, 'x'));
    const read = readDiff(of('a.js', hunk(2, 'kept()')), before);
    expect(read.gone).toEqual(['g.js']);
    const [file] = read.files;
    expect(file?.since).toBe('changed');
    expect(
      file?.gone.map((h) => h.lines.filter((l) => l.kind === 'add').map((l) => l.text)),
    ).toEqual([['reverted()']]);
    // A change written anew at the same place is the new one, not one that left.
    const rewritten = readDiff(of('a.js', hunk(2, 'kept(1)')), of('a.js', hunk(2, 'kept()')));
    expect(rewritten.files[0]?.gone).toEqual([]);
  });

  it('calls a file minified only for a very long line that was added', () => {
    const long = 'x'.repeat(1500);
    expect(
      readDiff(of('a.js', `@@ -1 +1 @@\n-${long}\n+short`)).files[0]?.generated,
    ).toBeUndefined();
    expect(readDiff(of('a.js', `@@ -1 +1 @@\n-short\n+${long}`)).files[0]?.generated).toBe(
      'long-lines',
    );
  });

  it('reads 50 000 lines that are all the same without copying its lists for each', () => {
    const text = of(
      'a.js',
      `@@ -0,0 +1,50000 @@\n${'+const value = readSetting();\n'.repeat(50_000).trimEnd()}`,
    );
    const start = performance.now();
    expect(readDiff(text).files[0]?.adds).toBe(50_000);
    expect(performance.now() - start).toBeLessThan(4000);
  }, 60_000);

  it('lays a removed run beside the added run that replaced it', () => {
    const lines = readDiff(round1).files[0]?.hunks[0]?.lines ?? [];
    const rows = splitRows(lines);
    const changed = rows.find((r) => r.left?.kind === 'del');
    expect(changed?.right?.kind).toBe('add');
    expect(rows.filter((r) => r.left === r.right).length).toBeGreaterThan(0);
  });
});

describe('a hunk that moved, its lines and its context alike', () => {
  // The same base file (1111111), the same words added at another of its two like places.
  const at = (line: number) =>
    `diff --git a/a.js b/a.js\nindex 1111111..${line} 100644\n--- a/a.js\n+++ b/a.js\n@@ -${line},3 +${line},4 @@\n open()\n+check()\n run()\n close()\n`;

  it('is new this round, and the one it left is no longer made', () => {
    const file = readDiff(at(40), at(10)).files[0];
    expect(file?.since).toBe('changed');
    expect(file?.hunks.map((h) => h.fresh)).toEqual([true]);
    expect(file?.gone).toHaveLength(1);
    // And the same place is the same hunk.
    expect(readDiff(at(10), at(10)).files[0]?.hunks.map((h) => h.fresh)).toEqual([false]);
  });
});
