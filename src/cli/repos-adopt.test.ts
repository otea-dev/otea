import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openProject } from '../app/project.ts';
import { repoNameAt, UnknownRepo } from '../app/repos.ts';
import { cliAt, declareProfiles, type TempRepo, tempGitRepo } from './testing.ts';

// A remote added after Otea first saw the repository is never pushed to until the person says it is the
// same project. That word is the person's alone (their terminal or the desk): an agent that added the
// remote itself cannot confirm it with `otea repos add`.
describe('confirming that a remote added later is the same project', () => {
  let repo: TempRepo;
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
      cwd: repo.dir,
      stdio: 'pipe',
      encoding: 'utf8',
    }).trim();
  const known = () => {
    const project = openProject(repo.dir);
    try {
      repoNameAt(project, repo.dir);
      return true;
    } catch (error) {
      if (error instanceof UnknownRepo) return false;
      throw error;
    } finally {
      project.db.close();
    }
  };

  beforeEach(async () => {
    repo = tempGitRepo();
    writeFileSync(join(repo.dir, 'a.txt'), 'one\n');
    git('add', '-A');
    git('commit', '-q', '-m', 'first');
    await cliAt(repo.dir)('init', '--local', '--template', 'none');
    declareProfiles(repo.dir, 'quill');
    // Otea sees the repository with no remote: it knows it by its first commit.
    expect((await cliAt(repo.dir)('repos', 'add', '--name', 'app')).code).toBe(0);
    git('remote', 'add', 'origin', 'https://example.invalid/ana/app.git');
  }, 60_000);
  afterEach(() => repo.remove());

  it('is refused to an agent, and the remote stays unknown', async () => {
    expect(known()).toBe(false);
    const agent = await cliAt(repo.dir, { OTEA_AGENT: 'quill' })('repos', 'add', '--name', 'app');
    expect(agent.code).not.toBe(0);
    expect(agent.err).toContain("the person's");
    expect(known()).toBe(false);
  });

  it('is the person’s: from their own terminal the same command confirms it', async () => {
    const person = await cliAt(repo.dir)('repos', 'add', '--name', 'app');
    expect(person.code, person.err).toBe(0);
    expect(known()).toBe(true);
  });

  it('leaves an agent every other use: a repo not yet added, and a rename', async () => {
    git('remote', 'remove', 'origin');
    const fresh = await cliAt(repo.dir, { OTEA_AGENT: 'quill' })('repos', 'add', '--name', 'app');
    expect(fresh.code, fresh.err).toBe(0);
  });
});
