import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { creatures, errores, step } from '../core/board/testing.ts';
import { updateItemState } from '../store/queries.ts';
import { COPY_MARK, markOf } from './copy.ts';
import { createItem, getItem } from './items.ts';
import { claimItem } from './leases.ts';
import { dropItem, handoffItem } from './next.ts';
import { initProject, type Project } from './project.ts';
import { memoryContext, projectOf, publishAs } from './testing.ts';
import { sweepAt, sweepWhereAsked, tidyAt, tidyClosedItem, tidyIdle } from './tidy.ts';

// D-80d53b (u6, n5): after items were Done or dropped their worktrees and branches stayed under
// .otea/worktrees, and .otea/tmp kept 415 MB of browser profiles. A closed item's own leftovers go, and
// only those: never the person's files, never what git would refuse to lose, never a branch the base
// does not hold.

const you = { kind: 'human' as const, name: 'fede' };
const quill = { kind: 'agent' as const, name: 'quill' };
let tick = 0;
const now = () => new Date(Date.UTC(2026, 10, 12, 9, 0, tick++)).toISOString();

let root: string;
let project: Project;
const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@e.x', ...args], {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
const branches = () =>
  git(root, 'branch', '--format=%(refname:short)').split(/\r?\n/).filter(Boolean);
const under = (...parts: string[]) => join(root, '.otea', ...parts);
// The tidy runs after the move, in the background: wait until it has ended.
const afterTheMove = async () => {
  await new Promise<void>((done) => setTimeout(done, 0));
  await tidyIdle();
};

// What an agent leaves: a branch with a commit worked in its own worktree under .otea/worktrees/<id>,
// and scratch (a browser profile) in .otea/tmp/<id>. `merged`: the branch is in the base.
function leftBy(id: string, { merged }: { merged: boolean }) {
  git(root, 'worktree', 'add', under('worktrees', id), '-b', `change/${id}`);
  writeFileSync(join(under('worktrees', id), `${id}.txt`), id);
  git(under('worktrees', id), 'add', '.');
  git(under('worktrees', id), 'commit', '-m', id);
  if (merged) git(root, 'merge', '--ff-only', `change/${id}`);
  mkdirSync(under('tmp', id, 'profile-1'), { recursive: true });
  writeFileSync(under('tmp', id, 'profile-1', 'Cookies'), 'x');
}

// A board with a land step after the person's review: an agent that hands it off closes the item as
// Done. `made` is such an item at its land step.
const landing = () => {
  const def = creatures();
  def.steps = [step('sdo', 'Hacer'), step('sland', 'Integrar', { reviewer: 'none' })];
  def.form = [{ ref: 'fdesc', required: true }];
  return def;
};
function landed(id: string): void {
  claimItem(project, { id, actor: quill }, now);
  handoffItem(project, { id, actor: quill, channel: 'cli' }, now);
  expect(getItem(project, id).closes).toBe('done');
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'otea-tidy-'));
  git(root, 'init', '-q', '-b', 'main');
  writeFileSync(join(root, 'README.md'), '# mine\n');
  git(root, 'add', '.');
  git(root, 'commit', '-qm', 'init');
  const ctx = memoryContext();
  publishAs(ctx, landing(), 'bcri', now);
  publishAs(ctx, errores(), 'berr', now);
  project = projectOf(root, ctx);
  project.tidy = tidyAt(root);
});
afterEach(() => {
  project.db.close();
  rmSync(root, { recursive: true, force: true, maxRetries: 10 });
});

