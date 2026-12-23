import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { leaveNote } from '../app/notes.ts';
import { openProject } from '../app/project.ts';
import { saveStartedOne } from '../store/queries.ts';
import type { TempRepo } from './testing.ts';
import { handoffOneWorld } from './testing-handoff-one.ts';

// `otea handoff` as one command: the commit, the diff, the outputs and pictures, effort and impact
// and the answers to the person's notes, then the handoff. Any refusal hands nothing in and says the
// same command is to be run again. An agent that works the old way is not touched by it. Otea acts
// only on the item's own copy (a worktree of its branch), never on the person's checkout.
// Here: what the command does and what it will not commit. The copy it acts on is in
// handoff-one-copy.test.ts, what is refused before the commit and a command run again in
// handoff-one-again.test.ts.
describe('otea handoff --commit: one command', () => {
  const world = handoffOneWorld();
  const { otea, git, gitIn, here, write, ok, item, stateOfItem, evidenceOf } = world;
  const { last, count, one, scraps } = world;
  let repo: TempRepo;
  let origin: string;
  beforeEach(() => {
    ({ repo, origin } = world);
  });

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
});
