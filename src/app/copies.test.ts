import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { creatures, errores, step } from '../core/board/testing.ts';
import { type Copy, lossNothing } from '../core/copies.ts';
import { updateItemState } from '../store/queries.ts';
import { countCopies, deleteCopy, listCopies, readCopy, sizeOfCopy } from './copies.ts';
import { COPY_MARK, markOf } from './copy.ts';
import { createItem, getItem } from './items.ts';
import { claimItem } from './leases.ts';
import { handoffItem } from './next.ts';
import { initProject, type Project } from './project.ts';
import { memoryContext, projectOf, publishAs } from './testing.ts';

// The working copies of the agents that stay on the disk: which group each is in and why, what
// deleting it loses, and a delete that takes only what the person was shown.

const you = { kind: 'human' as const, name: 'fede' };
const quill = { kind: 'agent' as const, name: 'quill' };
let tick = 0;
const now = () => new Date(Date.UTC(2026, 10, 12, 9, 0, tick++)).toISOString();

let root: string;
let home: string;
let project: Project;
let env: { OTEA_HOME: string };
const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@e.x', ...args], {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
const under = (name: string) => join(root, '.otea', 'worktrees', name);
const branches = () =>
  git(root, 'branch', '--format=%(refname:short)').split(/\r?\n/).filter(Boolean);

const worktree = (name: string, branch = `change/${name}`) => {
  git(root, 'worktree', 'add', '-q', under(name), '-b', branch);
  return under(name);
};
const item = (title: string) =>
  createItem(project, {
    collection: 'Criaturas',
    title,
    fields: { Descripción: 'x' },
    actor: you,
    channel: 'ui',
  }).id;
function closed(title: string): string {
  const id = item(title);
  updateItemState(project.db, id, 'sland', now());
  claimItem(project, { id, actor: quill }, now);
  handoffItem(project, { id, actor: quill, channel: 'cli' }, now);
  expect(getItem(project, id).closes).toBe('done');
  return id;
}
const list = () => listCopies(project, env);
const named = async (name: string): Promise<Copy> => {
  const found = (await list()).find((copy) => copy.name === name);
  if (found === undefined) throw new Error(`no copy ${name}`);
  return found;
};
const remove = async (copy: Copy) => deleteCopy(project, { key: copy.key, stamp: copy.stamp }, env);

beforeEach(() => {
  root = realpathSync.native(mkdtempSync(join(tmpdir(), 'otea-copies-')));
  home = mkdtempSync(join(tmpdir(), 'otea-copies-home-'));
  env = { OTEA_HOME: home };
  git(root, 'init', '-q', '-b', 'main');
  writeFileSync(join(root, '.gitignore'), '.otea\nnode_modules\n');
  git(root, 'add', '.');
  git(root, 'commit', '-qm', 'init');
  const ctx = memoryContext();
  const def = creatures();
  def.steps = [step('sdo', 'Hacer'), step('sland', 'Integrar', { reviewer: 'none' })];
  def.form = [{ ref: 'fdesc', required: true }];
  publishAs(ctx, def, 'bcri', now);
  publishAs(ctx, errores(), 'berr', now);
  project = projectOf(root, ctx);
});
afterEach(() => {
  project.db.close();
  rmSync(root, { recursive: true, force: true, maxRetries: 10 });
  rmSync(home, { recursive: true, force: true, maxRetries: 10 });
});

