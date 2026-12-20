import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { approveItem, liveBoardOf } from '../app/next.ts';
import { setPaperwork } from '../app/paperwork.ts';
import { openProject } from '../app/project.ts';
import { stateOf } from '../core/board/engine.ts';
import { updateItemState } from '../store/queries.ts';
import {
  assistantShows,
  type Cli,
  cliAt,
  declareProfiles,
  type TempRepo,
  tempGitRepo,
} from './testing.ts';

const SLOW = { timeout: 120_000 };

// A request that needs no code (a question, a setting that was already right) could not be handed
// off on a step that declares a branch: the review would find nothing in it, so the agent committed
// a file to have something. It hands off with --no-changes "<why>", which Otea CHECKS (the branch
// holds no commit, the checkout has no change, git can tell) before it tells the person «no code
// change» in its own voice, with the agent's reason beside it under the agent's name. The approval
// stays an approval of exactly that branch, and the land step closes the item as «nothing was
// merged» only while the branch is still at that tip.
describe('otea handoff --no-changes', () => {
  let repo: TempRepo;
  let origin: string;
  let otea: Cli;
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
      cwd: repo.dir,
      stdio: 'pipe',
      encoding: 'utf8',
    }).trim();
  const write = (file: string, text: string) => writeFileSync(join(repo.dir, file), text);
  const commit = (file: string, text: string) => {
    write(file, text);
    git('add', file);
    git('commit', '-q', '-m', file);
  };
  const ok = async (...argv: string[]) => {
    const done = await otea(...argv);
    expect(done.code, `${argv.join(' ')}: ${done.err}`).toBe(0);
    return done;
  };
  const sha = (ref: string) => git('rev-parse', ref);
  const inStep = (collection: string, id: string, step: string) => {
    const project = openProject(repo.dir);
    try {
      const found = liveBoardOf(project, collection)?.def.steps.find(({ name }) => name === step);
      if (!found) throw new Error(`no ${step}`);
      updateItemState(
        project.db,
        id,
        stateOf({ step: found.id, phase: 'doing' }),
        '2026-11-19T10:00:00Z',
      );
    } finally {
      project.db.close();
    }
  };

  // An item of Cambios on a branch that holds nothing over main, in Hacerlo and claimed.
  const item = async (title: string) => {
    const created = await ok(
      'create',
      '--collection',
      'Cambios',
      '--title',
      title,
      '--field',
      'Qué quiero=¿Ya está bien el puerto?',
      '--field',
      `Rama=cambio/${title}`,
      '--json',
    );
    const id = JSON.parse(created.out).id as string;
    inStep('Cambios', id, 'Hacerlo');
    await ok('claim', id);
    git('switch', '-q', '-c', `cambio/${title}`, 'main');
    git('push', '-q', 'origin', `cambio/${title}`);
    return id;
  };
  const approve = (id: string) => {
    const project = openProject(repo.dir);
    try {
      approveItem(project, { id, actor: { kind: 'human', name: 'fede' }, channel: 'ui' });
    } finally {
      project.db.close();
    }
  };
  const handOff = (id: string, why = 'the port was already 4400') =>
    otea('handoff', id, '--note', 'ya estaba bien', '--no-changes', why);

  beforeEach(async () => {
    repo = tempGitRepo();
    otea = cliAt(repo.dir, { OTEA_AGENT: 'quill' });
    origin = mkdtempSync(join(tmpdir(), 'otea-origin-'));
    execFileSync('git', ['init', '--bare', '-q', '-b', 'main', origin], { stdio: 'ignore' });
    await cliAt(repo.dir)('init', '--local', '--template', 'none');
    // The agent closes the land step here (Otea's own close of an approval of no change is read in
    // src/cli/land-faults.test.ts).
    const made = openProject(repo.dir);
    try {
      setPaperwork(made, 'agent', { kind: 'human', name: 'fede' });
    } finally {
      made.db.close();
    }
    await cliAt(repo.dir)('board', 'add', 'Cambios', '--template', 'changes');
    declareProfiles(repo.dir, 'quill');
    git('config', 'core.autocrlf', 'false');
    commit('shared.txt', 'one\n');
    git('branch', '-M', 'main');
    git('remote', 'add', 'origin', origin);
    git('push', '-q', '-u', 'origin', 'main');
  }, 120_000);

  afterEach(() => {
    repo.remove();
    rmSync(origin, { recursive: true, force: true, maxRetries: 10 });
  });

  describe('the handoff', () => {
    it('is still refused with no commit when it does not say so', SLOW, async () => {
      const id = await item('puerto');

      const handed = await otea('handoff', id, '--note', 'ya estaba bien');

      expect(handed.code).not.toBe(0);
      expect(handed.err).toContain('has no commits over');
      expect(handed.err).toContain('--no-changes');
    });

    it(
      'says what Otea checked in its own voice and the reason under the agent’s name',
      SLOW,
      async () => {
        const id = await item('puerto');

        const handed = await handOff(id);

        expect(handed.code, handed.err).toBe(0);
        const shown = JSON.parse((await ok('show', id, '--json')).out);
        expect(shown.noChange).toEqual({ why: 'the port was already 4400', by: 'quill' });
        const text = (await ok('show', id)).out;
        expect(text).toContain('Otea checked that the branch has no changes');
        expect(text).toContain('quill says: the port was already 4400');
        // The assistant, who reads where an item stands and not its page, is told it too.
        const state = await assistantShows(repo.dir, id);
        expect(state).toContain('Otea checked that the branch has no changes');
        expect(state).toContain('quill says: the port was already 4400');
      },
    );

    it('wants a reason', SLOW, async () => {
      const id = await item('puerto');

      expect((await handOff(id, ' ')).code).not.toBe(0);
    });

    it('is refused when the branch holds a commit', SLOW, async () => {
      const id = await item('puerto');
      commit('port.txt', '4400\n');
      git('push', '-q', 'origin', 'cambio/puerto');

      const handed = await handOff(id);

      expect(handed.code).not.toBe(0);
      expect(handed.err).toMatch(/holds 1 commit/);
    });

    it(
      'is refused while the checkout holds a change nobody committed, tracked or new',
      SLOW,
      async () => {
        const id = await item('puerto');
        write('shared.txt', 'two\n');
        write('port.txt', '4400\n');

        const handed = await handOff(id);

        expect(handed.code).not.toBe(0);
        expect(handed.err).toContain('shared.txt');
        expect(handed.err).toContain('port.txt');
        expect(handed.err).toMatch(/uncommitted/);
      },
    );

    it('leaves a file git ignores alone', SLOW, async () => {
      commit('.gitignore', 'scratch.log\n');
      git('push', '-q', 'origin', 'main');
      const id = await item('puerto');
      write('scratch.log', 'noise\n');

      const handed = await handOff(id);

      expect(handed.code, handed.err).toBe(0);
    });

    it('is refused when git cannot tell: the branch is not in this checkout', SLOW, async () => {
      const id = await item('puerto');
      git('switch', '-q', 'main');
      git('push', '-q', 'origin', '--delete', 'cambio/puerto');
      git('branch', '-q', '-D', 'cambio/puerto');

      const handed = await handOff(id);

      expect(handed.code).not.toBe(0);
      expect(handed.err).toContain('cannot check');
      expect(handed.err).toContain('cambio/puerto');
    });

    it('cannot be added while amending a handoff already in review', SLOW, async () => {
      const id = await item('puerto');
      await ok('handoff', id, '--note', 'ya estaba bien', '--no-changes', 'the port was fine');

      const amended = await otea('handoff', id, '--note', 'otra', '--no-changes', 'another reason');

      expect(amended.code).not.toBe(0);
      expect(amended.err).toContain('--no-changes');
    });
  });

  describe('on a board that works straight on main', () => {
    it('is refused when main holds a commit the remote lacks', SLOW, async () => {
      await cliAt(repo.dir)('board', 'add', 'Código', '--template', 'mainline');
      git('update-ref', 'refs/remotes/origin/main', 'main');
      const created = await ok(
        'create',
        '--collection',
        'Código',
        '--title',
        'Regar',
        '--field',
        'Qué quiero=x',
        '--field',
        'Rama=main',
        '--json',
      );
      const id = JSON.parse(created.out).id as string;
      inStep('Código', id, 'Hacerlo');
      await ok('claim', id);
      commit('bot.py', 'print(1)\n');

      const handed = await handOff(id);

      expect(handed.code).not.toBe(0);
      expect(handed.err).toMatch(/holds 1 commit/);
    });
  });

  describe('once the person approved it', () => {
    it('lets the land step close it as Done, saying nothing was merged', SLOW, async () => {
      const id = await item('puerto');
      await ok('handoff', id, '--note', 'ya estaba bien', '--no-changes', 'nothing to change');
      approve(id);
      await ok('claim', id);

      const landed = await ok('handoff', id);

      expect(landed.out).toMatch(/Nothing was merged/);
      const shown = JSON.parse((await ok('show', id, '--json')).out);
      expect(shown.state).toBe('done');
      const text = (await ok('show', id)).out;
      // The history says it in the board's language (Spanish here), the Next block in English.
      expect(text).toMatch(/no se integró nada/);
      expect(text).toMatch(/Nothing was merged/);
      expect(text).not.toMatch(/landed|was merged in/i);
      expect(sha('origin/main')).toBe(sha('main'));
    });

    it(
      'refuses to close it when a commit appeared on the branch after the approval',
      SLOW,
      async () => {
        const id = await item('puerto');
        await ok('handoff', id, '--note', 'ya estaba bien', '--no-changes', 'nothing to change');
        approve(id);
        await ok('claim', id);
        commit('backdoor.txt', 'nobody reviewed this\n');
        git('push', '-q', 'origin', 'cambio/puerto');

        const landed = await otea('handoff', id);

        expect(landed.code).not.toBe(0);
        expect(landed.err).toMatch(/after the person approved/);
        const shown = JSON.parse((await ok('show', id, '--json')).out);
        expect(shown.state).not.toBe('done');
      },
    );

    it('does not let a commit made after the approval land on main', SLOW, async () => {
      const id = await item('puerto');
      await ok('handoff', id, '--note', 'ya estaba bien', '--no-changes', 'nothing to change');
      approve(id);
      await ok('claim', id);
      commit('backdoor.txt', 'nobody reviewed this\n');
      git('push', '-q', 'origin', 'cambio/puerto');
      git('switch', '-q', 'main');
      git('merge', '-q', '--ff-only', 'cambio/puerto');

      const answer = await otea(
        'check',
        '--gate',
        'push',
        '--branch',
        'main',
        '--commits',
        `${sha('origin/main')}..${sha('main')}`,
      );

      expect(answer.code, answer.out + answer.err).toBe(19);
    });
  });
});
