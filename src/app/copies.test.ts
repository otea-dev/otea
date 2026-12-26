import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { creatures, errores, step } from '../core/board/testing.ts';
import type { Copy } from '../core/copies.ts';
import { updateItemState } from '../store/queries.ts';
import { countCopies, deleteCopy, listCopies, sizeOfCopy } from './copies.ts';
import { createItem, getItem } from './items.ts';
import { claimItem } from './leases.ts';
import { handoffItem } from './next.ts';
import type { Project } from './project.ts';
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
    // The link is not measured: only the copy's own files are.
    expect((await sizeOfCopy(project, copy.key, env)).files).toBeLessThan(5);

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
});
