// The version the header shows is the package's own, read at build, and only when it names a release: a development
// number (what the repo holds between releases) leaves the version out, so the site says nothing untrue.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { releasedVersion, version } from '../src/version.ts';

const pkg = JSON.parse(
  readFileSync(fileURLToPath(new URL('../../package.json', import.meta.url)), 'utf8'),
);

test('only a released number is a version', () => {
  assert.equal(releasedVersion('0.7.1'), '0.7.1');
  assert.equal(releasedVersion('12.0.30'), '12.0.30');
  for (const dev of ['0.8.0-dev', '1.0.0-rc.1', '1.0', 'v1.0.0', '', undefined, 7])
    assert.equal(releasedVersion(dev), null, String(dev));
});

test('the header’s version is the package’s own, never typed', () => {
  assert.equal(pkg.name, '@otea/cli');
  assert.equal(version, releasedVersion(pkg.version));
});
