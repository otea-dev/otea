import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { makeCopy, readCopyMark } from '../app/copy.ts';
import { getItem, updateItem } from '../app/items.ts';
import { judgeNamed, type Look } from '../app/named-branch.ts';
import { sendBackItem } from '../app/next.ts';
import { openProject } from '../app/project.ts';
import { runTree } from '../app/run-tree.ts';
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
  const at = (folder: string) => git('-C', folder, 'branch', '--show-current');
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
    await refusedOn('mine', /no handoff of it recorded/);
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

  // Where the file system tells the case apart, `Main` is simply no branch and nothing can go wrong.
  it.skipIf(process.platform === 'linux')(
    'never puts a copy on main for a Branch written Main',
    async () => {
      await sentBack();
      git('switch', '-q', '-c', 'elsewhere');
      await ok('update', id, '--field', 'Rama=Main');
      await claim();
      expect(at(tree()).toLowerCase()).not.toBe('main');
    },
    120_000,
  );

  // A folder made by hand (or by an agent) at the item's path has no mark of Otea's: it is handed out
  // by the same rule as any branch.
  const byHand = (branch: string, ...from: string[]) =>
    git(
      'worktree',
      'add',
      '-q',
      ...(from.length === 0 ? [] : ['-b', branch]),
      tree(),
      ...(from.length === 0 ? [branch] : from),
    );

  it('does not hand out a folder it did not make on a default or another item’s branch', async () => {
    await sentBack();
    withRemote();
    git('push', '-q', 'origin', `${own}:refs/heads/develop`);
    git('branch', 'develop', own);
    git('remote', 'set-head', 'origin', 'develop');
    await create('Another');
    await ok('update', 'CAM-2', '--field', 'Rama=theirs');
    for (const [branch, why] of [
      ['develop', /protected or default/],
      ['theirs', /CAM-2/],
      ['unnamed', /Otea did not make/],
    ] as const) {
      if (branch !== 'develop') git('branch', branch, own);
      byHand(branch);
      await ok('update', id, '--field', `Rama=${own}`);
      if (branch === 'unnamed') await ok('update', id, '--field', 'Rama=');
      const claimed = await claim();
      expect(claimed.out).toMatch(/Otea made no copy/);
      expect(claimed.out).toMatch(why);
      expect(rama()).not.toContain(branch);
      await ok('release', id, '--as', 'kiln');
      git('worktree', 'remove', tree());
    }
  }, 120_000);

  it('hands out a folder made by hand on the item’s proven branch, leaving it unmarked', async () => {
    await sentBack();
    byHand(own);
    const claimed = await claim();
    expect(claimed.out).toContain(`(branch ${own},`);
    expect(readCopyMark(tree())).toBeUndefined();
  }, 120_000);

  // On Windows `git worktree remove` goes through a junction and empties what it points at, so the
  // way out the claim says is run here as said, over one.
  it('says a way out of a folder that keeps what a link in it points at', async () => {
    await sentBack();
    byHand(own);
    git('merge', '-q', '--ff-only', own);
    const theirs = join(repo.dir, '.otea', 'theirs');
    mkdirSync(theirs);
    writeFileSync(join(theirs, 'kept.txt'), 'the person’s');
    symlinkSync(theirs, join(tree(), 'node_modules'), 'junction');
    const claimed = await claim();
    expect(claimed.out).not.toContain('git worktree remove');
    const said = /git worktree move "([^"]+)" "([^"]+)"/.exec(claimed.out);
    expect(said, claimed.out).not.toBeNull();
    git('worktree', 'move', said?.[1] as string, said?.[2] as string);
    expect(readFileSync(join(theirs, 'kept.txt'), 'utf8')).toBe('the person’s');
    await ok('release', id, '--as', 'kiln');
    expect((await claim()).out).toContain('Your copy:');
    expect(readFileSync(join(theirs, 'kept.txt'), 'utf8')).toBe('the person’s');
  }, 120_000);

  it('says how to give a renamed branch its name back, and when a new one takes a lost one’s place', async () => {
    await create('Make it faster');
    await ok('next', '--collection', 'Cambios', '--claim', '--copy');
    const branch = readCopyMark(tree())?.branch as string;
    await ok('release', id);
    git('-C', tree(), 'branch', '-m', 'renamed');
    const renamed = await ok('next', '--collection', 'Cambios', '--claim', '--copy');
    expect(renamed.out).toContain(`git branch -m ${branch}`);
    await ok('release', id);
    git('worktree', 'remove', tree());
    git('branch', '-q', '-D', 'renamed');
    await ok('update', id, '--field', 'Rama=cambio/lost');
    await ok('update', id, '--field', `Rama=${branch}`);
    const project = openProject(repo.dir);
    try {
      updateItem(project, {
        id,
        fields: { Rama: 'cambio/lost' },
        actor: { kind: 'otea', name: 'otea' },
      });
    } finally {
      project.db.close();
    }
    const lost = await ok('next', '--collection', 'Cambios', '--claim', '--copy');
    expect(lost.out).toContain('Your copy:');
    expect(lost.out).toContain('cambio/lost, the branch the item named');
  }, 120_000);

  it('says when the branch is not one Otea made, and how many commits it holds', async () => {
    await sentBack();
    const claimed = await claim();
    expect(claimed.out).toContain(`${own} is not a branch Otea made: it holds 1 commit over main`);
  }, 120_000);

  it('does not take a branch made again from a base that has the recorded commit', async () => {
    await sentBack();
    git('merge', '-q', '--ff-only', own);
    git('branch', '-q', '-D', own);
    git('switch', '-q', '-c', own);
    const theirs = commit('theirs.txt');
    git('switch', '-q', 'main');
    await refusedOn(own, /nothing shows/);
    expect(git('rev-parse', own)).toBe(theirs);
  }, 120_000);

  it('says when the item’s branch could not be fetched', async () => {
    const tip = await sentBack();
    withRemote();
    git('switch', '-q', own);
    commit('later.txt');
    git('push', '-q', 'origin', own);
    git('switch', '-q', 'main');
    git('update-ref', `refs/heads/${own}`, tip);
    git('update-ref', `refs/remotes/origin/${own}`, tip);
    // A lock on the tracking ref: origin answers, the fetch does not.
    writeFileSync(join(repo.dir, '.git', 'refs', 'remotes', 'origin', `${own}.lock`), '');
    const claimed = await claim();
    expect(claimed.out).toContain(`could not fetch ${own} from origin`);
  }, 120_000);

  it('says what to run for a worktree whose folder was deleted by hand, and that works', async () => {
    await sentBack();
    const other = join(repo.dir, '.otea', 'other');
    git('worktree', 'add', '-q', other, own);
    for (const gone of [other, tree()]) {
      rmSync(gone, { recursive: true, force: true });
      const claimed = await claim();
      expect(claimed.out).toContain('Otea made no copy');
      expect(claimed.out).toContain('git worktree remove "');
      git('worktree', 'remove', gone);
      await ok('release', id, '--as', 'kiln');
      expect((await claim()).out).toContain('Your copy:');
      await ok('release', id, '--as', 'kiln');
    }
  }, 120_000);

  it('says a copy in the middle of a rebase is on no branch', async () => {
    await sentBack();
    await claim();
    expect(() => git('-C', tree(), 'rebase', '-f', '--exec', 'false', 'HEAD~1')).toThrow();
    await ok('release', id, '--as', 'kiln');
    const again = await claim();
    expect(again.out).toContain('is on no branch');
    expect(again.out).not.toContain('is not a worktree');
  }, 120_000);

  it('says what a copy that was there lacks: origin’s commits and the earlier round’s', async () => {
    const tip = await sentBack();
    withRemote();
    await claim();
    const later = join(repo.dir, '.otea', 'later');
    git('worktree', 'add', '-q', '--detach', later, own);
    writeFileSync(join(later, 'later.txt'), 'later');
    git('-C', later, 'add', 'later.txt');
    git('-C', later, 'commit', '-q', '-m', 'later');
    git('-C', later, 'push', '-q', 'origin', `HEAD:refs/heads/${own}`);
    await ok('release', id, '--as', 'kiln');
    expect((await claim()).out).toContain(`git merge origin/${own}`);
    await ok('release', id, '--as', 'kiln');
    git('-C', tree(), 'reset', '-q', '--keep', 'main');
    expect((await claim()).out).toContain(
      `The earlier round's commit ${tip.slice(0, 7)} on ${own} is not in this copy`,
    );
  }, 120_000);

  it('starts fresh, and says so, once the item’s branch landed by squash', async () => {
    await sentBack();
    git('merge', '-q', '--squash', own);
    git('commit', '-q', '-m', 'landed');
    const claimed = await claim();
    expect(claimed.out).toContain(`${own} is in main already`);
    expect(claimed.out).not.toContain("earlier round's commit");
    expect(at(tree())).not.toBe(own);
  }, 120_000);

  it('takes a git that did not answer as no answer, never as no', async () => {
    const tip = await sentBack();
    // The real git, but for one command that fails as a broken one would.
    const failing =
      (command: string): Look =>
      async (args) => {
        const ran = await runTree('git', args, { cwd: repo.dir, timeoutMs: 30_000 });
        return args[0] === command ? { ...ran, code: 128, output: 'fatal: broken' } : ran;
      };
    for (const command of ['cat-file', 'merge-base']) {
      const judged = await judgeNamed(failing(command), {
        checkout: repo.dir,
        id,
        base: 'main',
        baseCommit: git('rev-parse', 'main'),
        named: {
          branch: own,
          written: false,
          recorded: [{ branch: own, commit: tip }],
          guarded: [],
          others: [],
        },
      });
      expect('why' in judged && judged.why).toContain(`git did not answer`);
    }
  }, 120_000);

  it('says a recorded commit the repository does not have, with no command that cannot work', async () => {
    const out = await makeCopy({
      checkout: repo.dir,
      id,
      title: 'x',
      base: 'main',
      prefix: 'cambio/',
      named: {
        branch: '',
        written: false,
        recorded: [{ branch: own, commit: '0'.repeat(40) }],
        guarded: [],
        others: [],
      },
      slots: join(repo.dir, '.otea', 'slots'),
      alive: () => true,
    });
    const said = out.lines.join('\n');
    expect(said).toContain('is not in this repository');
    expect(said).not.toContain('git merge');
  }, 120_000);

  it('finds its copy again in a checkout reached through a link', async () => {
    const link = `${repo.dir}-link`;
    symlinkSync(repo.dir, link, 'junction');
    try {
      const make = () =>
        makeCopy({
          checkout: link,
          id,
          title: 'x',
          base: 'main',
          prefix: 'cambio/',
          slots: join(repo.dir, '.otea', 'slots'),
          alive: () => true,
        });
      expect((await make()).made).toBe(true);
      const again = await make();
      expect(again.made ? again.kept : again.why).toBe(true);
    } finally {
      rmSync(link, { recursive: false, force: true });
    }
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

  it('does not take another branch that holds its handed-off commit', async () => {
    const tip = await sentBack();
    git('branch', 'staging', own);
    await ok('update', id, '--field', 'Rama=staging');
    await refusedOn('staging', /no handoff of it recorded/);
    expect(git('rev-parse', 'staging')).toBe(tip);
  }, 120_000);

  it.each(['', 'main', 'cambio/typo'])(
    'says the earlier round’s commit is not in a new copy when the Branch reads "%s"',
    async (written) => {
      const tip = await sentBack();
      await ok('update', id, '--field', `Rama=${written}`);
      const claimed = await claim();
      expect(existsSync(join(tree(), 'work.txt'))).toBe(false);
      expect(claimed.out).toContain(
        `The earlier round's commit ${tip.slice(0, 7)} on ${own} is not in this copy`,
      );
    },
    120_000,
  );

  it('says how to have here a branch that is only on a remote other than origin, and then takes it', async () => {
    const tip = await sentBack();
    git('update-ref', `refs/remotes/github/${own}`, tip);
    git('branch', '-q', '-D', own);
    await refusedOn(own, new RegExp(`only on github: make it here \\(git branch ${own} github/`));
    git('branch', own, `github/${own}`);
    await claim();
    expect(at(tree())).toBe(own);
  }, 120_000);

  it('takes no branch while origin’s default cannot be known', async () => {
    await sentBack();
    withRemote();
    git('remote', 'set-url', 'origin', join(repo.dir, 'gone.git'));
    await refusedOn(own, /default branch/);
  }, 120_000);

  it('takes again the branch Otea named, before any handoff', async () => {
    await create('Make it faster');
    await ok('next', '--collection', 'Cambios', '--claim', '--copy');
    const branch = readCopyMark(tree())?.branch as string;
    await ok('release', id);
    git('worktree', 'remove', tree());
    await ok('next', '--collection', 'Cambios', '--claim', '--copy');
    expect(readCopyMark(tree())?.branch).toBe(branch);
    // Otea made it, so it is still Otea's to delete once merged.
    expect(readCopyMark(tree())?.borrowed).toBeUndefined();
  }, 120_000);

  it('starts fresh from the base once the item’s branch is merged', async () => {
    await sentBack();
    git('merge', '-q', '--ff-only', own);
    await claim();
    expect(readCopyMark(tree())?.branch).not.toBe(own);
    expect(existsSync(join(tree(), 'work.txt'))).toBe(true);
  }, 120_000);

  it.each(['rebase', 'bisect'])(
    'does not move a branch under %s in another folder',
    async (what) => {
      const tip = await sentBack();
      withRemote();
      git('switch', '-q', own);
      commit('later.txt');
      git('push', '-q', 'origin', own);
      git('reset', '-q', '--keep', tip);
      git('switch', '-q', 'main');
      const other = join(repo.dir, '.otea', 'other');
      git('worktree', 'add', '-q', other, own);
      if (what === 'rebase') {
        // Stops after the commit, the branch detached and under rebase.
        expect(() => git('-C', other, 'rebase', '-f', '--exec', 'false', 'HEAD~1')).toThrow();
      } else {
        git('-C', other, 'bisect', 'start');
        git('-C', other, 'switch', '-q', '--detach');
      }
      const before = git('rev-parse', own);
      await refusedOn(own, new RegExp(`under ${what}`));
      expect(git('rev-parse', own)).toBe(before);
    },
    120_000,
  );

  it('does not hand out a copy switched to another branch', async () => {
    await create('Make it faster');
    await ok('next', '--collection', 'Cambios', '--claim', '--copy');
    const branch = readCopyMark(tree())?.branch as string;
    await ok('release', id);
    git('-C', tree(), 'switch', '-q', '-c', 'elsewhere');
    // Whatever the Branch says: the new name, or nothing.
    for (const written of ['elsewhere', '']) {
      await ok('update', id, '--field', `Rama=${written}`);
      const again = await ok('next', '--collection', 'Cambios', '--claim', '--copy');
      expect(again.out).toMatch(new RegExp(`Otea made no copy: .*${branch}`));
      expect(rama()).not.toContain(branch);
      if (written === '') expect(rama()).not.toContain('elsewhere');
      await ok('release', id);
    }
  }, 120_000);

  it('says once where to read the claims show leaves out', async () => {
    await create('Make it faster');
    await ok('next', '--collection', 'Cambios', '--claim');
    const first = await ok('show', id);
    expect(first.out).not.toContain('otea events --item');
    await ok('release', id);
    await ok('next', '--collection', 'Cambios', '--claim');
    const shown = await ok('show', id);
    expect(shown.out.split(`otea events --item ${id}`)).toHaveLength(2);
  }, 120_000);

  it('says it too of the one claim left out, when another agent took the item over from it', async () => {
    await create('Make it faster');
    await ok('next', '--collection', 'Cambios', '--claim');
    const project = openProject(repo.dir);
    project.db.prepare('UPDATE items SET lease_expires_at = ?').run('2026-01-01T00:00:00.000Z');
    project.db.close();
    declareProfiles(repo.dir, 'kiln');
    await ok('claim', id, '--as', 'kiln');
    const shown = await ok('show', id);
    expect(shown.out).toContain('taken over from quill');
    expect(shown.out).toContain(`otea events --item ${id}`);
  }, 120_000);

  it('leaves a borrowed branch when the closed item’s copy is tidied', async () => {
    await sentBack();
    await claim();
    git('merge', '-q', '--ff-only', own);
    expect((await tidyClosedItem(repo.dir, id)).worktree).toBe(true);
    expect(git('branch', '--list', own)).toContain(own);
  }, 120_000);
});
