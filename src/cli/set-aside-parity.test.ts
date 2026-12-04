import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { liveBoardOf } from '../app/next.ts';
import { openProject } from '../app/project.ts';
import { stateOf } from '../core/board/engine.ts';
import { updateItemState } from '../store/queries.ts';
import { type Cli, cliAt, declareProfiles, type TempRepo, tempGitRepo } from './testing.ts';

// D-419521 (batch rc10, n5 and u6): a worker set two items aside for later and the desk said so, but
// `otea list`, `show` and `pending` showed them as ordinary waiting work. What an item's state is
// has one answer, and the CLI says it as the desk does.
describe('an item set aside for later, on the command line', () => {
  let repo: TempRepo;
  let otea: Cli;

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
    const project = openProject(repo.dir);
    try {
      const doit = liveBoardOf(project, 'Cambios')?.def.steps.find(
        ({ name }) => name === 'Hacerlo',
      );
      if (!doit) throw new Error('no Hacerlo');
      updateItemState(
        project.db,
        'CAM-1',
        stateOf({ step: doit.id, phase: 'doing' }),
        '2026-11-18T10:00:00Z',
      );
    } finally {
      project.db.close();
    }
    expect((await otea('claim', 'CAM-1')).code).toBe(0);
  });

  afterEach(() => repo.remove());

  it('says set aside in list, show and pending, as the desk does, and not when it is not', async () => {
    expect((await otea('release', 'CAM-1', '--later', '--quote', 'leave it for later')).code).toBe(
      0,
    );

    const listed = await otea('list');
    expect(listed.out).toMatch(/CAM-1.*set aside/);
    const data = JSON.parse((await otea('list', '--json')).out) as {
      id: string;
      setAside?: { by: string };
    }[];
    expect(data.find(({ id }) => id === 'CAM-1')?.setAside?.by).toBe('quill');

    const shown = await otea('show', 'CAM-1');
    expect(shown.out).toMatch(/set aside for later by quill/);

    const pending = await otea('pending');
    expect(pending.out).toMatch(/Set aside for later.*CAM-1/);
    expect(pending.out).toMatch(/no agent takes (it|them)/i);

    // Taken up again, it reads as ordinary work again, everywhere.
    expect((await otea('claim', 'CAM-1')).code).toBe(0);
    expect((await otea('list')).out).not.toContain('set aside');
    expect((await otea('show', 'CAM-1')).out).not.toContain('set aside for later by');
    expect((await otea('pending')).out).not.toContain('Set aside');
  });
});
