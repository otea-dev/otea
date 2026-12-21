import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { identityMissing } from './git-identity.ts';

// Whether git can sign a commit is asked of git, never read from what a failed commit says (a Mac's git
// said it in Spanish). A git with no identity on every system: an empty home, no global or system
// configuration, nothing in the environment that names a person, and nothing it may work out itself.
describe('whether git can tell who signs a commit', () => {
  const dir = mkdtempSync(join(tmpdir(), 'otea-git-identity-'));
  const home = join(dir, 'home');
  const repo = join(dir, 'repo');
  const saved: Record<string, string | undefined> = {};
  const set = (name: string, value: string | undefined) => {
    saved[name] = process.env[name];
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  };
  beforeAll(() => {
    mkdirSync(home);
    mkdirSync(repo);
    writeFileSync(join(dir, 'gitconfig'), '[user]\n\tuseConfigOnly = true\n');
    set('GIT_CONFIG_GLOBAL', join(dir, 'gitconfig'));
    set('GIT_CONFIG_NOSYSTEM', '1');
    for (const name of ['HOME', 'USERPROFILE', 'XDG_CONFIG_HOME']) set(name, home);
    for (const name of [
      'EMAIL',
      'GIT_AUTHOR_NAME',
      'GIT_AUTHOR_EMAIL',
      'GIT_COMMITTER_NAME',
      'GIT_COMMITTER_EMAIL',
    ])
      set(name, undefined);
    execFileSync('git', ['init', '-q', repo], { stdio: 'ignore' });
  });
  afterAll(() => {
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    rmSync(dir, { recursive: true, force: true, maxRetries: 10 });
  });

  it('is missing with no name and email, and not once both are set', () => {
    expect(identityMissing(repo)).toBe(true);
    execFileSync('git', ['config', 'user.name', 't'], { cwd: repo });
    expect(identityMissing(repo)).toBe(true);
    execFileSync('git', ['config', 'user.email', 't@example.test'], { cwd: repo });
    expect(identityMissing(repo)).toBe(false);
  });
});
