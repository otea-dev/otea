import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getItem } from '../app/items.ts';
import { approveItem, liveBoardOf, sendBackItem } from '../app/next.ts';
import { leaveNote } from '../app/notes.ts';
import { setPaperwork } from '../app/paperwork.ts';
import { openProject } from '../app/project.ts';
import { stateOf } from '../core/board/engine.ts';
import { saveStartedOne, selectEvidence, updateItemState } from '../store/queries.ts';
import { itsCopy } from './handoff-one.ts';
import {
  type Cli,
  cliAt,
  declareProfiles,
  removeOnceReleased,
  type TempRepo,
  tempGitRepo,
} from './testing.ts';

// `otea handoff` as one command: the commit, the diff, the outputs and pictures, effort and impact
// and the answers to the person's notes, then the handoff. Any refusal hands nothing in and says the
// same command is to be run again. An agent that works the old way is not touched by it. Otea acts
// only on the item's own copy (a worktree of its branch), never on the person's checkout.
describe('otea handoff --commit: one command', () => {
  let repo: TempRepo;
  let origin: string;
  // Folders a test made outside the repository: taken away whether it passed or failed.
  const scraps: string[] = [];
  // Where the agent works: the item's own copy once there is one, else the person's checkout.
  let copy = '';
  const here = () => (copy === '' ? repo.dir : copy);
  const otea: Cli = (...argv) => cliAt(here(), { OTEA_AGENT: 'quill' })(...argv);
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
      cwd: here(),
      stdio: 'pipe',
      encoding: 'utf8',
    }).trim();
  const gitIn = (cwd: string, ...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
      cwd,
      stdio: 'pipe',
      encoding: 'utf8',
    }).trim();
  const write = (file: string, text: string) => {
    mkdirSync(join(here(), file, '..'), { recursive: true });
    writeFileSync(join(here(), file), text);
  };
  const ok = async (...argv: string[]) => {
    const done = await otea(...argv);
    expect(done.code, `${argv.join(' ')}: ${done.err}`).toBe(0);
    return done;
  };
  const inStep = (item: string, step: string) => {
    const project = openProject(repo.dir);
    try {
      const found = liveBoardOf(project, 'Cambios')?.def.steps.find(({ name }) => name === step);
      if (!found) throw new Error(`no ${step}`);
      updateItemState(
        project.db,
        item,
        stateOf({ step: found.id, phase: 'doing' }),
        '2026-11-19T10:00:00Z',
      );
    } finally {
      project.db.close();
    }
  };
  // An item of Cambios in Hacerlo, claimed, with its own copy: a worktree of its branch.
  const item = async (title: string, branch = true) => {
    const created = await ok(
      'create',
      '--collection',
      'Cambios',
      '--title',
      title,
      '--field',
      'Qué quiero=otro puerto',
      ...(branch ? ['--field', `Rama=cambio/${title}`] : []),
      '--json',
    );
    const id = JSON.parse(created.out).id as string;
    inStep(id, 'Hacerlo');
    await ok('claim', id);
    if (branch) {
      const at = join(repo.dir, '.otea', 'worktrees', id);
      gitIn(repo.dir, 'worktree', 'add', '-q', '-b', `cambio/${title}`, at, 'main');
      copy = at;
      git('push', '-q', 'origin', `cambio/${title}`);
    }
    return id;
  };

  beforeEach(async () => {
    copy = '';
    repo = tempGitRepo();
    origin = mkdtempSync(join(tmpdir(), 'otea-origin-'));
    execFileSync('git', ['init', '--bare', '-q', '-b', 'main', origin], { stdio: 'ignore' });
    await cliAt(repo.dir)('init', '--local', '--template', 'none');
    await cliAt(repo.dir)('board', 'add', 'Cambios', '--template', 'changes');
    declareProfiles(repo.dir, 'quill');
    git('config', 'core.autocrlf', 'false');
    // The command commits as whoever works there: a computer with no identity of its own (CI) has none.
    git('config', 'user.name', 't');
    git('config', 'user.email', 't@t');
    write('shared.txt', 'one\n');
    git('add', 'shared.txt');
    git('commit', '-q', '-m', 'first');
    git('branch', '-M', 'main');
    git('remote', 'add', 'origin', origin);
    git('push', '-q', '-u', 'origin', 'main');
  }, 120_000);

  afterEach(async () => {
    // A hook git was stopped in goes on until it ends by itself, and on Windows holds the folder.
    await removeOnceReleased(repo.dir);
    rmSync(origin, { recursive: true, force: true, maxRetries: 10 });
    for (const folder of scraps.splice(0))
      rmSync(folder, { recursive: true, force: true, maxRetries: 10 });
  });

  const stateOfItem = (id: string) => {
    const project = openProject(repo.dir);
    try {
      return getItem(project, id).state;
    } finally {
      project.db.close();
    }
  };
  const fieldOf = (id: string, name: string) => {
    const project = openProject(repo.dir);
    try {
      return String(getItem(project, id).fields[name] ?? '');
    } finally {
      project.db.close();
    }
  };
  const evidenceOf = (id: string) => {
    const project = openProject(repo.dir);
    try {
      return selectEvidence(project.db, id);
    } finally {
      project.db.close();
    }
  };
  const last = () => git('log', '-1', '--format=%s');
  const count = () => Number(git('rev-list', '--count', 'HEAD'));
  const one = (id: string, ...more: string[]) =>
    otea(
      'handoff',
      id,
      '--commit',
      '--push',
      '--note',
      'cambié el puerto; probé con curl; nada más',
      ...more,
    );

  // The hand-in ends at once, so a refusal is read by who ran it, and its answer gives the one wait.
  it('gives an agent that started the new way the wait for this item, once it is handed in', async () => {
    const id = await item('told');
    write('shared.txt', 'two\n');
    const project = openProject(repo.dir);
    try {
      saveStartedOne(project.db, 'quill', true);
    } finally {
      project.db.close();
    }

    const refused = await one(id, '--reply', '9=no such note');
    expect(refused.code).not.toBe(0);
    expect(refused.out).not.toContain(`otea wait ${id}`);

    const done = await one(id);
    expect(done.code, done.err).toBe(0);
    expect(done.out).toContain(`Now wait for the person: otea wait ${id} --as quill`);
    expect(done.out).not.toContain('--unclaimed');
  }, 90_000);

  it('commits what is in the copy, attaches the diff and the output, sets the fields and hands in', async () => {
    const id = await item('port');
    write('shared.txt', 'two\n');
    write('new.txt', 'a new file\n');
    write(`.otea/tmp/${id}/curl.txt`, '200 OK\n');
    const before = count();

    const done = await one(
      id,
      '--attach',
      `Salida de las pruebas=.otea/tmp/${id}/curl.txt`,
      '--field',
      'Esfuerzo=pequeño',
      '--field',
      'Impacto=media',
    );

    expect(done.code, `${done.out}${done.err}`).toBe(0);
    expect(count()).toBe(before + 1);
    expect(last()).toBe('port');
    expect(git('show', '--name-only', '--format=', 'HEAD').split('\n').sort()).toEqual([
      'new.txt',
      'shared.txt',
    ]);
    expect(git('status', '--porcelain')).toBe('');
    expect(done.out).toContain('Committed 2 files as');
    expect(done.out).toContain('.otea/ is never committed');
    expect(done.out).toContain('Attached the diff');
    expect(stateOfItem(id)).toContain('__review');
    const shown = await ok('show', id);
    expect(shown.out).toContain('changes.diff');
    expect(shown.out).toContain('curl.txt');
  }, 90_000);

  it('takes a caption with an attached file: the command that made it', async () => {
    const id = await item('captioned');
    write('shared.txt', 'two\n');
    write(`.otea/tmp/${id}/curl.txt`, '200 OK\n');

    const done = await one(
      id,
      '--attach',
      `Salida de las pruebas=.otea/tmp/${id}/curl.txt::curl -s localhost:4400 | head -1`,
    );

    expect(done.code, `${done.out}${done.err}`).toBe(0);
    const curl = evidenceOf(id).find(({ filename }) => filename === 'curl.txt');
    expect(curl?.caption).toBe('curl -s localhost:4400 | head -1');
  }, 90_000);

  it('refuses a new file that looks like a secret, commits nothing and says to run the same command', async () => {
    const id = await item('secret');
    write('shared.txt', 'two\n');
    write('.env', 'TOKEN=abc\n');
    const before = count();

    const done = await one(id);

    expect(done.code).not.toBe(0);
    expect(done.err).toContain('.env looks like a secret and is not in git');
    expect(done.err).toContain('Nothing was handed in: fix that and run the same command again.');
    expect(count()).toBe(before);
    expect(stateOfItem(id)).not.toContain('__review');

    // The file taken away, the same command goes through.
    rmSync(join(here(), '.env'));
    const again = await one(id);
    expect(again.code, `${again.out}${again.err}`).toBe(0);
    expect(count()).toBe(before + 1);
  }, 90_000);

  it('refuses a file that holds a key or a token in the lines it adds, whatever it is called, and leaves the index as it was', async () => {
    const id = await item('leak');
    write(
      'notes.txt',
      `my notes\n-----BEGIN RSA PRIVATE KEY-----\nabc\n-----END RSA PRIVATE KEY-----\n`,
    );
    write('shared.txt', 'two\n');
    const before = count();

    const done = await one(id);

    expect(done.code).not.toBe(0);
    expect(done.err).toContain('notes.txt holds what looks like a secret');
    expect(done.err).toContain('run the same command again');
    expect(done.err).not.toContain('BEGIN RSA');
    expect(count()).toBe(before);
    expect(git('diff', '--cached', '--name-only')).toBe('');
    expect(stateOfItem(id)).not.toContain('__review');

    rmSync(join(here(), 'notes.txt'));
    const again = await one(id);
    expect(again.code, `${again.out}${again.err}`).toBe(0);
    expect(count()).toBe(before + 1);
  }, 90_000);

  it('runs the project’s own hooks, never skips them, and a hook that refuses refuses the handoff', async () => {
    const id = await item('hooked');
    write('shared.txt', 'two\n');
    const hook = join(repo.dir, '.git', 'hooks', 'pre-commit');
    writeFileSync(hook, '#!/bin/sh\necho "lint: no semicolons" >&2\nexit 1\n', { mode: 0o755 });
    const before = count();

    const done = await one(id);

    expect(done.code).not.toBe(0);
    expect(done.err).toContain('The commit was refused');
    expect(done.err).toContain('lint: no semicolons');
    expect(done.err).toContain('run the same command again');
    expect(count()).toBe(before);
    expect(stateOfItem(id)).not.toContain('__review');

    rmSync(hook);
    const again = await one(id);
    expect(again.code, `${again.out}${again.err}`).toBe(0);
    expect(count()).toBe(before + 1);
  }, 90_000);

  it('shows what a hook that writes to stdout said', async () => {
    const id = await item('chatty');
    write('shared.txt', 'two\n');
    const hook = join(repo.dir, '.git', 'hooks', 'pre-commit');
    writeFileSync(hook, '#!/bin/sh\necho "formatted 1 file"\nexit 0\n', { mode: 0o755 });

    const done = await one(id);

    expect(done.code, `${done.out}${done.err}`).toBe(0);
    expect(done.out).toContain('formatted 1 file');
  }, 90_000);

  it('shows what a hook that refuses said on stdout too', async () => {
    const id = await item('loud');
    write('shared.txt', 'two\n');
    const hook = join(repo.dir, '.git', 'hooks', 'pre-commit');
    writeFileSync(hook, '#!/bin/sh\necho "lint: 3 errors"\necho "and a warning" >&2\nexit 1\n', {
      mode: 0o755,
    });

    const refused = await one(id);

    expect(refused.code).not.toBe(0);
    expect(refused.err).toContain('lint: 3 errors');
    expect(refused.err).toContain('and a warning');
  }, 90_000);

  it('never lets git ask for a password, and a commit that takes too long is refused', async () => {
    const id = await item('limits');
    write('shared.txt', 'two\n');
    const push = join(repo.dir, '.git', 'hooks', 'pre-push');
    writeFileSync(push, '#!/bin/sh\necho "prompt=$GIT_TERMINAL_PROMPT" >&2\nexit 1\n', {
      mode: 0o755,
    });

    const pushed = await one(id);

    expect(pushed.code).not.toBe(0);
    expect(pushed.err).toContain('The push of cambio/limits was refused');
    expect(pushed.err).toContain('prompt=0');

    rmSync(push);
    write('shared.txt', 'three\n');
    const slow = join(repo.dir, '.git', 'hooks', 'pre-commit');
    // The hook says when it got to its end: a hook that outlives the limit is a hook left running.
    const finished = join(origin, 'hook-finished').replace(/\\/g, '/');
    writeFileSync(slow, `#!/bin/sh\nsleep 3\necho x > "${finished}"\n`, { mode: 0o755 });
    process.env.OTEA_GIT_LIMIT_MS = '1500';
    try {
      const late = await one(id);
      expect(late.code).not.toBe(0);
      expect(late.err).toContain('took longer than');
      expect(late.err).toContain('run the same command again');
      // The whole tree was ended at the limit, the hook too: it never reaches its end.
      await new Promise((resume) => setTimeout(resume, 4000));
      expect(existsSync(finished)).toBe(false);
    } finally {
      delete process.env.OTEA_GIT_LIMIT_MS;
    }
  }, 90_000);

  it('refuses a file outside the copy and writes nothing', async () => {
    const id = await item('outside');
    write('shared.txt', 'two\n');
    const stray = join(origin, 'secret.txt');
    writeFileSync(stray, 'x');
    const before = count();

    const done = await one(id, '--attach', stray);

    expect(done.code).not.toBe(0);
    expect(done.err).toContain('is outside the copy of the project');
    expect(count()).toBe(before);
    expect(git('status', '--porcelain')).toContain('shared.txt');
  }, 90_000);

  it('answers the person’s notes in the same command', async () => {
    const id = await item('noted');
    write('shared.txt', 'two\n');
    const project = openProject(repo.dir);
    try {
      leaveNote(project, {
        id,
        text: 'use 4400',
        actor: { kind: 'human', name: 'fede' },
        channel: 'ui',
      });
    } finally {
      project.db.close();
    }

    const done = await one(id, '--reply', '1=done, it is 4400');

    expect(done.code, `${done.out}${done.err}`).toBe(0);
    expect(done.out).toContain('Answered note 1');
    const shown = await ok('show', id);
    expect(shown.out).toContain('done, it is 4400');
  }, 90_000);

  it('leaves an agent that works the old way as it was: nothing is committed without --commit', async () => {
    const id = await item('old');
    write('shared.txt', 'two\n');
    git('add', 'shared.txt');
    git('commit', '-q', '-m', 'my own commit');
    git('push', '-q', 'origin', 'cambio/old');
    write('left.txt', 'not committed, and not Otea’s to commit\n');
    write(`.otea/tmp/${id}/changes.diff`, git('diff', 'main...HEAD'));
    await ok('attach', id, `.otea/tmp/${id}/changes.diff`);

    const done = await otea('handoff', id, '--note', 'cambié el puerto; probé con curl; nada más');

    expect(done.code, `${done.out}${done.err}`).toBe(0);
    expect(last()).toBe('my own commit');
    expect(git('status', '--porcelain')).toContain('left.txt');
    expect(done.out).not.toContain('Committed');
    expect(existsSync(join(here(), 'left.txt'))).toBe(true);
  }, 90_000);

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
      expect(gitIn(copy, 'log', '-1', '--format=%s')).toBe('own');
      expect(gitIn(copy, 'status', '--porcelain')).toBe('');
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
      const firstCopy = copy;
      write('shared.txt', 'the first item’s work\n');
      write('new.txt', 'not committed yet\n');
      const head = git('rev-parse', 'HEAD');
      copy = '';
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
      const here_ = copy;
      copy = '';
      const twin = await item('twin', false);
      await ok('update', twin, '--field', 'Rama=cambio/shared');
      copy = here_;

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
      expect(gitIn(copy, 'log', '-1', '--format=%s')).toBe('proper');
    }, 90_000);
  });

  describe('what it will not commit', () => {
    it.each([
      '.envrc',
      '.pypirc',
      '.git-credentials',
      'infra/prod.tfvars',
      'infra/prod.auto.tfvars.json',
      '.pgpass',
      'deploy.p8',
    ])(
      'a new file named like a secret (%s) is refused, and the examples of such files are not',
      async (name) => {
        const id = await item(`named-${name.replace(/\W/g, '')}`);
        write('shared.txt', 'two\n');
        write(name, 'x=1\n');
        const before = count();

        const done = await one(id);

        expect(done.code).not.toBe(0);
        expect(done.err).toContain(`${name} looks like a secret`);
        expect(count()).toBe(before);

        // Its example, a file of names with no values, is code.
        rmSync(join(here(), name));
        write(`${name}.example`, 'x=\n');
        const fine = await one(id);
        expect(fine.code, `${fine.out}${fine.err}`).toBe(0);
        expect(git('show', '--name-only', '--format=', 'HEAD')).toContain(`${name}.example`);
      },
      120_000,
    );

    it('takes each path as it is written, never as a pattern: [l]ib/x.txt does not stage lib/x.txt, which is beyond a link', async () => {
      const id = await item('literal');
      const target = mkdtempSync(join(tmpdir(), 'otea-modules-'));
      scraps.push(target);
      writeFileSync(join(target, 'x.txt'), 'beyond the link\n');
      symlinkSync(target, join(here(), 'lib'), 'junction');
      write('[l]ib/x.txt', 'a file whose folder is named like a pattern\n');

      const done = await one(id);

      expect(done.code, `${done.out}${done.err}`).toBe(0);
      expect(git('show', '--name-only', '--format=', 'HEAD')).toBe('[l]ib/x.txt');
      expect(git('ls-files')).not.toMatch(/(^|\n)lib\//);
    }, 90_000);

    it('a changed submodule is left out and told, never staged as a pointer nobody checked', async () => {
      const id = await item('subbed');
      const outside = mkdtempSync(join(tmpdir(), 'otea-sub-'));
      scraps.push(outside);
      const sub = join(outside, 'sub.git');
      execFileSync('git', ['clone', '-q', '--bare', repo.dir, sub], { stdio: 'ignore' });
      git('-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', sub, 'libs/sub');
      git('commit', '-q', '-m', 'adds the submodule');
      git('push', '-q', 'origin', 'cambio/subbed');
      // New work inside it, and in the copy.
      gitIn(join(here(), 'libs', 'sub'), 'commit', '-q', '--allow-empty', '-m', 'moves on');
      expect(git('status', '--porcelain')).toContain('libs/sub');
      write('shared.txt', 'two\n');

      const done = await one(id);

      expect(done.code, `${done.out}${done.err}`).toBe(0);
      expect(git('show', '--name-only', '--format=', 'HEAD')).toBe('shared.txt');
      expect(done.out).toMatch(/submodule.*libs\/sub/s);
      expect(git('status', '--porcelain')).toContain('libs/sub');
    }, 120_000);

    it('files with a merge to resolve, or a merge half done', async () => {
      const id = await item('merging');
      write('shared.txt', 'branch side\n');
      git('commit', '-q', '-am', 'branch change');
      writeFileSync(join(repo.dir, 'shared.txt'), 'main side\n');
      gitIn(repo.dir, 'commit', '-q', '-am', 'main change');
      expect(() => git('merge', 'main')).toThrow();
      const before = count();

      const done = await one(id);

      expect(done.code).not.toBe(0);
      expect(done.err).toContain('merge');
      expect(done.err).toContain('Nothing was handed in');
      expect(count()).toBe(before);
    }, 90_000);

    it('a link that git does not track (a node_modules link)', async () => {
      const id = await item('linked');
      const target = mkdtempSync(join(tmpdir(), 'otea-modules-'));
      scraps.push(target);
      writeFileSync(join(target, 'dep.js'), 'x\n');
      symlinkSync(target, join(here(), 'node_modules'), 'junction');
      write('shared.txt', 'two\n');

      const done = await one(id);

      expect(done.code, `${done.out}${done.err}`).toBe(0);
      expect(git('ls-files')).not.toContain('node_modules');
      expect(git('show', '--name-only', '--format=', 'HEAD')).toBe('shared.txt');
      expect(existsSync(join(target, 'dep.js'))).toBe(true);
    }, 90_000);
  });

  it('hands in a diff of several megabytes', async () => {
    const id = await item('large');
    write('big.txt', `${'a line of a large file that grows the diff\n'.repeat(90_000)}`);
    expect(readFileSync(join(here(), 'big.txt')).length).toBeGreaterThan(3_000_000);

    const done = await one(id);

    expect(done.code, `${done.out}${done.err}`).toBe(0);
    expect(done.out).toContain('Attached the diff');
    expect(stateOfItem(id)).toContain('__review');
  }, 120_000);

  describe('the cheap refusals come before the paperwork', () => {
    it('a handoff whose wait was killed and is run again goes on to the wait, never says nothing was handed in', async () => {
      const id = await item('killed');
      write('shared.txt', 'two\n');
      const first = await one(id, '--wait', '--timeout', '1');
      expect(first.code, `${first.out}${first.err}`).toBe(13);
      expect(stateOfItem(id)).toContain('__review');
      const before = count();

      const again = await one(id, '--wait', '--timeout', '1');

      expect(again.code, `${again.out}${again.err}`).toBe(13);
      expect(`${again.out}${again.err}`).not.toContain('Nothing was handed in');
      expect(again.out).toContain(`${id} is already handed in`);
      expect(again.out).toContain(`Still waiting for the person on ${id}`);
      expect(count()).toBe(before);
    }, 90_000);

    // The wait of a handoff was killed, the person answered meanwhile, and the agent runs the same
    // command again: what it hands in is the round the person already answered, so nothing is
    // committed, attached or handed in again; it gets the answer the wait would have given.
    describe.each([
      ['sent back', 'make it blue', 'was sent back by the person'],
      ['approved', undefined, 'was approved by the person'],
    ] as const)('the person answered (%s) before the command was run again', (how, why, said) => {
      it('writes nothing, hands nothing in again and returns their answer', async () => {
        const id = await item(`answered-${how.replace(' ', '')}`);
        write('shared.txt', 'two\n');
        const first = await one(id, '--wait', '--timeout', '1');
        expect(first.code, `${first.out}${first.err}`).toBe(13);
        const project = openProject(repo.dir);
        try {
          const you = { kind: 'human' as const, name: 'fede' };
          if (why) sendBackItem(project, { id, actor: you, channel: 'ui', reason: why });
          else {
            // Where the agent does the paperwork its wait ends with the approval; where Otea lands what is
            // approved, the wait goes on until it has (a server lands it: src/cli/whole-way.test.ts).
            setPaperwork(project, 'agent', you);
            approveItem(project, { id, actor: you, channel: 'ui' });
          }
        } finally {
          project.db.close();
        }
        // New work lying in the copy, which a second hand-in would commit and push.
        write('shared.txt', 'three\n');
        write('new.txt', 'work of the next round\n');
        const before = count();
        const handed = evidenceOf(id).length;

        const again = await one(id, '--wait', '--timeout', '1');

        expect(again.code, `${again.out}${again.err}`).toBe(0);
        expect(again.out).toContain(said);
        if (why) expect(again.out).toContain(why);
        expect(again.out).not.toContain('Committed');
        expect(count()).toBe(before);
        expect(git('status', '--porcelain')).toContain('new.txt');
        expect(evidenceOf(id)).toHaveLength(handed);
        expect(stateOfItem(id)).not.toContain('__review');
      }, 120_000);
    });

    it('run again without --wait after the person answered: nothing is written and the command that gives their answer is said', async () => {
      const id = await item('nowait');
      write('shared.txt', 'two\n');
      const first = await one(id, '--wait', '--timeout', '1');
      expect(first.code).toBe(13);
      const project = openProject(repo.dir);
      try {
        sendBackItem(project, {
          id,
          actor: { kind: 'human', name: 'fede' },
          channel: 'ui',
          reason: 'again',
        });
      } finally {
        project.db.close();
      }
      write('new.txt', 'work of the next round\n');
      const before = count();

      const again = await one(id);

      expect(again.code, `${again.out}${again.err}`).toBe(0);
      expect(again.out).toContain(`otea wait ${id}`);
      expect(count()).toBe(before);
      expect(git('status', '--porcelain')).toContain('new.txt');
    }, 120_000);

    it('the agent that took the item again after the answer hands in its new round as always', async () => {
      const id = await item('nextround');
      write('shared.txt', 'two\n');
      const first = await one(id, '--wait', '--timeout', '1');
      expect(first.code).toBe(13);
      const project = openProject(repo.dir);
      try {
        sendBackItem(project, {
          id,
          actor: { kind: 'human', name: 'fede' },
          channel: 'ui',
          reason: 'again',
        });
      } finally {
        project.db.close();
      }
      await ok('claim', id);
      write('shared.txt', 'three\n');
      const before = count();

      const done = await one(id);

      expect(done.code, `${done.out}${done.err}`).toBe(0);
      expect(count()).toBe(before + 1);
      expect(stateOfItem(id)).toContain('__review');
    }, 120_000);

    it('an item that another agent holds is refused before anything is committed or pushed', async () => {
      const id = await item('held');
      await ok('release', id);
      declareProfiles(repo.dir, 'bea');
      const claimed = await cliAt(repo.dir, { OTEA_AGENT: 'bea' })('claim', id);
      expect(claimed.code, claimed.err).toBe(0);
      write('shared.txt', 'two\n');
      const before = count();
      const remote = gitIn(repo.dir, 'ls-remote', '--heads', origin);

      const done = await one(id);

      expect(done.code).not.toBe(0);
      expect(done.err).toMatch(/bea/);
      expect(count()).toBe(before);
      expect(gitIn(repo.dir, 'ls-remote', '--heads', origin)).toBe(remote);
      expect(git('status', '--porcelain')).toContain('shared.txt');
    }, 90_000);

    it('a handoff without its note is refused before anything is committed', async () => {
      const id = await item('nonote');
      write('shared.txt', 'two\n');
      const before = count();

      const done = await otea('handoff', id, '--commit', '--push');

      expect(done.code).not.toBe(0);
      expect(done.err).toContain('note');
      expect(count()).toBe(before);
      expect(git('status', '--porcelain')).toContain('shared.txt');
    }, 90_000);
  });

  describe('what can be refused is refused before the commit', () => {
    // One of each: a field the board has not, a reply to a note that is not there, a part that takes
    // no such file. Each leaves the copy, the remote and the record as they were.
    it.each([
      ['a field the board has not', ['--field', 'Nada de esto=1']],
      ['a reply to a note that is not there', ['--reply', '9=nobody asked']],
      ['a part the board has not', ['--attach', 'Una parte que no existe=.otea/tmp/X/out.txt']],
    ])(
      '%s: nothing committed, pushed or attached',
      async (_, more) => {
        const id = await item('early');
        write('shared.txt', 'two\n');
        write(`.otea/tmp/${id}/out.txt`, 'output\n');
        const before = count();
        const remote = gitIn(repo.dir, 'ls-remote', '--heads', origin);

        const done = await one(
          id,
          ...more.map((word) => word.replace('.otea/tmp/X/', `.otea/tmp/${id}/`)),
        );

        expect(done.code).not.toBe(0);
        expect(done.err).toContain('Nothing was handed in');
        expect(count()).toBe(before);
        expect(git('status', '--porcelain')).toContain('shared.txt');
        expect(gitIn(repo.dir, 'ls-remote', '--heads', origin)).toBe(remote);
        expect(evidenceOf(id).filter(({ filename }) => filename.endsWith('.diff'))).toHaveLength(0);
        expect(done.err).not.toContain('Already done');
      },
      120_000,
    );

    it('a refusal after the commit says what was committed and what was pushed', async () => {
      const id = await item('late');
      write('shared.txt', 'two\n');
      // Pushed by the command, then refused by the push hook of a second try: here, a hook that
      // refuses the push says what the commit did.
      const hook = join(repo.dir, '.git', 'hooks', 'pre-push');
      writeFileSync(hook, '#!/bin/sh\necho "no pushes today" >&2\nexit 1\n', { mode: 0o755 });

      const done = await one(id);

      expect(done.code).not.toBe(0);
      expect(done.err).toContain('The push of cambio/late was refused');
      expect(done.err).toContain('Already done, and kept: Committed 1 file as');
      expect(last()).toBe('late');
    }, 120_000);
  });

  describe('run again', () => {
    // Without --push the work is committed and its diff attached, and the handoff itself refuses the
    // branch the remote has not got: refused after the commit and the diff.
    const unpushed = (id: string) =>
      otea('handoff', id, '--commit', '--note', 'cambié el puerto; probé con curl; nada más');

    it('keeps one diff, the last, and says what was already done', async () => {
      const id = await item('again');
      write('shared.txt', 'two\n');
      const first = await unpushed(id);
      expect(first.code, `${first.out}${first.err}`).not.toBe(0);
      expect(first.err).toContain('Already done, and kept: Committed 1 file as');
      const done = count();
      expect(last()).toBe('again');
      expect(evidenceOf(id).filter(({ filename }) => filename === 'changes.diff')).toHaveLength(1);

      // More work, and the same command.
      write('more.txt', 'more\n');
      const second = await one(id);

      expect(second.code, `${second.out}${second.err}`).toBe(0);
      expect(count()).toBe(done + 1);
      // Only what is handed in stands: one diff.
      const diffs = evidenceOf(id).filter(({ filename }) => filename === 'changes.diff');
      expect(diffs).toHaveLength(1);
      expect(diffs[0]?.caption).toContain('as Otea computed it');
      expect(second.out).toContain('Attached the diff');
    }, 120_000);

    it('a run killed between the new diff and the taking out of the old one leaves one diff after the next run', async () => {
      const id = await item('killed-between');
      write('shared.txt', 'two\n');
      const first = await unpushed(id);
      expect(first.code).not.toBe(0);
      // The state such a run leaves: the diff of the work now committed, beside the old one, which was
      // not taken out. (What the next run computes is the same bytes as the second.)
      write('more.txt', 'more\n');
      git('add', 'more.txt');
      git('commit', '-q', '-m', 'more');
      const bytes = execFileSync('git', ['diff', '--no-color', 'main...cambio/killed-between'], {
        cwd: here(),
        encoding: 'utf8',
      });
      write(`.otea/tmp/${id}/changes.diff`, bytes);
      await ok(
        'attach',
        id,
        `.otea/tmp/${id}/changes.diff`,
        '--caption',
        'git diff main...cambio/killed-between, as Otea computed it',
      );
      expect(evidenceOf(id).filter(({ filename }) => filename === 'changes.diff')).toHaveLength(2);

      const again = await one(id);

      expect(again.code, `${again.out}${again.err}`).toBe(0);
      expect(evidenceOf(id).filter(({ filename }) => filename === 'changes.diff')).toHaveLength(1);
    }, 120_000);

    it('says a clean copy was already committed, never that it committed again', async () => {
      const id = await item('twice');
      write('shared.txt', 'two\n');
      const first = await unpushed(id);
      expect(first.code).not.toBe(0);

      const second = await one(id);

      expect(second.code, `${second.out}${second.err}`).toBe(0);
      expect(second.out).not.toContain('Committed ');
      expect(second.out).toMatch(/Nothing new to commit: .* already holds the work/);
      expect(second.out).toContain('Pushed cambio/twice');
    }, 120_000);

    it('does not say an answer was given that already was', async () => {
      const id = await item('replied');
      write('shared.txt', 'two\n');
      const project = openProject(repo.dir);
      try {
        leaveNote(project, {
          id,
          text: 'use 4400',
          actor: { kind: 'human', name: 'fede' },
          channel: 'ui',
        });
        leaveNote(project, {
          id,
          text: 'and say why',
          actor: { kind: 'human', name: 'fede' },
          channel: 'ui',
        });
      } finally {
        project.db.close();
      }
      // The first note answered, the second one's reply refused: the command stops half way.
      const first = await one(id, '--reply', '1=done', '--reply', '7=nobody');
      expect(first.code).not.toBe(0);

      const second = await one(id, '--reply', '1=done', '--reply', '2=because');

      expect(second.code, `${second.out}${second.err}`).toBe(0);
      expect(second.out).toContain('Note 1 was already answered.');
      expect(second.out).toContain('Answered note 2.');
      expect(second.out).not.toContain('Answered notes 1, 2');
    }, 120_000);
  });
});
