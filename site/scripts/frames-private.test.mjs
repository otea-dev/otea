// The captured screens come from a real Otea on a throwaway home. None may carry what is the owner's: a path of
// their machine, a LAN address, a session or a token.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../src/scenes/', import.meta.url));
// (the phone scene shows a made-up LAN address on purpose: it is not tested here)
const PRIVATE = /[A-Za-z]:\\\\|\/Users\/|\/home\/|\.local\b|otea_session|otea_device|token=/;

test('the captured screens hold no private data', () => {
  const files = readdirSync(root, { recursive: true })
    .map((f) => String(f).replaceAll('\\', '/'))
    .filter((f) => /frames\/[^/]+\.json$/.test(f));
  assert.ok(files.length >= 10, `captured files found: ${files}`);
  for (const file of files) {
    const text = readFileSync(`${root}${file}`, 'utf8');
    assert.equal(PRIVATE.exec(text)?.[0], undefined, file);
  }
});