// An agent links the project's node_modules into its worktree instead of installing it again. On
// Windows that link is a junction, and `git worktree remove` goes through it: landing an item emptied
// the person's own node_modules.
describe('a folder an agent linked into its worktree', () => {
  const linked = () => {
    writeFileSync(join(root, '.gitignore'), 'node_modules\n.otea\n');
    git(root, 'add', '.gitignore');
    git(root, 'commit', '-qm', 'ignore');
    mkdirSync(join(root, 'node_modules', 'react'), { recursive: true });
    writeFileSync(join(root, 'node_modules', 'react', 'index.js'), 'mine');
    const { id } = createItem(project, {
      collection: 'Criaturas',
      title: 'Una',
      fields: { Descripción: 'x' },
      actor: you,
      channel: 'ui',
    });
    leftBy(id, { merged: true });
    const tree = under('worktrees', id);
    symlinkSync(join(root, 'node_modules'), join(tree, 'node_modules'), 'junction');
    // One deeper, inside a folder of its own, as `npm link` leaves it.
    mkdirSync(join(tree, 'pkg', 'node_modules'), { recursive: true });
    symlinkSync(join(root, 'node_modules'), join(tree, 'pkg', 'node_modules', 'up'), 'junction');
    return { id, tree };
  };
  const mine = () => existsSync(join(root, 'node_modules', 'react', 'index.js'));

  it('is the person’s: it stays whole when the worktree goes', async () => {
    const { id, tree } = linked();
    expect((await tidyClosedItem(root, id)).worktree).toBe(true);
    expect(existsSync(tree)).toBe(false);
    expect(mine()).toBe(true);
  });

  it('is left linked in a worktree that stays, with work nobody committed', async () => {
    const { id, tree } = linked();
    writeFileSync(join(tree, 'new.txt'), 'not committed');
    expect((await tidyClosedItem(root, id)).worktree).toBe(false);
    expect(existsSync(join(tree, 'node_modules', 'react', 'index.js'))).toBe(true);
    expect(mine()).toBe(true);
  });
});

// Two copies of a real project (1.2 GB) stayed for good after their items were Done: a program's cache
// inside them had paths longer than Windows' 260, `git worktree remove` stopped at the first one, and
// git had dropped its own entry of the worktree all the same, so no later sweep knew it.
describe('a worktree git cannot take away whole', () => {
  it('goes with a cache in it whose paths are longer than Windows allows git', async () => {
    writeFileSync(join(root, '.gitignore'), '.otea/\n.cache/\n');
    git(root, 'add', '.');
    git(root, 'commit', '-qm', 'ignore');
    leftBy('CRI-1', { merged: true });
    const tree = under('worktrees', 'CRI-1');
    const deep = join(tree, '.cache', ...Array.from({ length: 4 }, () => 'd'.repeat(64)));
    mkdirSync(deep, { recursive: true });
    writeFileSync(join(deep, 'shader.cache'), 'x');
    const done = await tidyClosedItem(root, 'CRI-1');
    expect(existsSync(tree)).toBe(false);
    expect(done).toMatchObject({ worktree: true, branch: 'change/CRI-1' });
    expect(git(root, 'worktree', 'list')).not.toContain('CRI-1');
  });

  it.runIf(process.platform === 'win32')(
    'stays whole and listed while a program works in it, and goes at the next start',
    async () => {
      leftBy('CRI-1', { merged: true });
      const tree = under('worktrees', 'CRI-1');
      const inside = spawn(process.execPath, ['-e', 'console.log(1);setTimeout(()=>{},60000)'], {
        cwd: tree,
        stdio: ['ignore', 'pipe', 'ignore'],
      });
      await once(inside.stdout, 'data');
      try {
        expect((await tidyClosedItem(root, 'CRI-1')).worktree).toBe(false);
        expect(existsSync(join(tree, 'CRI-1.txt'))).toBe(true);
        expect(git(tree, 'status', '--porcelain')).toBe('');
      } finally {
        inside.kill();
        await once(inside, 'exit');
      }
      await sweepAt(root, () => true);
      expect(readdirSync(under('worktrees'))).toEqual([]);
    },
  );

  it('that a process left half way is finished at the next start, only for a closed item', async () => {
    leftBy('CRI-1', { merged: true });
    renameSync(under('worktrees', 'CRI-1'), under('worktrees', 'CRI-1.leaving'));
    await sweepWhereAsked(root, () => false, false);
    expect(readdirSync(under('worktrees'))).toEqual(['CRI-1.leaving']);
    await sweepWhereAsked(root, () => true, false);
    expect(readdirSync(under('worktrees'))).toEqual([]);
    expect(git(root, 'worktree', 'list')).not.toContain('CRI-1');
  });

  it('never costs a copy made again for a reopened item its place in git', async () => {
    leftBy('CRI-1', { merged: true });
    mkdirSync(under('worktrees', 'CRI-1.leaving'));
    writeFileSync(join(under('worktrees', 'CRI-1.leaving'), 'old.txt'), 'x');
    const tree = under('worktrees', 'CRI-1');
    writeFileSync(join(tree, 'staged.txt'), 'work');
    git(tree, 'add', 'staged.txt');
    await sweepAt(root, () => true);
    expect(git(tree, 'status', '--porcelain').trim()).toBe('A  staged.txt');
    expect(readdirSync(under('worktrees'))).toEqual(['CRI-1']);
  });

  it('stays when a repository inside it has commits of its own', async () => {
    leftBy('CRI-1', { merged: false });
    const tree = under('worktrees', 'CRI-1');
    const inner = join(tree, 'inner');
    mkdirSync(inner);
    git(inner, 'init', '-q');
    git(inner, 'commit', '-q', '--allow-empty', '-m', 'only here');
    git(tree, 'add', 'inner');
    git(tree, 'commit', '-qm', 'inner');
    expect((await tidyClosedItem(root, 'CRI-1')).worktree).toBe(false);
    expect(git(inner, 'log', '--format=%s').trim()).toBe('only here');
  });

  it('goes with its branch where git keeps relative paths', async () => {
    git(root, 'config', 'worktree.useRelativePaths', 'true');
    leftBy('CRI-1', { merged: true });
    expect(await tidyClosedItem(root, 'CRI-1')).toMatchObject({ branch: 'change/CRI-1' });
    expect(git(root, 'worktree', 'list')).not.toContain('CRI-1');
  });

  it('stays when somebody locked it', async () => {
    leftBy('CRI-1', { merged: true });
    git(root, 'worktree', 'lock', under('worktrees', 'CRI-1'));
    expect((await tidyClosedItem(root, 'CRI-1')).worktree).toBe(false);
    expect(existsSync(join(under('worktrees', 'CRI-1'), 'CRI-1.txt'))).toBe(true);
  });

  it('is taken when it is an empty folder git no longer lists, and kept when it holds a file', async () => {
    mkdirSync(under('worktrees', 'CRI-1'), { recursive: true });
    mkdirSync(under('worktrees', 'CRI-2'), { recursive: true });
    writeFileSync(join(under('worktrees', 'CRI-2'), 'mine.txt'), 'x');
    await sweepAt(root, () => true);
    expect(readdirSync(under('worktrees'))).toEqual(['CRI-2']);
  });
});

