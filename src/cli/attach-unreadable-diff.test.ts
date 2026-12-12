import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openProject } from '../app/project.ts';
import { selectEvidence } from '../store/queries.ts';
import { type Cli, cliAt, declareProfiles, type TempRepo, tempGitRepo } from './testing.ts';

// A .diff or .patch an agent wrote by hand (no hunks) was accepted, and the person's page showed an
// empty diff. It is refused when attached, with how to make a real one; what git writes passes,
// whatever it holds (a rename, a mode change, a binary file).
describe('attaching a diff nobody can read', () => {
  let repo: TempRepo;
  let otea: Cli;

  const attached = () => {
    const project = openProject(repo.dir);
    try {
      return selectEvidence(project.db, 'CAM-1').length;
    } finally {
      project.db.close();
    }
  };

  beforeEach(async () => {
    repo = tempGitRepo();
    otea = cliAt(repo.dir, { OTEA_AGENT: 'quill' });
    const person = cliAt(repo.dir);
    await person('init', '--template', 'none');
    await person('board', 'add', 'Cambios', '--template', 'changes');
    declareProfiles(repo.dir, 'quill');
    await otea(
      'create',
      '--collection',
      'Cambios',
      '--title',
      'Facturas',
      '--field',
      'Qué quiero=x',
    );
  });

  afterEach(() => repo.remove());

  it.each([
    [
      'a diff written by hand, with no hunk header',
      'fix.diff',
      ['--- a/b.txt', '+++ b/b.txt', '- facturas', '+ recibos', ''].join('\n'),
    ],
    ['a patch that is only prose', 'fix.patch', 'I changed the invoice total to round up.\n'],
    ['a file that only says diff', 'fix.diff', 'diff\n'],
  ])('refuses %s, saying how to make a real one, and stores nothing', async (_, name, text) => {
    repo.write(name, text);

    const { code, err } = await otea('attach', 'CAM-1', name, '--json');

    expect(code).not.toBe(0);
    const { error } = JSON.parse(err);
    expect(error.code).toBe('evidence_not_accepted');
    expect(error.message).toContain(name);
    expect(error.message).toContain('git diff');
    expect(attached()).toBe(0);
  });

  it.each([
    [
      'a unified diff',
      ['diff --git a/b.txt b/b.txt', '--- a/b.txt', '+++ b/b.txt', '@@ -1 +1,2 @@', ' a', '+b', ''],
    ],
    ['one with no git header (diff -u)', ['--- b.txt', '+++ b.txt', '@@ -1 +1 @@', '-a', '+b', '']],
    [
      'a rename with no change in content',
      [
        'diff --git a/old.txt b/new.txt',
        'similarity index 100%',
        'rename from old.txt',
        'rename to new.txt',
        '',
      ],
    ],
    ['a mode change', ['diff --git a/run.sh b/run.sh', 'old mode 100644', 'new mode 100755', '']],
    [
      'a binary file',
      [
        'diff --git a/logo.png b/logo.png',
        'index 1111111..2222222 100644',
        'Binary files a/logo.png and b/logo.png differ',
        '',
      ],
    ],
  ])('takes %s as git writes it', async (_, lines) => {
    repo.write('ok.diff', lines.join('\n'));

    const { code, err } = await otea('attach', 'CAM-1', 'ok.diff');

    expect(err).toBe('');
    expect(code).toBe(0);
    expect(attached()).toBe(1);
  });
});
