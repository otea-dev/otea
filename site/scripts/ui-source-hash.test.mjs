// The fingerprint that tells whether the captured screens come from the UI as it is now.
//   node --test scripts/ui-source-hash.test.mjs
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, test } from 'node:test';
import { uiSourceHash } from './ui-source-hash.mjs';

const dirs = [];
function tree(files) {
  const root = mkdtempSync(join(tmpdir(), 'otea-ui-hash-'));
  dirs.push(root);
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(join(root, name, '..'), { recursive: true });
    writeFileSync(join(root, name), text);
  }
  return root;
}
after(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

describe('the fingerprint of the UI source', () => {
  test('changes when a file the screens are drawn by changes, or one is added or renamed', () => {
    const base = uiSourceHash(tree({ 'views/A.tsx': 'a', 'styles/app.css': 'b' }));
    assert.notEqual(base, uiSourceHash(tree({ 'views/A.tsx': 'a!', 'styles/app.css': 'b' })));
    assert.notEqual(
      base,
      uiSourceHash(tree({ 'views/A.tsx': 'a', 'styles/app.css': 'b', 'views/B.tsx': '' })),
    );
    assert.notEqual(base, uiSourceHash(tree({ 'views/Z.tsx': 'a', 'styles/app.css': 'b' })));
  });

  test('does not change with a test, or with the line endings of a checkout', () => {
    const base = uiSourceHash(tree({ 'views/A.tsx': 'a\nb\n' }));
    assert.equal(
      base,
      uiSourceHash(tree({ 'views/A.tsx': 'a\nb\n', 'views/A.test.tsx': 'anything' })),
    );
    assert.equal(base, uiSourceHash(tree({ 'views/A.tsx': 'a\r\nb\r\n' })));
  });
});
