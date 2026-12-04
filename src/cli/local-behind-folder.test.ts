import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createItem } from '../app/items.ts';
import { memoryContext, projectOf, publishAs } from '../app/testing.ts';
import { stateOf } from '../core/board/engine.ts';
import { DONE } from '../core/board/model.ts';
import { instantiate, requireTemplate } from '../core/board/templates.ts';
import { updateItemState } from '../store/queries.ts';
import { localBehindOf } from './local-behind.ts';

// D-64f4cf (confirm-rc17, t04): the person ran `otea start` in the folder above their repo, so the
// project's folder is that parent and the repo is a checkout inside it. An item landed on the
// remote and went Done, the repo's local main stayed behind, and nothing said so: the check looked
// for the checkout at the project's folder, found no repo there, and read «nothing to bring up to
// date». The checkout is the repo below the folder.
describe('a local main behind in a repo below the project folder', () => {
  let parent: string;
  let origin: string;
  const git = (cwd: string, ...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
      cwd,
      stdio: 'pipe',
      encoding: 'utf8',
    }).trim();

  beforeEach(() => {
    parent = realpathSync.native(mkdtempSync(join(tmpdir(), 'otea-parent-')));
    origin = realpathSync.native(mkdtempSync(join(tmpdir(), 'otea-origin-')));
    execFileSync('git', ['init', '--quiet', '--bare', origin], { stdio: 'ignore' });
  });

  afterEach(() => {
    rmSync(parent, { recursive: true, force: true, maxRetries: 10 });
    rmSync(origin, { recursive: true, force: true, maxRetries: 10 });
  });

  it('says the local main is behind, naming the repo checkout, not the project folder', () => {
    const repo = join(parent, 'repo');
    mkdirSync(repo);
    git(repo, 'init', '--quiet', '-b', 'main');
    writeFileSync(join(repo, 'shop.css'), 'a\n');
    git(repo, 'add', 'shop.css');
    git(repo, 'commit', '-q', '-m', 'first');
    git(repo, 'remote', 'add', 'origin', origin);
    git(repo, 'push', '-q', '-u', 'origin', 'main');
    // What landed: a commit pushed to main from somewhere else, as an agent's worktree does.
    const tree = join(parent, 'tree');
    git(repo, 'worktree', 'add', '-q', '--detach', tree);
    writeFileSync(join(tree, 'shop.css'), 'b\n');
    git(tree, 'commit', '-q', '-am', 'second');
    git(tree, 'push', '-q', 'origin', 'HEAD:main');
    const landed = git(tree, 'rev-parse', '--short', 'HEAD');
    git(repo, 'fetch', '-q', 'origin');

    const ctx = memoryContext();
    const def = instantiate(requireTemplate('changes'), 'en', {}, undefined, { keep: true });
    publishAs(ctx, def, 'bcha');
    const project = projectOf(parent, ctx);
    const { id } = createItem(project, {
      collection: def.name,
      title: 'Red button',
      fields: { want: 'x', branch: 'main', commit: landed },
      actor: { kind: 'human', name: 'fede' },
    });
    updateItemState(ctx.db, id, stateOf({ closed: DONE }), new Date().toISOString());

    const behind = localBehindOf(project, id);

    expect(behind).toMatchObject({ base: 'main', behind: 1, state: 'ready', checkout: repo });
  });
});