describe('what stays under .otea/worktrees', () => {
  it('is none with none, and counts folders with no half made dependencies', async () => {
    expect(countCopies(project, env)).toBe(0);
    mkdirSync(under('a'), { recursive: true });
    mkdirSync(under('a.copying'));
    expect(countCopies(project, env)).toBe(1);
  });

  it('is in its task’s group with its situation or the reason it stays', async () => {
    const held = item('Held');
    // On the real clock: a lease from another date would read as run out.
    claimItem(project, { id: held, actor: quill });
    worktree(held);
    const dirty = closed('Dirty');
    writeFileSync(join(worktree(dirty), 'notes.txt'), 'x');
    const clean = closed('Clean');
    worktree(clean);
    const empty = closed('Empty');
    mkdirSync(under(empty), { recursive: true });
    const lost = closed('Unlisted');
    mkdirSync(under(lost), { recursive: true });
    writeFileSync(join(under(lost), 'f'), 'x');
    worktree('by-hand');

    const copies = await list();
    const of = (name: string) => copies.find((copy) => copy.name === name);
    expect(of(held)).toMatchObject({
      group: 'open',
      item: { id: held, title: 'Held' },
      situation: { is: 'held', holder: 'quill' },
    });
    expect(of(dirty)).toMatchObject({
      group: 'closed',
      reason: 'files',
      loss: { files: 1, names: ['notes.txt'], unknown: false },
    });
    expect(of(clean)).toMatchObject({ group: 'closed', reason: 'left' });
    expect(of(empty)).toMatchObject({ group: 'closed', reason: 'empty', loss: { empty: true } });
    expect(of(lost)).toMatchObject({ group: 'closed', reason: 'unknown', loss: { unknown: true } });
    expect(of('by-hand')).toMatchObject({ group: 'none', branch: 'change/by-hand' });
    expect(of('by-hand')?.committedAt).toMatch(/^\d{4}-/);
    expect(countCopies(project, env)).toBe(copies.length);
  });

  it('says commits on no branch, a lock and a repository inside', async () => {
    const tree = worktree('detached');
    git(tree, 'checkout', '-q', '--detach');
    writeFileSync(join(tree, 'work.txt'), 'x');
    git(tree, 'add', '.');
    git(tree, 'commit', '-qm', 'only here');
    const nested = worktree('nested');
    mkdirSync(join(nested, 'sub'));
    git(join(nested, 'sub'), 'init', '-q');
    writeFileSync(join(nested, 'sub', 'a'), 'x');
    git(root, 'worktree', 'lock', worktree('locked'));

    expect((await named('detached')).loss).toMatchObject({ commits: 1, files: 0 });
    expect((await named('nested')).loss).toMatchObject({ inside: true, files: 0 });
    expect((await named('locked')).loss.locked).toBe(true);
  });
});

