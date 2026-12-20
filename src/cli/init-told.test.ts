import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PAPERWORK_TOLD, setPaperwork } from '../app/paperwork.ts';
import { openProject } from '../app/project.ts';
import { cliAt, type TempRepo, tempGitRepo } from './testing.ts';

// Otea tells what it does in a project only where it is true of it: `otea init` run again in a project
// where the agent does the paperwork never says that Otea sets up each agent's copy.
describe('otea init of a project that exists', () => {
  let repo: TempRepo;
  beforeEach(() => {
    repo = tempGitRepo();
  });
  afterEach(() => repo.remove());

  it('tells what Otea does in a project made now, and says nothing of it where the agent does it', async () => {
    const owner = cliAt(repo.dir);
    const first = await owner('init', '--local', '--template', 'none');
    expect(first.out).toContain(PAPERWORK_TOLD);
    const project = openProject(repo.dir);
    try {
      setPaperwork(project, 'agent', { kind: 'human', name: 'human' });
    } finally {
      project.db.close();
    }
    const again = await owner('init', '--local', '--template', 'none');
    expect(again.code, again.err).toBe(0);
    expect(again.out).not.toContain('Otea sets up each agent');
  });
});
