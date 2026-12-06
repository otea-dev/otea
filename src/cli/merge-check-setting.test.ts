import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type Cli, cliAt, type TempRepo, tempGitRepo } from './testing.ts';

// The command Otea runs on a merge of main into approved work is the person's to set: an agent that
// could set it could make any merge pass. An agent reads it, the person sets and removes it.
describe('otea projects check', () => {
  let repo: TempRepo;
  let person: Cli;

  beforeEach(async () => {
    repo = tempGitRepo();
    person = cliAt(repo.dir);
    await person('init', '--local', '--template', 'none');
  }, 120_000);
  afterEach(() => repo.remove());

  it('is set and removed by the person, and only read by an agent', {
    timeout: 60_000,
  }, async () => {
    expect((await person('projects', 'check')).out).toContain('no check');

    const set = await person('projects', 'check', 'npm ci && npm test', '--timeout', '90');
    expect(set.code, set.err).toBe(0);
    expect(set.out).toContain('npm ci && npm test (up to 90 s)');

    const agent = cliAt(repo.dir, { OTEA_AGENT: 'quill' });
    expect((await agent('projects', 'check')).out).toContain('npm ci && npm test');
    const refused = await agent('projects', 'check', 'true');
    expect(refused.code).not.toBe(0);
    expect(refused.err).toContain("the person's choice");
    expect((await person('projects', 'check', '--json')).out).toContain('npm ci && npm test');

    const cleared = await person('projects', 'check', '--clear');
    expect(cleared.out).toContain('no check');
    expect(JSON.parse((await person('projects', 'check', '--json')).out).check).toBeNull();
  });
});
