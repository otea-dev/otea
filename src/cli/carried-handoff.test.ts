import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { liveBoardOf } from '../app/next.ts';
import { openProject } from '../app/project.ts';
import { stateOf } from '../core/board/engine.ts';
import { updateItemState } from '../store/queries.ts';
import {
  assistantShows,
  type Cli,
  cliAt,
  declareProfiles,
  SEED_TIMEOUT_MS,
  type SeededRepo,
  seededLocalRepo,
  type TempRepo,
} from './testing.ts';

// An approval brings what the branch holds into main, and that can be a colleague's commits the
// agent merged in: the diff shows changes, not whose they are (study cmp-rc21, Y04). The handoff
// records the commits of other branches its tip carries; a merge of main alone carries none.
describe('a handoff of a branch that carries commits of another branch', () => {
  let seeded: SeededRepo;
  let repo: TempRepo;
  let otea: Cli;
  const gitAs =
    (dir: string, who = 't') =>
    (...args: string[]) =>
      execFileSync('git', ['-c', `user.name=${who}`, '-c', `user.email=${who}@t`, ...args], {
        cwd: dir,
        stdio: 'pipe',
        encoding: 'utf8',
      }).trim();
  const changeAs =
    (dir: string, who = 't') =>
    (file: string, text: string) => {
      writeFileSync(join(dir, file), text);
      gitAs(dir, who)('add', file);
      gitAs(dir, who)('commit', '-q', '-m', `${file} by ${who}`);
    };
  const BRANCH = 'cambio/1-regar';
  const THEIRS = 'colleague/price-format';

  // CAM-1 claimed in Hacerlo on BRANCH, which holds its own commit, with its diff attached; the
  // colleague's branch THEIRS holds two commits by Ravi and is CAM-2's own branch. Not handed off.
  beforeAll(async () => {
    seeded = await seededLocalRepo(async (dir) => {
      const agent = cliAt(dir, { OTEA_AGENT: 'quill' });
      const person = cliAt(dir);
      const git = gitAs(dir);
      await person('init', '--local', '--template', 'none');
      await person('board', 'add', 'Cambios', '--template', 'changes');
      declareProfiles(dir, 'quill');
      for (const [title, branch] of [
        ['Regar', BRANCH],
        ['Formato', THEIRS],
      ] as const) {
        await agent(
          'create',
          '--collection',
          'Cambios',
          '--title',
          title,
          '--field',
          'Qué quiero=x',
          '--field',
          `Rama=${branch}`,
        );
      }
      changeAs(dir)('a.txt', 'root\n');
      git('branch', '-M', 'main');
      git('update-ref', 'refs/remotes/origin/main', 'main');
      git('checkout', '-q', '-b', THEIRS);
      changeAs(dir, 'Ravi')('format.txt', 'one\n');
      changeAs(dir, 'Ravi')('format2.txt', 'two\n');
      git('update-ref', `refs/remotes/origin/${THEIRS}`, THEIRS);
      git('checkout', '-q', 'main');
      git('checkout', '-q', '-b', BRANCH);
      changeAs(dir)('b.txt', 'regar\n');
      git('update-ref', `refs/remotes/origin/${BRANCH}`, BRANCH);
      const project = openProject(dir);
      try {
        const doit = liveBoardOf(project, 'Cambios')?.def.steps.find(
          ({ name }) => name === 'Hacerlo',
        );
        if (!doit) throw new Error('no Hacerlo');
        updateItemState(
          project.db,
          'CAM-1',
          stateOf({ step: doit.id, phase: 'doing' }),
          '2026-11-19T10:00:00Z',
        );
      } finally {
        project.db.close();
      }
      writeFileSync(join(dir, 'regar.diff'), 'diff --git a/b.txt b/b.txt\n+regar\n');
      expect((await agent('claim', 'CAM-1')).code).toBe(0);
      expect((await agent('attach', 'CAM-1', 'regar.diff')).code).toBe(0);
    });
  }, SEED_TIMEOUT_MS);

  afterAll(() => seeded.remove());

  beforeEach(() => {
    repo = seeded.fresh();
    otea = cliAt(repo.dir, { OTEA_AGENT: 'quill' });
  });

  afterEach(() => repo.remove());

  const mergeIn = (branch: string) => {
    const git = gitAs(repo.dir);
    git('merge', '-q', '--no-ff', '-m', `merge ${branch}`, branch);
    git('update-ref', `refs/remotes/origin/${BRANCH}`, BRANCH);
  };

  const carries =
    'CAM-1 carries 2 commits by Ravi from colleague/price-format, the branch of CAM-2 (Formato)';

  it('says in the reply whose commits ride along, and from which branch and item', async () => {
    mergeIn(THEIRS);

    const handed = await otea('handoff', 'CAM-1', '--note', 'regar');

    expect(handed.code, handed.err).toBe(0);
    expect(handed.out).toContain(`Note: ${carries}`);
    expect(handed.out).toContain('Otea lists only the branches this checkout can see');
  });

  it('is said again by show and by pending, with the branches as data', async () => {
    mergeIn(THEIRS);
    expect((await otea('handoff', 'CAM-1', '--note', 'regar')).code).toBe(0);

    expect((await otea('show', 'CAM-1')).out).toContain(carries);
    // The assistant, who reads where an item stands and not its page, is warned of it too.
    const state = await assistantShows(repo.dir, 'CAM-1');
    expect(state).toContain(carries);
    // The step by its name on the board, as the page says it, never the hidden id.
    expect(state).toMatch(/^state: Hacerlo/m);
    expect((await otea('pending')).out).toContain(carries);
    expect(JSON.parse((await otea('show', 'CAM-1', '--json')).out).carried).toEqual([
      {
        branch: THEIRS,
        count: 2,
        authors: ['Ravi'],
        item: { id: 'CAM-2', title: 'Formato' },
      },
    ]);
  });

  it('lists nothing for a merge of main alone, however much main moved', async () => {
    const git = gitAs(repo.dir);
    git('checkout', '-q', 'main');
    changeAs(repo.dir, 'Dana')('main.txt', 'landed\n');
    git('update-ref', 'refs/remotes/origin/main', 'main');
    git('checkout', '-q', BRANCH);
    mergeIn('main');

    const handed = await otea('handoff', 'CAM-1', '--note', 'regar');

    expect(handed.code, handed.err).toBe(0);
    expect(handed.out).not.toContain('carries');
    expect(JSON.parse((await otea('show', 'CAM-1', '--json')).out).carried).toBeUndefined();
  });

  it('lists nothing for a branch with only its own work', async () => {
    const handed = await otea('handoff', 'CAM-1', '--note', 'regar');

    expect(handed.code, handed.err).toBe(0);
    expect(handed.out).not.toContain('carries');
  });
});
