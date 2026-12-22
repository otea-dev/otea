import { describe, expect, it } from 'vitest';
import { readDiff, splitRows, unifiedOf, wordPieces } from './code-diff.ts';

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

const round2 = round1.replace(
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
    const dropped = round1.replace(/@@ -30,3[\s\S]*?(?=diff --git a\/src\/price)/, '');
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

  it('lays a removed run beside the added run that replaced it', () => {
    const lines = readDiff(round1).files[0]?.hunks[0]?.lines ?? [];
    const rows = splitRows(lines);
    const changed = rows.find((r) => r.left?.kind === 'del');
    expect(changed?.right?.kind).toBe('add');
    expect(rows.filter((r) => r.left === r.right).length).toBeGreaterThan(0);
  });
});
