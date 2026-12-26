import { execFileSync } from 'node:child_process';
import { existsSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readCopyMark } from '../app/copy.ts';
import { getItem } from '../app/items.ts';
import { sendBackItem } from '../app/next.ts';
import { openProject } from '../app/project.ts';
import { tidyClosedItem } from '../app/tidy.ts';
import { type Cli, cliAt, declareProfiles, type TempRepo, tempGitRepo } from './testing.ts';

// `otea next --claim --copy` of an item that names a branch already: the copy goes there only when
// the branch is provably the item's own work and can be had safely; otherwise none is made and the
// item's Branch stays as it is.
describe('the copy of an item that names a branch', () => {
  let repo: TempRepo;
  let remote: string;
  let otea: Cli;
  const id = 'CAM-1';
  const own = 'cambio/by-hand';
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
      cwd: repo.dir,
      stdio: 'pipe',
      encoding: 'utf8',
    }).trim();
  const ok = async (...argv: string[]) => {
    const done = await otea(...argv);
    expect(done.code, `${argv.join(' ')}: ${done.err}`).toBe(0);
    return done;
  };
  const tree = () => join(repo.dir, '.otea', 'worktrees', id);
  const commit = (file: string) => {
    writeFileSync(join(repo.dir, file), file);
    git('add', file);
    git('commit', '-q', '-m', file);
    return git('rev-parse', 'HEAD');
  };
  const rama = () => {
    const project = openProject(repo.dir);
    try {
      return Object.values(getItem(project, id).fields);
    } finally {
      project.db.close();
    }
  };
  const create = (title: string) =>
    ok(
      ...['create', '--collection', 'Cambios', '--title', title],
      ...['--field', 'Qué quiero=otro puerto', '--field', 'Cómo lo valido=npm test'],
      ...['--field', 'Clase de cambio=Otro'],
    );
  const withRemote = () => {
    remote = `${repo.dir}-remote.git`;
    git('init', '-q', '--bare', '-b', 'main', remote);
    git('remote', 'add', 'origin', remote);
    git('push', '-q', 'origin', 'main', own);
  };
  // CAM-1 was done on a branch made by hand, handed off (its tip recorded) and sent back.
  const sentBack = async () => {
    await create('Make it faster');
    await ok('next', '--collection', 'Cambios', '--claim');
    git('switch', '-q', '-c', own);
    const tip = commit('work.txt');
    await ok('update', id, '--field', `Rama=${own}`);
    writeFileSync(join(repo.dir, '.otea', 'change.diff'), git('diff', 'main', own));
    await ok('attach', id, '.otea/change.diff', '--module', 'Diff');
    await ok('attach', id, 'shared.txt', '--module', 'Salida de las pruebas');
    await ok('handoff', id, '--note', 'done');
    git('switch', '-q', 'main');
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
    declareProfiles(repo.dir, 'kiln');
    return tip;
  };
  const claim = () => ok('next', '--collection', 'Cambios', '--claim', '--copy', '--as', 'kiln');
  // No copy, the reason said, and the Branch untouched.
  const refusedOn = async (branch: string, why: RegExp) => {
    const claimed = await claim();
    expect(claimed.out).toMatch(/Otea made no copy/);
    expect(claimed.out).toMatch(why);
    expect(existsSync(tree())).toBe(false);
    expect(rama()).toContain(branch);
  };

  beforeEach(async () => {
    remote = '';
    repo = tempGitRepo();
    otea = cliAt(repo.dir, { OTEA_AGENT: 'quill' });
    await cliAt(repo.dir)('init', '--local', '--template', 'none');
    await cliAt(repo.dir)('board', 'add', 'Cambios', '--template', 'changes');
    declareProfiles(repo.dir, 'quill');
    git('config', 'core.autocrlf', 'false');
    writeFileSync(join(repo.dir, '.gitignore'), '.otea/\n');
    writeFileSync(join(repo.dir, 'shared.txt'), 'one\n');
    git('add', '-A');
    git('commit', '-q', '-m', 'first');
    git('branch', '-M', 'main');
  }, 120_000);

  afterEach(() => {
    repo.remove();
    if (remote !== '') rmSync(remote, { recursive: true, force: true, maxRetries: 10 });
  });

  it('does not take a branch of the person’s that holds none of its work', async () => {
    await sentBack();
    git('switch', '-q', '-c', 'mine');
    const theirs = commit('mine.txt');
    git('switch', '-q', 'main');
    await ok('update', id, '--field', 'Rama=mine');
    await refusedOn('mine', /nothing shows/);
    expect(git('rev-parse', 'mine')).toBe(theirs);
  }, 120_000);

  it('does not take master, nor the remote’s default branch, though they hold its work', async () => {
    await sentBack();
    git('branch', 'master', own);
    await ok('update', id, '--field', 'Rama=master');
    await refusedOn('master', /protected or default/);
    withRemote();
    git('push', '-q', 'origin', `${own}:refs/heads/develop`);
    git('branch', 'develop', own);
    git('remote', 'set-head', 'origin', 'develop');
    await ok('release', id, '--as', 'kiln');
    await ok('update', id, '--field', 'Rama=develop');
    await refusedOn('develop', /protected or default/);
  }, 120_000);

  it('does not take a branch another open item names', async () => {
    await sentBack();
    await create('Another');
    await ok('update', 'CAM-2', '--field', `Rama=${own}`);
    await refusedOn(own, /CAM-2/);
  }, 120_000);

  it('brings a local branch behind origin up to it', async () => {
    await sentBack();
    withRemote();
    git('switch', '-q', own);
    const later = commit('later.txt');
    git('push', '-q', 'origin', own);
    git('reset', '-q', '--keep', 'HEAD~1');
    git('switch', '-q', 'main');
    await claim();
    expect(existsSync(join(tree(), 'later.txt'))).toBe(true);
    expect(git('rev-parse', own)).toBe(later);
  }, 120_000);

  it('makes no copy of a branch behind origin that is checked out, or diverged from it', async () => {
    const tip = await sentBack();
    withRemote();
    git('switch', '-q', own);
    commit('later.txt');
    git('push', '-q', 'origin', own);
    git('reset', '-q', '--keep', tip);
    await refusedOn(own, /checked out/);
    expect(git('rev-parse', own)).toBe(tip);
    commit('other.txt');
    git('switch', '-q', 'main');
    await ok('release', id, '--as', 'kiln');
    await refusedOn(own, /diverged/);
  }, 120_000);

  it('makes no copy when origin cannot be asked and nothing here has the branch', async () => {
    await sentBack();
    withRemote();
    git('branch', '-q', '-D', own);
    git('update-ref', '-d', `refs/remotes/origin/${own}`);
    git('remote', 'set-url', 'origin', join(repo.dir, 'gone.git'));
    await refusedOn(own, /origin did not answer/);
  }, 120_000);

  it('never puts a copy on main for a Branch written Main', async () => {
    await sentBack();
    git('switch', '-q', '-c', 'elsewhere');
    await ok('update', id, '--field', 'Rama=Main');
    await claim();
    const on = execFileSync('git', ['branch', '--show-current'], {
      cwd: tree(),
      encoding: 'utf8',
    }).trim();
    expect(on.toLowerCase()).not.toBe('main');
  }, 120_000);

  it('reads the branch, not a tag of the same name', async () => {
    await sentBack();
    const fork = git('rev-parse', 'main');
    commit('moved.txt');
    git('tag', own);
    await claim();
    expect(existsSync(join(tree(), 'work.txt'))).toBe(true);
    expect(readCopyMark(tree())?.baseCommit).toBe(fork);
  }, 120_000);

  it('keeps the Branch changed after the copy was made, and says so', async () => {
    await create('Make it faster');
    await ok('next', '--collection', 'Cambios', '--claim', '--copy');
    await ok('release', id);
    git('branch', 'mine');
    await ok('update', id, '--field', 'Rama=mine');
    const again = await ok('next', '--collection', 'Cambios', '--claim', '--copy');
    expect(again.out).toMatch(/Otea made no copy/);
    expect(rama()).toContain('mine');
  }, 120_000);

  it('leaves a borrowed branch when the closed item’s copy is tidied', async () => {
    await sentBack();
    await claim();
    git('merge', '-q', '--ff-only', own);
    expect((await tidyClosedItem(repo.dir, id)).worktree).toBe(true);
    expect(git('branch', '--list', own)).toContain(own);
  }, 120_000);
});
