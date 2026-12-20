import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { makeCopy } from './copy.ts';
import { git, installModules, type World, world } from './paperwork-testing.ts';
import { tidyAt, tidyIdle } from './tidy.ts';

// What closing an item takes away of a copy Otea made (app/tidy.ts): the copy, with the dependencies
// it holds, and never anything a link inside it names.

let made: World | undefined;
afterEach(() => {
  made?.remove();
  made = undefined;
});

const copyOf = async (w: World) => {
  const out = await makeCopy({
    checkout: w.repo,
    id: 'CHA-1',
    title: 'x',
    base: 'main',
    prefix: 'change/',
    slots: join(w.dir, 'slots'),
    alive: (pid) => pid === process.pid,
  });
  if (!out.made) throw new Error(out.why);
  return out;
};

describe('closing an item whose copy Otea made', () => {
  it('takes the copy and its dependencies away, and the branch the base holds', async () => {
    made = world();
    installModules(made.repo);
    const copy = await copyOf(made);
    expect(existsSync(join(copy.path, 'node_modules', 'a'))).toBe(true);
    git(made.repo, 'merge', '--ff-only', copy.branch);
    tidyAt(made.repo)('CHA-1', 'done');
    await vi.waitFor(() => expect(existsSync(copy.path)).toBe(false), { timeout: 20_000 });
    await tidyIdle();
    expect(git(made.repo, 'branch', '--format=%(refname:short)')).toBe('main');
    expect(readFileSync(join(made.repo, 'node_modules', 'a', 'index.js'), 'utf8')).toContain("'a'");
  });

  it("never follows a junction an agent left in the copy to the person's own dependencies", async () => {
    made = world();
    installModules(made.repo);
    const copy = await copyOf(made);
    // The old habit, the very one that emptied a folder in 0.14: node_modules linked to the person's.
    const own = join(made.repo, 'node_modules');
    const inside = join(copy.path, 'packages', 'x');
    mkdirSync(inside, { recursive: true });
    symlinkSync(own, join(inside, 'node_modules'), 'junction');
    tidyAt(made.repo)('CHA-1', 'discarded');
    await vi.waitFor(() => expect(existsSync(join(copy.path, 'node_modules'))).toBe(false), {
      timeout: 20_000,
    });
    await new Promise((done) => setTimeout(done, 500));
    expect(readFileSync(join(own, 'a', 'index.js'), 'utf8')).toContain("'a'");
    expect(readFileSync(join(own, 'b', 'index.js'), 'utf8')).toContain("'b'");
  });

  it('keeps a copy that has changes nobody committed, as it always did', async () => {
    made = world();
    const copy = await copyOf(made);
    writeFileSync(join(copy.path, 'new.txt'), 'work');
    tidyAt(made.repo)('CHA-1', 'done');
    await new Promise((done) => setTimeout(done, 1_500));
    expect(readFileSync(join(copy.path, 'new.txt'), 'utf8')).toBe('work');
  });
});