describe('deleting a copy', () => {
  it('takes the folder and git’s entry, never the branch nor what a link points at', async () => {
    mkdirSync(join(root, 'node_modules'));
    writeFileSync(join(root, 'node_modules', 'mine.js'), 'mine');
    const tree = worktree('by-hand');
    symlinkSync(join(root, 'node_modules'), join(tree, 'node_modules'), 'junction');
    writeFileSync(join(tree, 'new.txt'), 'x');
    const copy = await named('by-hand');
    // The link is not measured: only the copy's own files are (.git, .gitignore, new.txt).
    expect((await sizeOfCopy(project, copy.key, env)).files).toBe(3);

    expect(await remove(copy)).toEqual({ deleted: true });

    expect(existsSync(tree)).toBe(false);
    expect(existsSync(join(root, 'node_modules', 'mine.js'))).toBe(true);
    expect(branches()).toContain('change/by-hand');
    expect(git(root, 'worktree', 'list')).not.toContain('by-hand');
  });

  it('refuses the copy of an open task, and one that is not as it was shown', async () => {
    const open = item('Open');
    worktree(open);
    const closedOne = closed('Closed');
    const tree = worktree(closedOne);

    expect(await remove(await named(open))).toEqual({ deleted: false, why: 'open' });
    const seen = await named(closedOne);
    writeFileSync(join(tree, 'late.txt'), 'x');
    expect(await remove(seen)).toEqual({ deleted: false, why: 'changed' });

    expect(existsSync(under(open))).toBe(true);
    expect(existsSync(join(tree, 'late.txt'))).toBe(true);
  });

  it('refuses a name that was never listed, a path included', async () => {
    worktree('by-hand');
    const { key, stamp } = await named('by-hand');
    const outside = `${key.split(':')[0]}:../..`;

    await expect(deleteCopy(project, { key: outside, stamp }, env)).rejects.toThrow(/not there/);
    expect(existsSync(join(root, '.gitignore'))).toBe(true);
  });

  it('deletes a folder git does not list, and one a removal left half way', async () => {
    mkdirSync(under('gone'), { recursive: true });
    writeFileSync(join(under('gone'), 'f'), 'x');
    mkdirSync(under('old.leaving'));
    writeFileSync(join(under('old.leaving'), 'f'), 'x');
    const half = await named('old');
    expect(half).toMatchObject({ group: 'none', removing: true, loss: { unknown: true } });

    expect(await remove(half)).toEqual({ deleted: true });
    expect(await remove(await named('gone'))).toEqual({ deleted: true });

    expect(countCopies(project, env)).toBe(0);
  });

  it('refuses one that changed only inside a file already not saved', async () => {
    const tree = worktree('by-hand');
    writeFileSync(join(tree, 'new.txt'), 'x');
    const seen = await named('by-hand');
    writeFileSync(join(tree, 'new.txt'), 'much more work');

    expect(await remove(seen)).toEqual({ deleted: false, why: 'changed' });
    expect(existsSync(join(tree, 'new.txt'))).toBe(true);
  });

  it('refuses one with another copy inside', async () => {
    const outer = worktree('outer');
    git(root, 'worktree', 'add', '-q', join(outer, 'inner'), '-b', 'change/inner');

    expect(await remove(await named('outer'))).toEqual({ deleted: false, why: 'holds_copies' });
    expect(existsSync(join(outer, 'inner'))).toBe(true);
  });

  // Only Windows refuses to move a folder a program works in.
  it.runIf(process.platform === 'win32')('refuses a folder in use', async () => {
    const tree = worktree('by-hand');
    const seen = await named('by-hand');
    await withProgramIn(tree, async () => {
      expect(await remove(seen)).toEqual({ deleted: false, why: 'in_use' });
    });
    expect(existsSync(join(tree, '.git'))).toBe(true);
  });

  it('never says deleted while what is left of the folder is there', async () => {
    const held = join(under('old.leaving'), 'sub');
    mkdirSync(held, { recursive: true });
    writeFileSync(join(held, 'f'), 'x');
    const half = await named('old');
    const attempt = async () => {
      expect(await remove(half)).toEqual({ deleted: false, why: 'unfinished' });
    };
    if (process.platform === 'win32') await withProgramIn(held, attempt);
    else {
      chmodSync(held, 0o500);
      try {
        await attempt();
      } finally {
        chmodSync(held, 0o700);
      }
    }
    expect(await named('old')).toMatchObject({ removing: true });
  });
});

async function withProgramIn(folder: string, work: () => Promise<void>): Promise<void> {
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {
    cwd: folder,
    stdio: 'ignore',
  });
  await once(child, 'spawn');
  try {
    await work();
  } finally {
    const gone = once(child, 'exit');
    child.kill();
    await gone;
  }
}