// Tidying takes the worktree of the closed item and its own entry, never one of the person's: a worktree
// of theirs whose folder is not there now (a drive that is off) is still in git's list after.
describe('a worktree of the person’s whose folder is not there', () => {
  it('is still listed after the tidy of an item’s', async () => {
    const elsewhere = mkdtempSync(join(tmpdir(), 'otea-away-'));
    const theirs = join(elsewhere, 'theirs');
    try {
      git(root, 'worktree', 'add', theirs, '-b', 'theirs');
      rmSync(theirs, { recursive: true, force: true });
      const { id } = createItem(project, {
        collection: 'Criaturas',
        title: 'Una',
        fields: { Descripción: 'x' },
        actor: you,
        channel: 'ui',
      });
      leftBy(id, { merged: true });
      expect((await tidyClosedItem(root, id)).worktree).toBe(true);
      const listed = git(root, 'worktree', 'list', '--porcelain');
      expect(listed.replace(/\\/g, '/')).toContain('theirs');
      expect(listed).not.toContain(id);
    } finally {
      rmSync(elsewhere, { recursive: true, force: true, maxRetries: 10 });
    }
  });
});

const made = (collection: 'Criaturas' | 'Errores' = 'Criaturas') => {
  const { id } = createItem(
    project,
    {
      collection,
      title: 'Algo',
      fields: collection === 'Criaturas' ? { fdesc: 'Lenta' } : {},
      actor: you,
    },
    now,
  );
  if (collection === 'Criaturas') updateItemState(project.db, id, 'sland', now());
  return id;
};

