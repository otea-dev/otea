import { existsSync, mkdirSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { makeCopy } from './copy.ts';
import { git, installModules, type World, world } from './paperwork-testing.ts';
import { sweepAt, sweepWhereAsked, tidyAt, tidyIdle } from './tidy.ts';

// Closing an item never holds the process that closes it, and what a process that ended half way
// left is finished at the next start, touching nothing that is not Otea's own copy.

let made: World | undefined;
afterEach(() => {
  made?.remove();
  made = undefined;
});

// The longest time the event loop went without a turn while `during` ran: what a server that answers
// requests would have made its callers wait.
async function longestStall(during: () => Promise<void>): Promise<number> {
  let last = Date.now();
  let longest = 0;
  const timer = setInterval(() => {
    const now = Date.now();
    longest = Math.max(longest, now - last);
    last = now;
  }, 10);
  try {
    await during();
    // The turn that follows a blocked loop is where the wait shows.
    await new Promise((done) => setTimeout(done, 30));
  } finally {
    clearInterval(timer);
  }
  return longest;
}

const heavy = (folder: string, files: number) => {
  for (let n = 0; n < files; n++) {
    const dir = join(folder, 'node_modules', `p${n % 50}`);
    if (n < 50) mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, `f${n}.js`), 'x');
  }
};

const copyOf = async (w: World, id = 'CHA-1') => {
  const out = await makeCopy({
    checkout: w.repo,
    id,
    title: 'x',
    base: 'main',
    prefix: 'change/',
    slots: join(w.dir, 'slots'),
    alive: (pid) => pid === process.pid,
  });
  if (!out.made) throw new Error(out.why);
  return out;
};

describe('closing an item whose worktree holds its own dependencies', () => {
  it('does not stop the process that closes it while git removes them', async () => {
    made = world();
    // An agent's own worktree (not Otea's copy), with a folder of dependencies git ignores, and a
    // git that is slow on it (what a large tree on a slow disk is): every status takes two seconds.
    const tree = join(made.repo, '.otea', 'worktrees', 'CHA-1');
    git(made.repo, 'worktree', 'add', '-q', '-b', 'change/CHA-1', tree);
    heavy(tree, 500);
    git(made.repo, 'merge', '--ff-only', 'change/CHA-1');
    git(made.repo, 'config', 'core.fsmonitor', 'sleep 2; exit 1');
    const slow = Date.now();
    git(tree, 'status', '--porcelain');
    expect(Date.now() - slow).toBeGreaterThan(1_800);
    const stalled = await longestStall(async () => {
      tidyAt(made?.repo ?? '')('CHA-1', 'done');
      await vi.waitFor(() => expect(existsSync(tree)).toBe(false), { timeout: 60_000 });
    });
    // A git waited for in place stops the process its whole two seconds. Less than half of that
    // cannot be it: it is what a busy machine takes to start a process and give the loop its turn.
    expect(stalled).toBeLessThan(1_000);
    // The branch is deleted after the folder: the test's own folders go once git is done with them.
    await tidyIdle();
  }, 90_000);
});

describe('the sweep at the start', () => {
  it('finishes the copy of a closed item that a process left half removed, and keeps an open one', async () => {
    made = world();
    installModules(made.repo);
    const closed = await copyOf(made, 'CHA-1');
    const open = await copyOf(made, 'CHA-2');
    git(made.repo, 'merge', '--ff-only', closed.branch);
    // The process that was removing CHA-1 ended with its dependencies half gone.
    writeFileSync(join(closed.path, 'node_modules', 'a', 'index.js'), 'half');
    await sweepAt(made.repo, (id) => id === 'CHA-1');
    expect(existsSync(closed.path)).toBe(false);
    expect(existsSync(join(open.path, 'node_modules', 'a'))).toBe(true);
    expect(git(made.repo, 'branch', '--format=%(refname:short)')).toContain(open.branch);
  });

  it('removes a half-made folder of dependencies nobody is making, and not one being made now', async () => {
    made = world();
    const base = join(made.repo, '.otea', 'worktrees');
    mkdirSync(join(base, 'CHA-1.copying', 'x'), { recursive: true });
    mkdirSync(join(base, 'CHA-2.copying', 'x'), { recursive: true });
    const old = new Date(Date.now() - 3 * 3_600_000);
    utimesSync(join(base, 'CHA-1.copying'), old, old);
    await sweepAt(made.repo, () => false);
    expect(existsSync(join(base, 'CHA-1.copying'))).toBe(false);
    expect(existsSync(join(base, 'CHA-2.copying'))).toBe(true);
  });

  it('never removes what is not a copy Otea made: a folder git does not list, a link, a path in the name', async () => {
    made = world();
    const base = join(made.repo, '.otea', 'worktrees');
    mkdirSync(join(base, 'CHA-9', 'node_modules'), { recursive: true });
    writeFileSync(join(base, 'CHA-9', 'node_modules', 'mine.txt'), "the person's");
    mkdirSync(join(made.repo, 'keep'), { recursive: true });
    writeFileSync(join(made.repo, 'keep', 'mine.txt'), "the person's");
    await sweepAt(made.repo, () => true);
    expect(existsSync(join(base, 'CHA-9', 'node_modules', 'mine.txt'))).toBe(true);
    expect(existsSync(join(made.repo, 'keep', 'mine.txt'))).toBe(true);
  });
});

describe('the sweep in a project that did not say yes', () => {
  // An agent's own worktree of a closed item, made by itself (no mark of Otea's in it).
  const theirs = (w: World) => {
    const tree = join(w.repo, '.otea', 'worktrees', 'CHA-1');
    git(w.repo, 'worktree', 'add', '-q', '-b', 'change/CHA-1', tree);
    git(w.repo, 'merge', '--ff-only', 'change/CHA-1');
    return tree;
  };

  it('touches nothing while the setting is off and no copy of Otea’s is there', async () => {
    made = world();
    const tree = theirs(made);
    await sweepWhereAsked(made.repo, () => true, false);
    expect(existsSync(tree)).toBe(true);
    expect(git(made.repo, 'worktree', 'list')).toContain('CHA-1');
  });

  it('sweeps once the setting is on', async () => {
    made = world();
    const tree = theirs(made);
    await sweepWhereAsked(made.repo, () => true, true);
    expect(existsSync(tree)).toBe(false);
  });

  it('sweeps where a copy marked by Otea is, whatever the setting says', async () => {
    made = world();
    const mine = await copyOf(made, 'CHA-2');
    git(made.repo, 'merge', '--ff-only', mine.branch);
    await sweepWhereAsked(made.repo, (id) => id === 'CHA-2', false);
    expect(existsSync(mine.path)).toBe(false);
  });
});