describe('whose a copy is', () => {
  const errorOn = (branch: string) =>
    createItem(project, {
      collection: 'Errores',
      title: 'Broken',
      fields: { Rama: branch },
      actor: you,
      channel: 'ui',
    }).id;

  it('is an open task’s by the mark Otea left in it', async () => {
    const open = item('Open');
    const tree = worktree('other-name');
    writeFileSync(markOf(tree, COPY_MARK) as string, JSON.stringify({ id: open }));

    expect(await named('other-name')).toMatchObject({ group: 'open', item: { id: open } });
    expect(await remove(await named('other-name'))).toEqual({ deleted: false, why: 'open' });
  });

  it('is an open task’s by the branch it names, also half way through a rebase', async () => {
    const open = errorOn('fix/x');
    const tree = worktree('other-name', 'fix/x');
    expect(await named('other-name')).toMatchObject({ group: 'open', item: { id: open } });

    writeFileSync(join(tree, 'f'), 'theirs');
    git(tree, 'add', '.');
    git(tree, 'commit', '-qm', 'theirs');
    writeFileSync(join(root, 'f'), 'ours');
    git(root, 'add', 'f');
    git(root, 'commit', '-qm', 'ours');
    expect(() => git(tree, 'rebase', 'main')).toThrow();

    expect(await named('other-name')).toMatchObject({
      group: 'open',
      item: { id: open },
      branch: 'fix/x',
      loss: { half: 'rebase' },
    });
  });

  it('cannot be told when git lists no copy, and then nothing is deleted', async () => {
    errorOn('fix/x');
    const tree = worktree('other-name', 'fix/x');
    writeFileSync(join(root, '.git', 'config'), '[broken');

    const copy = await named('other-name');
    expect(copy.cannotTell).toBe(true);
    expect(await remove(copy)).toEqual({ deleted: false, why: 'cannot_tell' });
    expect(existsSync(join(tree, '.gitignore'))).toBe(true);
  });

  it('is another project’s when its repository is, and is then left alone', async () => {
    const above = realpathSync.native(mkdtempSync(join(tmpdir(), 'otea-copies-above-')));
    const made: Project[] = [];
    try {
      for (const name of ['mine', 'theirs']) {
        const repo = join(above, name);
        mkdirSync(repo);
        git(repo, 'init', '-q', '-b', 'main');
        writeFileSync(join(repo, '.gitignore'), '.otea\n');
        git(repo, 'add', '.');
        git(repo, 'commit', '-qm', 'init');
      }
      const first = initProject(above, {}, env);
      made.push(first);
      made.push(initProject(join(above, 'theirs'), { here: true }, env));
      for (const name of ['mine', 'theirs'])
        git(
          join(above, name),
          'worktree',
          'add',
          '-q',
          join(above, name, '.otea', 'worktrees', `in-${name}`),
          '-b',
          'change/x',
        );

      const copies = await listCopies(first, env);
      expect(copies.map((copy) => copy.name)).toEqual(['in-mine']);
      expect(countCopies(first, env)).toBe(1);
      const [theirs] = await listCopies(made[1] as Project, env);
      await expect(
        deleteCopy(first, { key: theirs?.key ?? '', stamp: theirs?.stamp ?? '' }, env),
      ).rejects.toThrow(/not there/);
    } finally {
      for (const each of made) each.db.close();
      rmSync(above, { recursive: true, force: true, maxRetries: 10 });
    }
  });
});

describe('never «nothing to lose» of what Otea did not see', () => {
  const judged = async (name: string) => readCopy(project, (await named(name)).key, env);
  const commit = (tree: string, file: string, text: string) => {
    writeFileSync(join(tree, file), text);
    git(tree, 'add', file);
    git(tree, 'commit', '-qm', file);
  };

  it('says a merge half done', async () => {
    const tree = worktree('merging');
    commit(tree, 'f', 'theirs');
    commit(root, 'f', 'ours');
    expect(() => git(tree, 'merge', 'main')).toThrow();

    expect((await judged('merging')).loss.half).toBe('merge');
  });

  it('says files git was told not to watch', async () => {
    const tree = worktree('quiet');
    git(tree, 'update-index', '--assume-unchanged', '.gitignore');
    writeFileSync(join(tree, '.gitignore'), '.otea\nchanged\n');

    const { loss } = await judged('quiet');
    expect(loss).toMatchObject({ files: 0, hidden: 1 });
    expect(lossNothing(loss)).toBe(false);
  });

  it('finds a repository in a folder git ignores', async () => {
    const tree = worktree('ignored');
    mkdirSync(join(tree, 'node_modules', 'pkg'), { recursive: true });
    git(join(tree, 'node_modules', 'pkg'), 'init', '-q');

    expect((await judged('ignored')).loss).toMatchObject({ inside: true, files: 0 });
  });

  it('counts the commits of an emptied folder git still lists on no branch', async () => {
    const tree = worktree('emptied');
    git(tree, 'checkout', '-q', '--detach');
    commit(tree, 'work.txt', 'x');
    for (const name of readdirSync(tree)) rmSync(join(tree, name), { recursive: true });

    expect((await judged('emptied')).loss).toMatchObject({ empty: true, commits: 1 });
  });
});