describe('what a closed item leaves under .otea/', () => {
  it('goes with its branch once the item is Done and its branch is in the base, and nothing else goes', async () => {
    const id = made();
    leftBy(id, { merged: true });
    // Another item's worktree and scratch, and a folder of the person's own, stay.
    leftBy('OTHER-1', { merged: false });
    mkdirSync(under('tmp', 'mine'), { recursive: true });

    landed(id);
    await afterTheMove();

    expect(existsSync(under('tmp', id))).toBe(false);
    expect(existsSync(under('worktrees', id))).toBe(false);
    expect(branches()).not.toContain(`change/${id}`);
    expect(existsSync(under('worktrees', 'OTHER-1'))).toBe(true);
    expect(existsSync(under('tmp', 'OTHER-1'))).toBe(true);
    expect(existsSync(under('tmp', 'mine'))).toBe(true);
    expect(existsSync(join(root, 'README.md'))).toBe(true);
    expect(branches()).toContain('change/OTHER-1');
  });

  // Otea's mark in a copy `leftBy` made, saying what else it says of it.
  const marked = (id: string, extra: { branch?: string; borrowed?: true } = {}) =>
    writeFileSync(
      markOf(under('worktrees', id), COPY_MARK) as string,
      JSON.stringify({ id, branch: `change/${id}`, base: 'main', ...extra }),
    );

  // «Merged» is into the base the copy was made from, whatever the person's checkout is on.
  it('judges a branch against the copy’s base, not what the person has checked out', async () => {
    git(root, 'switch', '-q', '-c', 'side');
    leftBy('MIO-1', { merged: true });
    marked('MIO-1');
    expect((await tidyClosedItem(root, 'MIO-1')).worktree).toBe(true);
    expect(branches()).toContain('change/MIO-1');
    leftBy('MIO-2', { merged: false });
    marked('MIO-2');
    git(root, 'switch', '-q', 'main');
    git(root, 'merge', '-q', '--no-edit', 'change/MIO-2');
    git(root, 'switch', '-q', 'side');
    expect((await tidyClosedItem(root, 'MIO-2')).branch).toBe('change/MIO-2');
  });

  it.each([{ borrowed: true as const }, { branch: 'change/other' }])(
    'keeps a branch the mark says is not the item’s (%o)',
    async (says) => {
      leftBy('MIO-1', { merged: true });
      marked('MIO-1', says);
      expect((await tidyClosedItem(root, 'MIO-1')).worktree).toBe(true);
      expect(branches()).toContain('change/MIO-1');
    },
  );

  // B63: a branch of the person's that Otea would not give out, which an agent then put in a
  // worktree made by hand at the item's path: no mark says anything of it, and it is not the item's.
  it('keeps a branch of the person’s that was there before the hand-made worktree', async () => {
    execFileSync('git', ['branch', 'spike'], {
      cwd: root,
      env: { ...process.env, GIT_COMMITTER_DATE: '2026-01-01T00:00:00Z' },
    });
    git(root, 'worktree', 'add', '-q', under('worktrees', 'MIO-1'), 'spike');

    expect(await tidyClosedItem(root, 'MIO-1')).toMatchObject({
      worktree: true,
      branch: undefined,
    });
    expect(branches()).toContain('spike');
  });

  // What the worker's text says: `git worktree add .otea/worktrees/<id> -b <branch>`, any name.
  it.each(['fix-login', 'change/MIO-1-the-login', 'MIO-1'])(
    'takes %s, a branch made for the item’s own worktree',
    async (branch) => {
      git(root, 'worktree', 'add', '-q', '-b', branch, under('worktrees', 'MIO-1'), 'main');

      expect((await tidyClosedItem(root, 'MIO-1')).branch).toBe(branch);
    },
  );

  // A branch that was there before the worktree goes only by its name, as Otea writes it.
  const olderTaken = async (branch: string) => {
    execFileSync('git', ['branch', branch], {
      cwd: root,
      env: { ...process.env, GIT_COMMITTER_DATE: '2026-01-01T00:00:00Z' },
    });
    git(root, 'worktree', 'add', '-q', under('worktrees', 'MIO-1'), branch);
    return (await tidyClosedItem(root, 'MIO-1')).branch;
  };

  it.each(['change/MIO-1-the-login', 'change/MIO-1-2fa-login-2', 'MIO-1'])(
    'takes %s, an older branch named for the item',
    async (branch) => {
      expect(await olderTaken(branch)).toBe(branch);
    },
  );

  // With no mark and a name Otea would not write for the item, it is in doubt: it stays.
  it.each([
    'change/MIO-12-other',
    'release/mio-1',
    'release/MIO-1.0',
    'release/MIO-1-2.0',
    'MIO-1-2',
    'spike-MIO-1',
  ])('keeps %s, an older branch', async (branch) => {
    expect(await olderTaken(branch)).toBeUndefined();
  });

  it('goes when the person drops it, but a branch the base does not hold stays', async () => {
    const id = made('Errores');
    leftBy(id, { merged: false });

    dropItem(project, { id, actor: you, channel: 'ui', reason: 'ya no', motive: 'duplicado' }, now);
    await afterTheMove();

    expect(getItem(project, id).closes).toBe('discarded');
    expect(existsSync(under('tmp', id))).toBe(false);
    expect(existsSync(under('worktrees', id))).toBe(false);
    // Never merged: its work is only there.
    expect(branches()).toContain(`change/${id}`);
  });

  it.each(['develop', 'lanzamiento'])(
    'keeps %s, a branch the repository lives on, though the item was worked on it',
    async (kept) => {
      const id = made();
      const remote = join(root, '.otea', 'origin.git');
      git(root, 'init', '-q', '--bare', remote);
      git(root, 'remote', 'add', 'origin', remote);
      git(root, 'push', '-q', 'origin', 'main', 'main:refs/heads/lanzamiento');
      git(root, 'fetch', '-q', 'origin');
      git(root, 'remote', 'set-head', 'origin', 'lanzamiento');
      git(root, 'worktree', 'add', '-q', '-B', kept, under('worktrees', id), 'main');

      const done = await tidyClosedItem(root, id);

      expect(done).toMatchObject({ worktree: true, branch: undefined });
      expect(branches()).toContain(kept);
    },
  );

  // The project as it is opened hands its tidy what its boards protect.
  it('keeps the branch a board of the project protects', async () => {
    const home = mkdtempSync(join(tmpdir(), 'otea-tidy-home-'));
    const opened = initProject(root, { local: true }, { OTEA_HOME: home });
    try {
      const def = landing();
      def.parts.fbranch = {
        id: 'fbranch',
        name: 'Rama',
        kind: 'branch',
        hint: '',
        options: [],
        guard: { push: ['sland'], base: 'staging' },
      };
      def.steps = [
        step('sdo', 'Hacer'),
        step('sland', 'Integrar', {
          reviewer: 'none',
          hand: [{ ref: 'fbranch', req: 'no', fresh: false }],
        }),
      ];
      publishAs(opened, def, 'bguard', now);
      git(root, 'worktree', 'add', '-q', '-B', 'staging', under('worktrees', 'A-1'), 'main');

      opened.tidy?.('A-1', 'done');
      await afterTheMove();

      expect(existsSync(under('worktrees', 'A-1'))).toBe(false);
      expect(branches()).toContain('staging');
    } finally {
      opened.db.close();
      rmSync(home, { recursive: true, force: true, maxRetries: 10 });
    }
  });

  it('keeps a branch it is told is a base, and the default one of a remote that is not origin', async () => {
    git(root, 'worktree', 'add', '-q', '-B', 'staging', under('worktrees', 'A-1'), 'main');
    expect(await tidyClosedItem(root, 'A-1', ['staging'])).toMatchObject({ branch: undefined });

    git(root, 'remote', 'add', 'upstream', 'https://example.invalid/x.git');
    git(root, 'update-ref', 'refs/remotes/upstream/principal', 'main');
    git(root, 'remote', 'set-head', 'upstream', 'principal');
    git(root, 'worktree', 'add', '-q', '-B', 'principal', under('worktrees', 'A-2'), 'main');
    expect(await tidyClosedItem(root, 'A-2')).toMatchObject({ branch: undefined });

    expect(branches()).toEqual(expect.arrayContaining(['staging', 'principal']));
  });

  it('leaves a worktree with changes of its own where it is', async () => {
    const id = made();
    leftBy(id, { merged: true });
    writeFileSync(join(under('worktrees', id), 'unsaved.txt'), 'half a thought');

    landed(id);
    await afterTheMove();

    expect(existsSync(under('worktrees', id, 'unsaved.txt'))).toBe(true);
    expect(branches()).toContain(`change/${id}`);
  });

  it('never reaches outside .otea/ by an id that names a path', async () => {
    mkdirSync(join(root, 'keep'), { recursive: true });
    project.tidy?.('../../keep', 'done');
    project.tidy?.('..', 'done');
    await tidyIdle();
    expect(existsSync(join(root, 'keep'))).toBe(true);
    expect(existsSync(join(root, 'README.md'))).toBe(true);
  });
});
