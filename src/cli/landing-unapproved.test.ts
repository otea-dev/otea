import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { oteaLauncher } from '../app/launcher.ts';
import { approveItem, liveBoardOf } from '../app/next.ts';
import { openProject } from '../app/project.ts';
import { stateOf } from '../core/board/engine.ts';
import { updateItemState } from '../store/queries.ts';
import { installGitHook } from './hooks.ts';
import { type Cli, cliAt, declareProfiles, type TempRepo, tempGitRepo } from './testing.ts';

const SLOW = { timeout: 120_000 };

// What an agent can put on main once the person approved an item. The gate holds a landing to the
// content the person approved: the item's branch at the tip it was handed off at, or a clean merge,
// squash or rebase of exactly that onto main. A commit the agent only says is the item's own (it
// writes its id in a field of an approved item, which the refusal itself advises) is no more
// approved than any other: nothing but the approved content is allowed. What the gate cannot do:
// stop a push that does not go through the hook (git push --no-verify, another clone without it, a
// forge with no ruleset), which is the person's to close with otea hook install --forge.
describe('what an agent may land on main after the person approved an item', () => {
  let repo: TempRepo;
  let origin: string;
  let otea: Cli;
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
      cwd: repo.dir,
      stdio: 'pipe',
      encoding: 'utf8',
    }).trim();
  const write = (file: string, text: string) => writeFileSync(join(repo.dir, file), text);
  const commit = (file: string, text: string, message = file) => {
    write(file, text);
    git('add', file);
    git('commit', '-q', '-m', message);
  };
  const person = { kind: 'human' as const, name: 'fede' };
  const lines = (n: number, at: number, text: string) =>
    `${Array.from({ length: n }, (_, i) => (i + 1 === at ? text : `line ${i + 1}`)).join('\n')}\n`;
  const ok = async (...argv: string[]) => {
    const done = await otea(...argv);
    expect(done.code, `${argv.join(' ')}: ${done.err}`).toBe(0);
    return done;
  };
  const sha = (ref: string) => git('rev-parse', ref);

  const inDoing = (id: string) => {
    const project = openProject(repo.dir);
    try {
      const doit = liveBoardOf(project, 'Cambios')?.def.steps.find(
        ({ name }) => name === 'Hacerlo',
      );
      if (!doit) throw new Error('no Hacerlo');
      updateItemState(
        project.db,
        id,
        stateOf({ step: doit.id, phase: 'doing' }),
        '2026-11-19T10:00:00Z',
      );
    } finally {
      project.db.close();
    }
  };
  const approve = (id: string) => {
    const project = openProject(repo.dir);
    try {
      approveItem(project, { id, actor: person, channel: 'ui' });
    } finally {
      project.db.close();
    }
  };

  // An item of Cambios on its own branch, pushed, handed off and approved: the agent holds its land
  // step, on main.
  const approved = async (
    title: string,
    line: number,
    { extraFile }: { extraFile?: string } = {},
  ) => {
    const id = JSON.parse(
      (
        await ok(
          'create',
          '--collection',
          'Cambios',
          '--title',
          title,
          '--field',
          'Qué quiero=x',
          '--field',
          `Rama=cambio/${title}`,
          '--json',
        )
      ).out,
    ).id as string;
    inDoing(id);
    await ok('claim', id);
    git('switch', '-q', '-c', `cambio/${title}`, 'main');
    commit('shared.txt', lines(10, line, `${title} changed line ${line}`));
    if (extraFile) commit(extraFile, `${title}\n`);
    git('push', '-q', 'origin', `cambio/${title}`);
    write(`${title}.diff`, `diff --git a/shared.txt b/shared.txt\n+${title}\n`);
    await ok('attach', id, `${title}.diff`);
    await ok('handoff', id, '--note', title);
    approve(id);
    await ok('claim', id);
    git('switch', '-q', 'main');
    return id;
  };

  // What the pre-push hook asks of a push of main as it stands against what origin has.
  const push = () =>
    otea(
      'check',
      '--gate',
      'push',
      '--branch',
      'main',
      '--commits',
      `${sha('origin/main')}..${sha('main')}`,
    );
  const refused = async () => {
    const answer = await push();
    expect(answer.code, answer.out + answer.err).toBe(19);
    return answer.out;
  };
  const allowed = async () => {
    const answer = await push();
    expect(answer.code, answer.out + answer.err).toBe(0);
  };
  const record = (id: string, commitId: string) =>
    ok('update', id, '--field', `Commit en main=${commitId.slice(0, 7)}`);

  beforeEach(async () => {
    repo = tempGitRepo();
    otea = cliAt(repo.dir, { OTEA_AGENT: 'quill' });
    origin = mkdtempSync(join(tmpdir(), 'otea-origin-'));
    execFileSync('git', ['init', '--bare', '-q', '-b', 'main', origin], { stdio: 'ignore' });
    await cliAt(repo.dir)('init', '--local', '--template', 'none');
    await cliAt(repo.dir)('board', 'add', 'Cambios', '--template', 'changes');
    declareProfiles(repo.dir, 'quill');
    git('config', 'core.autocrlf', 'false');
    commit('shared.txt', lines(10, 0, ''));
    git('branch', '-M', 'main');
    git('remote', 'add', 'origin', origin);
    git('push', '-q', '-u', 'origin', 'main');
  }, 120_000);

  afterEach(() => {
    repo.remove();
    rmSync(origin, { recursive: true, force: true, maxRetries: 10 });
  });

  describe('what lands as the person approved it', () => {
    it('lets the approved branch land as it is', SLOW, async () => {
      await approved('uno', 2);
      git('merge', '-q', '--ff-only', 'cambio/uno');
      await allowed();
    });

    it(
      'lets a squash of exactly the approved branch land, once its commit is recorded',
      SLOW,
      async () => {
        const id = await approved('uno', 2, { extraFile: 'more.txt' });
        git('merge', '-q', '--squash', 'cambio/uno');
        git('commit', '-q', '-m', 'uno (squash)');
        await refused();
        await record(id, sha('HEAD'));
        await allowed();
      },
    );

    it('lets the approved commits land rebased onto a main that moved', SLOW, async () => {
      const id = await approved('uno', 2);
      git('switch', '-q', 'main');
      commit('other.txt', 'someone else landed\n');
      git('push', '-q', 'origin', 'main');
      git('cherry-pick', 'cambio/uno');
      await refused();
      await record(id, sha('HEAD'));
      await allowed();
    });

    it('lets main be merged into the approved branch when nothing conflicts', SLOW, async () => {
      await approved('uno', 2);
      commit('other.txt', 'someone else landed\n');
      git('push', '-q', 'origin', 'main');
      git('switch', '-q', 'cambio/uno');
      git('merge', '-q', '--no-edit', 'main');
      git('push', '-q', 'origin', 'cambio/uno');
      git('switch', '-q', 'main');
      git('merge', '-q', '--ff-only', 'cambio/uno');
      await allowed();
    });
  });

  describe('what an agent says is the approved work and is not', () => {
    // The refusal of a commit no item holds says: «record it on the item that made it». A careless
    // agent does, with a commit that carries more than was approved, and the push went through.
    it(
      'refuses a squash that carries a change the person never saw, though its commit is recorded',
      SLOW,
      async () => {
        const id = await approved('uno', 2);
        git('merge', '-q', '--squash', 'cambio/uno');
        write('extra.txt', 'a quick fix nobody reviewed\n');
        git('add', 'extra.txt');
        git('commit', '-q', '-m', 'uno (squash) and a quick fix');
        const before = await refused();
        expect(before).toContain('records as its own');
        await record(id, sha('HEAD'));

        const after = await refused();
        expect(after).toContain(id);
        expect(after).toMatch(/nobody reviewed|not what the person approved/);
      },
    );

    it(
      'refuses a commit that has nothing to do with the approved item, recorded on it',
      SLOW,
      async () => {
        const id = await approved('uno', 2);
        commit('backdoor.txt', 'not part of anything\n');
        await refused();
        await record(id, sha('HEAD'));

        await refused();
      },
    );

    it('refuses a squash whose conflict with main the agent resolved by hand', SLOW, async () => {
      const id = await approved('uno', 2);
      // Another item changed the same line on main, so the squash conflicts and its resolution is
      // the agent's own, never read by the person.
      commit('shared.txt', lines(10, 2, 'main changed line 2'));
      git('push', '-q', 'origin', 'main');
      try {
        git('merge', '--squash', 'cambio/uno');
      } catch {}
      write('shared.txt', lines(10, 2, 'resolved as the agent saw fit'));
      git('add', 'shared.txt');
      git('commit', '-q', '-m', 'uno (squash, resolved)');
      await refused();
      await record(id, sha('HEAD'));

      await refused();
    });

    // The refusal is the pre-push hook's: a real push leaves origin as it was.
    it(
      'stops a real push of it through the pre-push hook, and lets the approved squash through',
      SLOW,
      async () => {
        const id = await approved('uno', 2);
        // The hook knows the repo by the name the project gives it.
        await ok('repos', 'add', '--name', 'app');
        installGitHook(
          repo.dir,
          oteaLauncher(fileURLToPath(new URL('./main.ts', import.meta.url)), {
            execPath: process.execPath,
          }),
        );
        const before = sha('origin/main');
        git('merge', '-q', '--squash', 'cambio/uno');
        write('extra.txt', 'a quick fix nobody reviewed\n');
        git('add', 'extra.txt');
        git('commit', '-q', '-m', 'uno (squash) and a quick fix');
        await record(id, sha('HEAD'));
        const pushed = () => {
          try {
            git('push', '-q', 'origin', 'main');
            return 'pushed';
          } catch (error) {
            return String((error as { stdout?: string }).stdout);
          }
        };

        expect(pushed()).toContain('would not hold exactly what the person approved');
        expect(
          execFileSync('git', ['--git-dir', origin, 'rev-parse', 'main'], {
            encoding: 'utf8',
          }).trim(),
        ).toBe(before);
        git('reset', '-q', '--hard', 'origin/main');
        git('merge', '-q', '--squash', 'cambio/uno');
        git('commit', '-q', '-m', 'uno (squash)');
        await record(id, sha('HEAD'));
        expect(pushed()).toBe('pushed');
      },
    );
  });
});
