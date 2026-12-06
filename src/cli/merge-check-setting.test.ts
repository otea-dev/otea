import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mergeCheckSetting, setMergeCheck } from '../app/merge-check.ts';
import { openProject } from '../app/project.ts';
import { selectCheckChanges } from '../store/queries.ts';
import { type Cli, cliAt, type TempRepo, tempGitRepo } from './testing.ts';

// The command Otea runs on a merge of main into approved work decides what carries over, so no
// command line sets it, a person's terminal included (a terminal does not prove a person types): the
// desk sets it (src/server/merge-check-setting.test.ts). The command line only reads it.
describe('otea projects check', () => {
  let repo: TempRepo;
  let person: Cli;

  beforeEach(async () => {
    repo = tempGitRepo();
    person = cliAt(repo.dir);
    await person('init', '--local', '--template', 'none');
  }, 120_000);
  afterEach(() => repo.remove());

  const stored = () => {
    const project = openProject(repo.dir);
    try {
      return { setting: mergeCheckSetting(project.db), changes: selectCheckChanges(project.db) };
    } finally {
      project.db.close();
    }
  };

  it('is read, never set, from a terminal or by an agent', { timeout: 60_000 }, async () => {
    expect((await person('projects', 'check')).out).toContain('no check');

    for (const who of [person, cliAt(repo.dir, { OTEA_AGENT: 'quill' })]) {
      for (const argv of [
        ['projects', 'check', 'true'],
        ['projects', 'check', '--clear'],
        ['projects', 'check', '--timeout', '5'],
      ]) {
        const refused = await who(...argv);
        expect(refused.code, argv.join(' ')).not.toBe(0);
      }
    }
    expect(stored().setting).toBeUndefined();
    expect(stored().changes).toEqual([]);
  });

  it('is read by an agent once the desk set it, and the change is signed by the person', async () => {
    const project = openProject(repo.dir);
    try {
      setMergeCheck(
        project.db,
        { command: 'npm ci && npm test', timeoutMs: 90_000 },
        { kind: 'human', name: 'human' },
        '2026-12-06T10:00:00Z',
      );
    } finally {
      project.db.close();
    }

    const shown = await cliAt(repo.dir, { OTEA_AGENT: 'quill' })('projects', 'check');
    expect(shown.out).toContain('npm ci && npm test (up to 90 s)');
    expect(stored().changes).toEqual([
      {
        at: '2026-12-06T10:00:00Z',
        actor: { kind: 'human', name: 'human' },
        command: 'npm ci && npm test',
        timeoutMs: 90_000,
      },
    ]);
  });

  it('is never set by anyone but a person', () => {
    const project = openProject(repo.dir);
    try {
      for (const by of [
        { kind: 'agent' as const, name: 'quill' },
        { kind: 'otea' as const, name: 'otea' },
      ])
        expect(() => setMergeCheck(project.db, { command: 'true' }, by)).toThrow();
      expect(mergeCheckSetting(project.db)).toBeUndefined();
    } finally {
      project.db.close();
    }
  });
});
