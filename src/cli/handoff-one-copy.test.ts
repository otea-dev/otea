import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { COPY_MARK, markOf } from '../app/copy.ts';
import { sendBackItem } from '../app/next.ts';
import { setPaperwork } from '../app/paperwork.ts';
import { openProject } from '../app/project.ts';
import { itsCopy } from './handoff-one.ts';
import type { TempRepo } from './testing.ts';
import { handoffOneWorld } from './testing-handoff-one.ts';

// The copy `otea handoff --commit` acts on: the item's own, never the person's checkout (the rest of
// the command: handoff-one.test.ts).
describe('otea handoff --commit: one command', () => {
  const world = handoffOneWorld();
  const { git, gitIn, write, ok, item, stateOfItem, fieldOf, one, scraps } = world;
  let repo: TempRepo;
  let origin: string;
  beforeEach(() => {
    ({ repo, origin } = world);
  });

  // The person's own checkout, full of what they are working on: one file changed, one staged, one
  // new. Whatever the agent's command does, not one of these is staged, committed or pushed.
  const persons = () => {
    mkdirSync(join(repo.dir, 'src'), { recursive: true });
    writeFileSync(join(repo.dir, 'shared.txt'), 'the person is editing this\n');
    writeFileSync(join(repo.dir, 'staged.txt'), 'staged by the person\n');
    gitIn(repo.dir, 'add', 'staged.txt');
    writeFileSync(join(repo.dir, 'src', 'mine.txt'), 'not committed yet\n');
    return {
      head: gitIn(repo.dir, 'rev-parse', 'HEAD'),
      status: gitIn(repo.dir, 'status', '--porcelain'),
      staged: gitIn(repo.dir, 'diff', '--cached', '--name-only'),
      branch: gitIn(repo.dir, 'branch', '--show-current'),
      remote: gitIn(repo.dir, 'ls-remote', '--heads', origin),
    };
  };
  const untouched = (before: ReturnType<typeof persons>) => {
    expect(gitIn(repo.dir, 'rev-parse', 'HEAD')).toBe(before.head);
    expect(gitIn(repo.dir, 'status', '--porcelain')).toBe(before.status);
    expect(gitIn(repo.dir, 'diff', '--cached', '--name-only')).toBe(before.staged);
    expect(gitIn(repo.dir, 'branch', '--show-current')).toBe(before.branch);
    expect(gitIn(repo.dir, 'ls-remote', '--heads', origin)).toBe(before.remote);
  };

  // What is known to be wrong is refused before anything is written; a worktree the agent made by
  // itself, with no mark of Otea's, is asked for no proof.
  describe('only on a branch nothing says is somebody else’s', () => {
    // The default way: the worker's own `git worktree add` at the item's path.
    const byHand = (id: string, branch: string, from = 'main') => {
      const at = join(repo.dir, '.otea', 'worktrees', id);
      gitIn(repo.dir, 'worktree', 'add', '-q', '-b', branch, at, from);
      world.copy = at;
    };
    const marked = (id: string, branch: string) =>
      writeFileSync(
        markOf(world.copy, COPY_MARK) as string,
        JSON.stringify({ id, branch, base: 'main' }),
      );
    const byDefault = (branch: string) => {
      gitIn(repo.dir, 'push', '-q', 'origin', `main:refs/heads/${branch}`);
      gitIn(repo.dir, 'remote', 'set-head', 'origin', branch);
    };
    const nothingDone = async (id: string, why: RegExp, yourself = false) => {
      write('shared.txt', 'work\n');
      const head = git('rev-parse', 'HEAD');
      const remote = gitIn(repo.dir, 'ls-remote', '--heads', origin);
      const done = await one(id);
      expect(done.code, `${done.out}${done.err}`).not.toBe(0);
      expect(done.err).toMatch(why);
      // Never told to commit on the very branch Otea refuses: only where the branch may be the item's.
      if (yourself) expect(done.err).toContain('commit it yourself');
      else expect(done.err).not.toContain('commit it yourself');
      expect(git('rev-parse', 'HEAD')).toBe(head);
      expect(gitIn(repo.dir, 'ls-remote', '--heads', origin)).toBe(remote);
      expect(stateOfItem(id)).not.toContain('__review');
    };

    it.each(['master', 'develop'])(
      'Otea’s copy switched to %s, typed as its Branch: nothing committed or pushed',
      async (branch) => {
        const id = await item('switched');
        marked(id, 'cambio/switched');
        if (branch === 'develop') byDefault(branch);
        git('switch', '-q', '-c', branch);
        git('push', '-q', '-u', 'origin', branch);
        await ok('update', id, '--field', `Rama=${branch}`);
        await nothingDone(id, /protected or default/);
      },
      90_000,
    );

    it('the worker’s own worktree at the item’s path: next, then its first handoff is accepted', async () => {
      // Where Otea prepares no copy, and an agent that starts as the worker's text says.
      const project = openProject(repo.dir);
      try {
        setPaperwork(project, 'agent', { kind: 'human', name: 'human' });
      } finally {
        project.db.close();
      }
      const id = await item('default', false);
      await ok('release', id);
      const told = await ok(
        ...['next', '--collection', 'Cambios', '--claim', '--as', 'kiln'],
        ...['--model', 'm', '--effort', 'low', '--harness', 'x'],
      );
      expect(told.out).toContain('--commit');
      byHand(id, 'cambio/default');
      write('shared.txt', 'work\n');

      const done = await one(id, '--field', 'Rama=cambio/default', '--as', 'kiln');

      expect(done.code, `${done.out}${done.err}`).toBe(0);
      expect(gitIn(world.copy, 'log', '-1', '--format=%s')).toBe('default');
      expect(gitIn(repo.dir, 'ls-remote', '--heads', origin)).toContain('cambio/default');
      expect(stateOfItem(id)).toContain('__review');
    }, 90_000);

    it.each(['master', 'develop'])(
      'the same on %s: nothing committed or pushed',
      async (branch) => {
        const id = await item('wrong', false);
        if (branch === 'develop') byDefault(branch);
        byHand(id, branch);
        git('push', '-q', 'origin', branch);
        await ok('update', id, '--field', `Rama=${branch}`);
        await nothingDone(id, /protected or default/);
      },
      90_000,
    );

    it('Otea’s copy on another branch than it was made on is taken only with a handoff of it', async () => {
      const id = await item('moved');
      marked(id, 'cambio/old');
      await nothingDone(id, /made on cambio\/old/, true);
      // The same branch, once a handoff recorded it with a commit the base has not.
      marked(id, 'cambio/moved');
      expect((await one(id)).code).toBe(0);
      const project = openProject(repo.dir);
      try {
        sendBackItem(project, {
          id,
          actor: { kind: 'human', name: 'human' },
          channel: 'ui',
          reason: 'once more',
        });
      } finally {
        project.db.close();
      }
      await ok('claim', id);
      marked(id, 'cambio/old');
      write('shared.txt', 'round two\n');
      const again = await one(id);
      expect(again.code, `${again.out}${again.err}`).toBe(0);
    }, 120_000);
  });

  describe('never in the person’s checkout', () => {
    it('on the base, with the item’s Branch empty: refused, not one file of theirs touched', async () => {
      const id = await item('nobranch', false);
      const before = persons();

      const done = await one(id);

      expect(done.code).not.toBe(0);
      expect(done.err).toContain(`${id} has no Rama`);
      expect(done.err).toContain('Nothing was handed in');
      untouched(before);
      expect(fieldOf(id, 'Rama')).toBe('');
      expect(stateOfItem(id)).not.toContain('__review');
    }, 90_000);

    it('on a branch of their own, with the item’s Branch empty: nothing adopted, committed or pushed', async () => {
      const id = await item('adopt', false);
      gitIn(repo.dir, 'switch', '-q', '-c', 'feature/mine');
      const before = persons();

      const done = await one(id);

      expect(done.code).not.toBe(0);
      expect(done.err).toContain(`${id} has no Rama`);
      untouched(before);
      expect(fieldOf(id, 'Rama')).toBe('');
      expect(gitIn(repo.dir, 'ls-remote', '--heads', origin)).not.toContain('feature/mine');
    }, 90_000);

    it('with the Branch the item names checked out in their checkout: refused', async () => {
      const id = await item('theirs', false);
      await ok('update', id, '--field', 'Rama=cambio/theirs');
      gitIn(repo.dir, 'switch', '-q', '-c', 'cambio/theirs');
      const before = persons();

      const done = await one(id);

      expect(done.code).not.toBe(0);
      expect(done.err).toContain('checked out in the main checkout');
      untouched(before);
    }, 90_000);

    it('with the Branch the item names checked out nowhere: refused, and says how to make its copy', async () => {
      const id = await item('nowhere', false);
      await ok('update', id, '--field', 'Rama=cambio/nowhere');
      const before = persons();

      const done = await one(id);

      expect(done.code).not.toBe(0);
      expect(done.err).toContain('no folder has cambio/nowhere checked out');
      expect(done.err).toContain('git worktree add');
      untouched(before);
    }, 90_000);

    it('with the base as the item’s Branch: always refused', async () => {
      const id = await item('base', false);
      await ok('update', id, '--field', 'Rama=main');
      const before = persons();

      const done = await one(id);

      expect(done.code).not.toBe(0);
      expect(done.err).toContain('main is the base');
      untouched(before);
    }, 90_000);

    it('the agent hands in from its copy while their checkout is full of changes: it works the copy and nothing else', async () => {
      const id = await item('own');
      write('shared.txt', 'the agent’s work\n');
      const mine = persons();

      const done = await one(id);

      expect(done.code, `${done.out}${done.err}`).toBe(0);
      expect(gitIn(world.copy, 'log', '-1', '--format=%s')).toBe('own');
      expect(gitIn(world.copy, 'status', '--porcelain')).toBe('');
      untouched({ ...mine, remote: gitIn(repo.dir, 'ls-remote', '--heads', origin) });
      expect(gitIn(repo.dir, 'ls-remote', '--heads', origin)).toContain('refs/heads/cambio/own');
      expect(stateOfItem(id)).toContain('__review');
    }, 90_000);
  });

  // `--commit` acts only in a copy that is the item's beyond doubt: `.otea/worktrees/<its id>` of the
  // main checkout, with no link on the way, holding a branch no other item names. The agent writes the
  // item's Branch, so a branch merely found in a worktree is not enough: the person's own worktree, or
  // another item's copy, may have it checked out with work that is not this item's.
  describe('only in a copy that is the item’s beyond doubt', () => {
    // A linked worktree of the person's, outside the project, on `branch`.
    const theirsOn = (branch: string, folder = 'theirs'): string => {
      const outside = mkdtempSync(join(tmpdir(), 'otea-person-'));
      scraps.push(outside);
      const at = join(outside, folder);
      gitIn(repo.dir, 'worktree', 'add', '-q', '-b', branch, at, 'main');
      return at;
    };
    const dirty = (folder: string) => {
      writeFileSync(join(folder, 'shared.txt'), 'the person is editing this\n');
      writeFileSync(join(folder, 'new.txt'), 'not committed yet\n');
    };
    const intact = (folder: string, head: string) => {
      expect(gitIn(folder, 'rev-parse', 'HEAD')).toBe(head);
      expect(gitIn(folder, 'status', '--porcelain')).toContain('new.txt');
      expect(gitIn(folder, 'diff', '--cached', '--name-only')).toBe('');
      expect(gitIn(repo.dir, 'ls-remote', '--heads', origin)).not.toContain('refs/heads/cambio/p-');
    };
    const refused = (done: { code: number; err: string }) => {
      expect(done.code).not.toBe(0);
      expect(done.err).toContain('commit it yourself');
      expect(done.err).toContain('without --commit');
      expect(done.err).toContain('Nothing was handed in');
    };

    it('the person’s linked worktree on the item’s Branch, with changes: not one file of it staged, committed or pushed', async () => {
      const id = await item('mine', false);
      await ok('update', id, '--field', 'Rama=cambio/p-mine');
      const theirs = theirsOn('cambio/p-mine');
      dirty(theirs);
      const head = gitIn(theirs, 'rev-parse', 'HEAD');

      const done = await one(id);

      refused(done);
      intact(theirs, head);
      expect(stateOfItem(id)).not.toContain('__review');
    }, 90_000);

    it('another item’s copy: the Branch of that item written in this one commits nothing there', async () => {
      const first = await item('first');
      const firstCopy = world.copy;
      write('shared.txt', 'the first item’s work\n');
      write('new.txt', 'not committed yet\n');
      const head = git('rev-parse', 'HEAD');
      world.copy = '';
      const second = await item('second', false);
      await ok('update', second, '--field', 'Rama=cambio/first');

      const done = await one(second);

      refused(done);
      expect(gitIn(firstCopy, 'rev-parse', 'HEAD')).toBe(head);
      expect(gitIn(firstCopy, 'status', '--porcelain')).toContain('new.txt');
      expect(stateOfItem(first)).not.toContain('__review');
    }, 90_000);

    it('a branch that another open item names as well: its copy is not this item’s beyond doubt', async () => {
      const mine = await item('shared');
      write('new.txt', 'not committed yet\n');
      const head = git('rev-parse', 'HEAD');
      const here_ = world.copy;
      world.copy = '';
      const twin = await item('twin', false);
      await ok('update', twin, '--field', 'Rama=cambio/shared');
      world.copy = here_;

      const done = await one(mine);

      refused(done);
      expect(done.err).toContain(twin);
      expect(git('rev-parse', 'HEAD')).toBe(head);
      expect(git('status', '--porcelain')).toContain('new.txt');
    }, 90_000);

    it('two copies on one branch: refused, neither is told apart', async () => {
      const id = await item('dup');
      write('new.txt', 'not committed yet\n');
      const head = git('rev-parse', 'HEAD');
      const outside = mkdtempSync(join(tmpdir(), 'otea-person-'));
      scraps.push(outside);
      gitIn(repo.dir, 'worktree', 'add', '-q', '--force', join(outside, 'second'), 'cambio/dup');

      const done = await one(id);

      refused(done);
      expect(git('rev-parse', 'HEAD')).toBe(head);
      expect(git('status', '--porcelain')).toContain('new.txt');
    }, 90_000);

    it('a folder inside .otea/worktrees that is a link to somewhere else: refused', async () => {
      const id = await item('linked-copy', false);
      await ok('update', id, '--field', 'Rama=cambio/p-link');
      const theirs = theirsOn('cambio/p-link');
      dirty(theirs);
      const head = gitIn(theirs, 'rev-parse', 'HEAD');
      mkdirSync(join(repo.dir, '.otea', 'worktrees'), { recursive: true });
      const link = join(repo.dir, '.otea', 'worktrees', id);
      symlinkSync(theirs, link, 'junction');

      try {
        const done = await one(id);
        refused(done);
        intact(theirs, head);
      } finally {
        rmSync(link, { force: true });
      }
    }, 90_000);

    it('a .otea/worktrees that is itself a link to another folder: the copy is not in the project', async () => {
      const id = await item('linked-folder', false);
      await ok('update', id, '--field', 'Rama=cambio/p-folder');
      const outside = mkdtempSync(join(tmpdir(), 'otea-person-'));
      scraps.push(outside);
      mkdirSync(join(repo.dir, '.otea'), { recursive: true });
      const link = join(repo.dir, '.otea', 'worktrees');
      symlinkSync(outside, link, 'junction');
      try {
        gitIn(repo.dir, 'worktree', 'add', '-q', '-b', 'cambio/p-folder', join(link, id), 'main');
        const there = join(outside, id);
        dirty(there);
        const head = gitIn(there, 'rev-parse', 'HEAD');

        const done = await one(id);

        refused(done);
        intact(there, head);
      } finally {
        rmSync(link, { force: true });
      }
    }, 90_000);

    it('a bare repository with worktrees has no main checkout to hold the item’s copies', async () => {
      const bare = mkdtempSync(join(tmpdir(), 'otea-bare-'));
      scraps.push(bare);
      const gitDir = join(bare, 'repo.git');
      execFileSync('git', ['clone', '-q', '--bare', repo.dir, gitDir], { stdio: 'ignore' });
      const at = join(gitDir, '.otea', 'worktrees', 'CAM-1');
      gitIn(gitDir, 'worktree', 'add', '-q', '-b', 'cambio/b', at, 'main');
      dirty(at);
      const head = gitIn(at, 'rev-parse', 'HEAD');

      expect(() => itsCopy('CAM-1', { name: 'Rama', base: 'main' }, 'cambio/b', at, [])).toThrow(
        /bare/,
      );
      expect(gitIn(at, 'rev-parse', 'HEAD')).toBe(head);
    }, 90_000);

    it('the item’s own copy, in .otea/worktrees/<its id>, is still the one Otea works in', async () => {
      const id = await item('proper');
      write('shared.txt', 'two\n');

      const done = await one(id);

      expect(done.code, `${done.out}${done.err}`).toBe(0);
      expect(gitIn(world.copy, 'log', '-1', '--format=%s')).toBe('proper');
    }, 90_000);
  });
});
