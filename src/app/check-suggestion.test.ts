import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { suggestCheck } from './check-suggestion.ts';

// The desk offers a check command for the project when it can read one from its files (a lockfile and
// a `check` or `test` script, a Go module, a Cargo project); it never sets it, the person confirms.
describe('the check command the desk offers', () => {
  let root: string;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'otea-suggest-'));
  });
  afterEach(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
  const put = (file: string, text = '') => {
    mkdirSync(join(root, file, '..'), { recursive: true });
    writeFileSync(join(root, file), text);
  };
  const scripts = (value: Record<string, string>) =>
    put('package.json', JSON.stringify({ scripts: value }));

  it('installs from the lockfile and runs the check script, else the test script', () => {
    scripts({ check: 'biome check && tsc', test: 'vitest run' });
    put('package-lock.json');
    expect(suggestCheck(root)).toBe('npm ci && npm run check');

    scripts({ test: 'vitest run' });
    expect(suggestCheck(root)).toBe('npm ci && npm run test');
  });

  it('follows the package manager whose lockfile the project has', () => {
    scripts({ check: 'x' });
    put('pnpm-lock.yaml');
    expect(suggestCheck(root)).toBe('pnpm install --frozen-lockfile && pnpm run check');
    rmSync(join(root, 'pnpm-lock.yaml'));
    put('yarn.lock');
    expect(suggestCheck(root)).toBe('yarn install --frozen-lockfile && yarn run check');
  });

  it('offers nothing it would have to guess: no lockfile, no script, npm’s placeholder test', () => {
    scripts({ check: 'x' });
    expect(suggestCheck(root)).toBeNull();
    put('package-lock.json');
    scripts({ build: 'x' });
    expect(suggestCheck(root)).toBeNull();
    scripts({ test: 'echo "Error: no test specified" && exit 1' });
    expect(suggestCheck(root)).toBeNull();
  });

  it('reads a Go module and a Cargo project', () => {
    put('go.mod', 'module x\n');
    expect(suggestCheck(root)).toBe('go test ./...');
    rmSync(join(root, 'go.mod'));
    put('Cargo.toml', '[package]\n');
    expect(suggestCheck(root)).toBe('cargo test');
  });

  it('offers nothing for a folder it cannot read a check from', () => {
    expect(suggestCheck(root)).toBeNull();
    expect(suggestCheck(join(root, 'missing'))).toBeNull();
    put('package.json', '{ not json');
    expect(suggestCheck(root)).toBeNull();
  });
});
