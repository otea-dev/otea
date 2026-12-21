import { readdirSync, readFileSync } from 'node:fs';
import { join, matchesGlob, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SPAWNS_PROCESSES } from '../vitest.processes.ts';

// Tests that do not flake: CI kept failing on tests that had nothing to do with the change, and each
// time a rerun passed. Two causes were most of it, and both can be told by reading the test files,
// so the rules are held here (docs/development.md, «Tests that do not flake»):
//
//  1. A test that starts a process (child_process: git, Node, a shell) belongs to the `processes`
//     project (vitest.processes.ts), whose budgets are made for a loaded runner. In the `unit`
//     project it runs with 5 s a test, and a spawn takes seconds there on a busy Windows or macOS
//     runner. src/test-no-spawn.ts holds the same line at run time, for a spawn the file does not
//     show (a helper, Otea's own code that runs git).
//  2. A wall-clock threshold under three seconds (`expect(Date.now() - started).toBeLessThan(1000)`)
//     is a promise about the runner, not about the code, and fails when the machine is busy. It is
//     allowed only with a comment on it that says what the number is the room for.

const ROOT = join(import.meta.dirname, '..');
const SKIP = new Set(['node_modules', 'dist', '.git', '.claude', 'site', 'release', 'coverage']);

function testFiles(dir = ROOT, found: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!SKIP.has(entry.name)) testFiles(join(dir, entry.name), found);
    } else if (/\.test\.(ts|tsx)$/.test(entry.name)) {
      found.push(relative(ROOT, join(dir, entry.name)).replaceAll('\\', '/'));
    }
  }
  return found;
}

const startsProcesses = (file: string) => SPAWNS_PROCESSES.some((glob) => matchesGlob(file, glob));

// The imports of child_process in a test's source (a type-only import starts nothing).
function spawnImports(source: string): string[] {
  const found: string[] = [];
  for (const line of source.split('\n')) {
    if (/^\s*import\s+type\b/.test(line)) continue;
    if (/(from|import|require)\s*\(?\s*['"](node:)?child_process['"]/.test(line)) {
      found.push(line.trim());
    }
  }
  return found;
}

const THRESHOLD = /\.(toBeLessThan|toBeLessThanOrEqual)\(\s*([0-9][0-9_]*)\s*\)/;
const A_TIME =
  /Date\.now|performance\.now|hrtime|elapsed|took|duration|latency|\btime\b|\bMs\b|[a-z]Ms\b|\bms\b/i;

// The wall-clock thresholds under 3 s with no comment on their line or the line above.
function bareThresholds(source: string): string[] {
  const lines = source.split('\n');
  const found: string[] = [];
  lines.forEach((line, at) => {
    const code = line.split('//')[0] ?? '';
    const match = THRESHOLD.exec(code);
    if (!match) return;
    const limit = Number((match[2] ?? '').replaceAll('_', ''));
    if (limit >= 3000) return;
    // What is compared: the `expect(...)` on this line, or the one on the lines before it when the
    // chain was broken up.
    const subject = [lines[at - 2], lines[at - 1], code].join(' ').split('expect(').pop() ?? '';
    if (!A_TIME.test(subject)) return;
    const said = line.includes('//') || /^\s*(\/\/|\*|\/\*)/.test(lines[at - 1] ?? '');
    if (!said) found.push(`${at + 1}: ${line.trim()}`);
  });
  return found;
}

describe('tests that do not flake', () => {
  // This file's own samples of what the rules refuse are not tests that break them.
  const files = testFiles().filter((file) => file !== 'src/test-hygiene.test.ts');

  it('finds the test files it holds to the rules', () => {
    expect(files.length).toBeGreaterThan(300);
    expect(files).toContain('src/app/watch.test.ts');
    expect(files.some(startsProcesses)).toBe(true);
  });

  it('no test of the unit project imports child_process (it belongs in vitest.processes.ts)', () => {
    const offenders = files
      .filter((file) => !startsProcesses(file))
      .map((file) => ({ file, found: spawnImports(readFileSync(join(ROOT, file), 'utf8')) }))
      .filter(({ found }) => found.length > 0)
      .map(({ file, found }) => `${file}: ${found[0]}`);

    expect(
      offenders,
      'start a process? add the file to SPAWNS_PROCESSES in vitest.processes.ts',
    ).toEqual([]);
  });

  it('no wall-clock threshold under 3 s stands without a comment saying what it leaves room for', () => {
    const offenders = files.flatMap((file) =>
      bareThresholds(readFileSync(join(ROOT, file), 'utf8')).map((line) => `${file}:${line}`),
    );

    expect(
      offenders,
      'measure against what it detects, with room for a loaded runner, and say so in a comment',
    ).toEqual([]);
  });

  // The rules above are only worth what they catch: the detectors fail on what they are for.
  describe('the detectors', () => {
    it('see an import of child_process in every spelling, and not a type-only one', () => {
      expect(spawnImports("import { spawn } from 'node:child_process';")).toHaveLength(1);
      expect(spawnImports('import { execFileSync } from "child_process";')).toHaveLength(1);
      expect(spawnImports("const cp = require('node:child_process');")).toHaveLength(1);
      expect(spawnImports("const cp = await import('node:child_process');")).toHaveLength(1);
      expect(spawnImports("import type { ChildProcess } from 'node:child_process';")).toEqual([]);
      expect(spawnImports("import { join } from 'node:path';")).toEqual([]);
    });

    it('see a bare wall-clock threshold under 3 s, and not one that says what it is', () => {
      const bare = '    expect(Date.now() - started).toBeLessThan(1000);';
      expect(bareThresholds(bare)).toHaveLength(1);
      expect(bareThresholds('expect(elapsed).toBeLessThanOrEqual(2_500);')).toHaveLength(1);
      expect(bareThresholds('expect(took).toBeLessThan(300);')).toHaveLength(1);
      // said on its line, or on the line above
      expect(bareThresholds(`${bare} // 20 times what it takes alone`)).toEqual([]);
      expect(bareThresholds(`// 20 times what it takes alone\n${bare}`)).toEqual([]);
      // not a time, or long enough to be a hang detector
      expect(bareThresholds('expect(list.length).toBeLessThan(25);')).toEqual([]);
      expect(bareThresholds('expect(Date.now() - started).toBeLessThan(10_000);')).toEqual([]);
    });
  });
});
