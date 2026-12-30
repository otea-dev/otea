import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// AGENTS.md is loaded whole by every agent that works here, so it is an index: the invariants are in
// files by area under docs/internal/invariants/. A rule nobody is pointed to, or whose guard test is
// gone, is a lost rule.

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const AREAS = 'docs/internal/invariants';
const LIMIT = 12 * 1024;

// Line endings as committed, whatever a checkout made of them.
const read = (path: string) => readFileSync(join(ROOT, path), 'utf8').replaceAll('\r\n', '\n');

const index = read('AGENTS.md');
const links = [...index.matchAll(/\]\(([^)\s#]+)/g)].map((m) => m[1] ?? '');
const areas = readdirSync(join(ROOT, AREAS)).map((name) => `${AREAS}/${name}`);

// The test files a row's last column names.
const guards = areas.flatMap((area) =>
  read(area)
    .split('\n')
    .filter((line) => line.startsWith('| ') && line !== '| Invariant | Guard test |')
    .map((row) => {
      const column = row.slice(row.lastIndexOf(' | ') + 3);
      const paths = [...column.matchAll(/`([^`\s]+\/[^`\s]+\.[cm]?[jt]sx?)`/g)];
      return { area, row: row.slice(0, 80), paths: paths.map((m) => m[1] ?? '') };
    }),
);

describe('AGENTS.md and its invariant files', () => {
  it('stays short', () => {
    expect(Buffer.byteLength(index)).toBeLessThanOrEqual(LIMIT);
  });

  it('links only to files that exist', () => {
    expect(links.filter((path) => !existsSync(join(ROOT, path)))).toEqual([]);
  });

  it('lists every area file', () => {
    expect(areas.filter((area) => !links.includes(area))).toEqual([]);
  });

  it('names in each row guard tests that exist', () => {
    expect(guards.length).toBeGreaterThan(0);
    expect(guards.filter(({ paths }) => paths.length === 0)).toEqual([]);
    const missing = guards.flatMap(({ area, paths }) =>
      paths.filter((path) => !existsSync(join(ROOT, path))).map((path) => `${area}: ${path}`),
    );
    expect(missing).toEqual([]);
  });
});
