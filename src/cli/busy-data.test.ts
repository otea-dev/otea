import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { agentSessionAmong, canBeRead } from './noted-sessions.ts';

// The files a command reads to see whether an agent's session runs it. A command that goes on
// without one that cannot be read never goes on without one that is only busy.
describe('a data file that is busy, or damaged', () => {
  let home: string;
  let folder: string;
  let held: DatabaseSync | undefined;

  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'otea-busy-home-'));
    folder = mkdtempSync(join(tmpdir(), 'otea-busy-repo-'));
    mkdirSync(join(folder, '.otea'));
    vi.stubEnv('OTEA_HOME', home);
  });

  afterEach(() => {
    held?.close();
    held = undefined;
    vi.unstubAllEnvs();
    rmSync(home, { recursive: true, force: true, maxRetries: 10 });
    rmSync(folder, { recursive: true, force: true, maxRetries: 10 });
  });

  const hold = (path: string) => {
    held = new DatabaseSync(path);
    held.exec('CREATE TABLE t (x); BEGIN EXCLUSIVE');
  };
  const everything = () => true;
  const asked = () => agentSessionAmong(folder, [], everything);

  it('does not go on without a project’s data that is busy', () => {
    const database = join(folder, '.otea', 'otea.db');
    hold(database);

    expect(canBeRead(database)).toBe(true);
    expect(asked).toThrow('could not read a project');
  }, 40_000);

  it('does not go on without a list of projects that is busy', () => {
    hold(join(home, 'registry.db'));

    expect(asked).toThrow('registry.db');
  }, 40_000);

  it.each([
    ['a list of projects', () => join(home, 'registry.db')],
    ['a project’s data', () => join(folder, '.otea', 'otea.db')],
  ])('ends a refusal over %s at restoring it from a copy', (_what, path) => {
    writeFileSync(path(), 'not a database, whatever its name says');

    expect(() => agentSessionAmong(folder, [])).toThrow(/restore (it|that file) from a copy$/);
  });
});
