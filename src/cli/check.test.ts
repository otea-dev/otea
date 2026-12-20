import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getBoardRecord, listBoardSummaries, publishBoard, saveDraft } from '../app/boards.ts';
import { moveItem } from '../app/items.ts';
import { oteaLauncher } from '../app/launcher.ts';
import { openProject } from '../app/project.ts';
import { EXIT_CODES } from './exit-codes.ts';
import { installGitHook } from './hooks.ts';
import {
  assistantShows,
  type Cli,
  cliAt,
  damageObject,
  presetCollection,
  tempGitRepo,
} from './testing.ts';

// Under a refused push into a protected base, how the person lands a commit of their own
// (P2S-R3-4), in the language of the board, Spanish here.
const FOR_PERSON =
  'Para la persona: si el commit es tuyo, pásalo por el tablero (pídele a tu agente un ítem y apruébalo en Otea) o súbelo tú esta vez con git push --no-verify, que se salta la revisión de Otea. Un agente nunca usa --no-verify.';

// A push of main that brings one commit no approved item holds or records (P5-R3-3): the agent's
// refusal, and what the person reads under it.
const stray = (commit: string, subject: string) =>
  `push refused: main would take 1 commit that no approved item holds on its branch or records as its own: ${commit} (${subject}). Tareas de repo protects main: it takes only the branches of approved items, as they were pushed, and the commits an approved or Done item records by its id. If an approved item made it, record it on that item: while it is landed, in the field its step asks for (otea update <id> --field "<field>=${commit}"); once it is Done, with otea merged <id> --commit ${commit}. Recording a commit does not approve it: where the item's handoff recorded the commit the person approved, the push must hold exactly that, as it is or squashed, rebased or merged onto main. If no approved item made it, push nothing of it: ask the person, otea ask <id> "<question>".`;
const strayForPerson = (commit: string, subject: string) =>
  `Para la persona: esta subida lleva a main 1 cambio que ningún ítem aprobado reconoce como suyo: ${commit} «${subject}». La revisión de Otea, que corre en su hook de git, frena lo que no aprobaste. Si es de un ítem que ya aprobaste, pídele a tu agente que anote ese cambio en el ítem; si el ítem espera tu revisión, revísalo en el escritorio de Otea; luego vuelve a subir. Si el cambio es tuyo, súbelo tú esta vez con git push --no-verify, que se salta la revisión de Otea. Un agente nunca usa --no-verify.`;

describe('check', () => {
  let repo: ReturnType<typeof tempGitRepo>;
  let otea: Cli;
  let name: string;
  let task: string;

  const json = async (...argv: string[]) => JSON.parse((await otea(...argv, '--json')).out);
  // The person's own moves: approving the proposal, then the work.
  const person = (id: string, to: string) => {
    const project = openProject(repo.dir);
    try {
      moveItem(project, {
        id,
        to,
        actor: { kind: 'human', name: 'ana' },
        channel: 'ui',
      });
    } finally {
      project.db.close();
    }
  };

  const ORIGIN = 'https://github.com/acme/keys.git';

  beforeEach(async () => {
    repo = tempGitRepo();
    execFileSync('git', ['checkout', '--quiet', '-b', 'chg-1/keys'], { cwd: repo.dir });
    execFileSync('git', ['remote', 'add', 'origin', ORIGIN], { cwd: repo.dir });
    name = basename(repo.dir);
    otea = cliAt(repo.dir, { OTEA_AGENT: 'claude' });
    await otea('init');
    presetCollection(repo.dir, 'changes', 'change');
    await otea('create', '--collection', 'changes', '--title', 'Keys');
    task = (
      await json(
        'create',
        '--collection',
        'Tareas de repo',
        '--parent',
        'CHANGES-1',
        '--title',
        'Keys here',
        '--field',
        `repo=${name}`,
        '--field',
        'branch=chg-1/keys',
      )
    ).id;
  });

  afterEach(() => repo.remove());

  it('refuses a push before the proposal is approved, in the board’s words', async () => {
    expect(await otea('check', '--gate', 'push', '--branch', '--repo')).toEqual({
      code: 19,
      out: `push refused: ${task} is in Propuesta; its branch can be pushed only while Implementar is being done.\n`,
      err: '',
    });
  });

  it('allows a push while implementing and refuses it in review; merges only once Done', async () => {
    person(task, 'implementing');

    expect(await otea('check', '--gate', 'push', '--branch', '--repo')).toMatchObject({
      code: 0,
      out: `push allowed: ${task} is being done in Implementar.\n`,
    });
    expect((await otea('check', '--gate', 'merge', '--branch', '--repo')).code).toBe(19);
    await otea('move', task, 'implementing__review');
    expect((await otea('check', '--gate', 'push', '--branch', '--repo')).code).toBe(19);
    person(task, 'done');

    expect((await otea('check', '--gate', 'merge', '--branch', '--repo')).code).toBe(0);
    expect((await otea('check', '--gate', 'push', '--branch', '--repo')).code).toBe(19);
  });

  it('knows a clone of the repo in another folder by the repo’s name, not the folder’s', async () => {
    const clone = tempGitRepo();
    try {
      const at = cliAt(clone.dir, { OTEA_AGENT: 'claude' });
      execFileSync('git', ['checkout', '--quiet', '-b', 'chg-1/keys'], { cwd: clone.dir });
      execFileSync('git', ['remote', 'add', 'origin', 'git@github.com:acme/keys'], {
        cwd: clone.dir,
      });
      const { id } = JSON.parse((await otea('projects', 'current', '--json')).out);
      await at('projects', 'add', '.', '--to', id);

      expect(await at('check', '--gate', 'push', '--branch', '--repo')).toMatchObject({
        code: 19,
        out: `push refused: ${task} is in Propuesta; its branch can be pushed only while Implementar is being done.\n`,
      });
    } finally {
      clone.remove();
    }
  });

  it('reads in the repos of a project from before, under the names its items give them', async () => {
    const project = openProject(repo.dir);
    try {
      project.db.exec('DELETE FROM repos; UPDATE project SET repos_read = 0');
    } finally {
      project.db.close();
    }
    const clone = tempGitRepo();
    try {
      execFileSync('git', ['remote', 'add', 'origin', ORIGIN], { cwd: clone.dir });
      const { id } = JSON.parse((await otea('projects', 'current', '--json')).out);
      await cliAt(clone.dir)('projects', 'add', '.', '--to', id);

      expect(await json('repos', 'list')).toEqual([
        { name, identity: 'remote:github.com/acme/keys' },
      ]);
    } finally {
      clone.remove();
    }
  });

  it('refuses, in a project, a push from a repo it cannot tell is one of the project’s', async () => {
    const nested = join(repo.dir, 'vendor', 'lib');
    mkdirSync(nested, { recursive: true });
    execFileSync('git', ['init', '--quiet', '-b', 'chg-1/keys'], { cwd: nested });
    const result = await cliAt(nested)('check', '--gate', 'push', '--branch', '--repo');

    expect(result).toMatchObject({ code: 19, out: '' });
    expect(result.err).toContain(`push refused: cannot tell which repo ${nested}`);
    expect(result.err).toContain('otea repos add');

    const commit = ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '--allow-empty'];
    execFileSync('git', [...commit, '--quiet', '-m', 'one'], { cwd: nested });
    expect((await cliAt(nested)('repos', 'add', '--name', 'lib')).code).toBe(0);
    const named = await cliAt(nested)('check', '--gate', 'push', '--branch', '--repo');
    expect(named.code).toBe(0);
    expect(named.err).toContain('no item with a push gate matches');
  });

  it('takes the branch and the repo by name, and other fields with --field', async () => {
    const named = ['--branch', 'chg-1/keys', '--repo', name, '--json'];

    expect(await json('check', '--gate', 'push', ...named.slice(0, -1))).toEqual({
      gate: 'push',
      allowed: false,
      items: [
        expect.objectContaining({
          id: task,
          allowed: false,
          text: `push refused: ${task} is in Propuesta; its branch can be pushed only while Implementar is being done.`,
        }),
      ],
    });
    expect(
      (await otea('check', '--gate', 'push', '--field', `repo=${name}`, '--field', 'pr=#1')).code,
    ).toBe(0);
  });

  it('names the steps beside their ids in --json', async () => {
    const { items } = await json('check', '--gate', 'push', '--branch', '--repo');

    expect(items).toEqual([
      expect.objectContaining({
        stateName: 'Propuesta',
        allowedIn: ['implementing'],
        allowedInNames: ['Implementar'],
      }),
    ]);
  });

  it('allows the action, with a note on stderr, when nothing matches or nothing gates it', async () => {
    for (const argv of [
      ['--gate', 'push', '--branch', 'other'],
      ['--gate', 'merge', '--branch', '--repo', 'elsewhere'],
    ]) {
      const result = await otea('check', ...argv);
      expect(result).toMatchObject({ code: 0, out: '' });
      expect(result.err).toContain('no item with a');
    }
    expect(await json('check', '--gate', 'push', '--branch', 'other')).toMatchObject({
      allowed: true,
      items: [],
    });
  });

  it('fails open outside a project, and when there is no branch to default to', async () => {
    const elsewhere = tempGitRepo();
    try {
      const outside = await cliAt(elsewhere.dir)('check', '--gate', 'push', '--branch', 'x');
      expect(outside).toMatchObject({ code: 0, out: '' });
      expect(outside.err).toContain('could not check');
    } finally {
      elsewhere.remove();
    }
    const plain = join(repo.dir, '..', `${name}-plain`);
    mkdirSync(plain);
    const noGit = await cliAt(plain)('check', '--gate', 'push', '--branch');
    expect(noGit).toMatchObject({ code: 0 });
    expect(noGit.err).toContain('could not check');
  });

  it('still refuses a field given twice as a usage error', async () => {
    const result = await otea('check', '--gate', 'push', '--branch', '--field', 'branch=x');

    expect(result.code).toBe(2);
    expect(result.err).toContain('Field "branch" given twice');
  });

  it('refuses a field no board or preset names as a usage error, not a silent allow', async () => {
    const result = await otea('check', '--gate', 'push', '--branch', 'x', '--field', 'Rpo=api');

    expect(result.code).toBe(2);
    expect(result.err).toContain('"Rpo"');
  });

  it('refuses a gate nobody declares as a usage error, naming the gates there are', async () => {
    for (const gate of ['deploy', 'psuh']) {
      const result = await otea('check', '--gate', gate, '--branch', '--repo');

      expect(result.code).toBe(2);
      expect(result.out).toBe('');
      expect(result.err).toContain(`Unknown gate "${gate}"; the gates are merge, push`);
    }
  });

  it('matches the repo whatever its case, as git hosts and the folder it defaults to do', async () => {
    for (const repoName of [name.toUpperCase(), name.toLowerCase()]) {
      const result = await otea('check', '--gate', 'push', '--branch', '--repo', repoName);

      expect(result.code).toBe(19);
      expect(result.out).toContain(`push refused: ${task}`);
    }
  });

  it('gives a refused gate its own exit code, not the one of an unexpected failure', async () => {
    expect(EXIT_CODES.gate_refused).toBe(19);
    const codes = Object.entries(EXIT_CODES).filter(([, code]) => code === 19);
    expect(codes).toEqual([['gate_refused', 19]]);
  });

  // While its branch is frozen in review, an agent attaches nothing: the reviewer would approve
  // work the branch never got (P3C-8).
  it('refuses an agent’s attach while the branch is frozen in review', async () => {
    person(task, 'implementing');
    writeFileSync(join(repo.dir, 'out.log'), 'ok\n');
    expect((await otea('attach', task, 'out.log')).code).toBe(0);
    await otea('move', task, 'implementing__review');

    const frozen = await otea('attach', task, 'out.log', '--caption', 'later');
    expect(frozen.code).toBe(4);
    expect(frozen.err).toContain(
      `Not attached to ${task}: its branch is frozen while Implementar is reviewed, so the reviewer reads only what was handed off. Push and attach once it is sent back.`,
    );
  });

  // Done with its branch not merged yet lists as the desk says it, never as merged (P6-R2-11).
  it('lists a Done item whose branch is not merged yet apart from a merged one', async () => {
    person(task, 'implementing');
    await otea('move', task, 'implementing__review');
    person(task, 'done');
    const listed = await otea('list', '--collection', 'Tareas de repo');
    expect(listed.out).toMatch(new RegExp(`${task}\\s+Done, not merged\\s`));
    await otea('merged', task, '--commit', 'abc1234');
    expect((await otea('list', '--collection', 'Tareas de repo')).out).not.toContain('not merged');
  });

  // An item that names no branch has none to freeze or push (P4-R2-4): the refusal says only that
  // the review holds.
  it('words the refusal without a branch when the item names none', async () => {
    const none = (
      await json(
        'create',
        '--collection',
        'Tareas de repo',
        '--parent',
        'CHANGES-1',
        '--title',
        'Notes',
        '--field',
        `repo=${name}`,
        '--field',
        'branch=notes',
      )
    ).id;
    person(none, 'implementing');
    const project = openProject(repo.dir);
    try {
      // Rama left empty, as on a board where it is optional.
      project.db
        .prepare(
          "UPDATE items SET fields = (SELECT json_group_object(key, CASE WHEN value = 'notes' THEN '' ELSE value END) FROM json_each(items.fields)) WHERE id = ?",
        )
        .run(none);
    } finally {
      project.db.close();
    }
    // Nothing of it may be pushed yet, and show says so, in its Branch lines and its gates (P5-R3-2).
    const shown = (await otea('show', none)).out;
    expect(shown).not.toMatch(/may push|push allowed/);
    expect(shown).toContain('Rama is empty: push nothing until it is set');
    expect(shown).toContain('Gates: push blocked');
    writeFileSync(join(repo.dir, 'out.log'), 'ok\n');
    await otea('move', none, 'implementing__review');

    const refused = await otea('attach', none, 'out.log');
    expect(refused.code).toBe(4);
    expect(refused.err).toContain(
      `Not attached to ${none}: Implementar is being reviewed, so the reviewer reads only what was handed off. Attach it once it is sent back.`,
    );
  });

  describe('with the base branch protected', () => {
    const git = (...args: string[]) =>
      execFileSync('git', args, { cwd: repo.dir, stdio: 'pipe', encoding: 'utf8' }).trim();
    const commit = (message: string) =>
      git(
        '-c',
        'user.name=t',
        '-c',
        'user.email=t@t',
        'commit',
        '-q',
        '--allow-empty',
        '-m',
        message,
      );
    const push = (...argv: string[]) => otea('check', '--gate', 'push', ...argv);

    // The person turns on "protect the base branch too" in Studio and publishes.
    beforeEach(() => {
      const project = openProject(repo.dir);
      try {
        const board = listBoardSummaries(project).find(
          ({ collection }) => collection === 'Tareas de repo',
        );
        const live = board && getBoardRecord(project, board.id).live;
        if (!board || !live) throw new Error('no Tareas de repo board');
        const def = structuredClone(live.definition);
        const branch = Object.values(def.parts).find((part) => part.guard);
        if (!branch?.guard) throw new Error('no protected branch');
        branch.guard.base = 'main';
        saveDraft(project, board.id, { definition: def, baseVersion: live.version });
        publishBoard(project, board.id, { moves: {}, by: { kind: 'human', name: 'ana' } });
      } finally {
        project.db.close();
      }
      commit('root');
      git('branch', 'main');
      git('update-ref', 'refs/remotes/origin/main', 'main');
    });

    it('refuses a local merge into the base while the item is reviewed, and allows it once Done', async () => {
      person(task, 'implementing');
      commit('keys');
      await otea('move', task, 'implementing__review');
      git('checkout', '-q', 'main');
      git('merge', '-q', '--ff-only', 'chg-1/keys');

      expect(await push('--branch', '--repo')).toEqual({
        code: 19,
        out: `push refused: ${task} is in Implementar, round 1; main takes its branch only once ${task} is Done.\n${FOR_PERSON}\n`,
        err: '',
      });
      person(task, 'done');
      expect(await push('--branch', '--repo')).toMatchObject({
        code: 0,
        out: `push allowed: ${task} is Done; main takes its branch.\n`,
      });
    });

    it('takes a Done branch this checkout knows only from the remote, as a fresh clone does', async () => {
      person(task, 'implementing');
      commit('keys');
      git('update-ref', 'refs/remotes/origin/chg-1/keys', 'chg-1/keys');
      await otea('move', task, 'implementing__review');
      person(task, 'done');
      git('checkout', '-q', 'main');
      git('merge', '-q', '--ff-only', 'origin/chg-1/keys');
      git('branch', '-q', '-D', 'chg-1/keys');

      expect(await push('--branch', '--repo')).toMatchObject({
        code: 0,
        out: `push allowed: ${task} is Done; main takes its branch.\n`,
      });
    });

    it('refuses a local branch that holds commits its remote never got, so nobody reviewed', async () => {
      person(task, 'implementing');
      commit('keys');
      git('update-ref', 'refs/remotes/origin/chg-1/keys', 'chg-1/keys');
      await otea('move', task, 'implementing__review');
      person(task, 'done');
      commit('after the review');
      git('checkout', '-q', 'main');
      git('merge', '-q', '--ff-only', 'chg-1/keys');

      expect(await push('--branch', '--repo')).toEqual({
        code: 19,
        out: `push refused: chg-1/keys holds commits origin/chg-1/keys never got, so nobody reviewed them; main takes ${task}'s branch only as it was pushed.\n${FOR_PERSON}\n`,
        err: '',
      });
    });

    // git switch -c X origin/main gives X the upstream origin/main: what the remote has of X is
    // still origin/X, so an approved branch pushed there lands (P1-R2-1).
    it('compares a branch made from origin/main with origin/<branch>, not with its upstream', async () => {
      person(task, 'implementing');
      commit('keys');
      git('update-ref', 'refs/remotes/origin/chg-1/keys', 'chg-1/keys');
      git('branch', '-q', '--set-upstream-to=origin/main', 'chg-1/keys');
      await otea('move', task, 'implementing__review');
      person(task, 'done');
      git('checkout', '-q', 'main');
      git('merge', '-q', '--ff-only', 'chg-1/keys');

      expect(await push('--branch', '--repo')).toMatchObject({
        code: 0,
        out: `push allowed: ${task} is Done; main takes its branch.\n`,
      });
      git('checkout', '-q', 'chg-1/keys');
      commit('after the review');
      git('checkout', '-q', 'main');
      git('merge', '-q', '--ff-only', 'chg-1/keys');
      expect(await push('--branch', '--repo')).toEqual({
        code: 19,
        out: `push refused: chg-1/keys holds commits origin/chg-1/keys never got, so nobody reviewed them; main takes ${task}'s branch only as it was pushed.\n${FOR_PERSON}\n`,
        err: '',
      });
    });

    it('falls back to the upstream when the remote has no branch of the same name', async () => {
      person(task, 'implementing');
      commit('keys');
      git('branch', '-q', '--set-upstream-to=origin/main', 'chg-1/keys');
      await otea('move', task, 'implementing__review');
      person(task, 'done');
      git('checkout', '-q', 'main');
      git('merge', '-q', '--ff-only', 'chg-1/keys');

      expect(await push('--branch', '--repo')).toEqual({
        code: 19,
        out: `push refused: chg-1/keys holds commits origin/main never got, so nobody reviewed them; main takes ${task}'s branch only as it was pushed.\n${FOR_PERSON}\n`,
        err: '',
      });
    });

    it('refuses a push into the base that brings in commits no item’s branch holds', async () => {
      person(task, 'implementing');
      commit('keys');
      await otea('move', task, 'implementing__review');
      person(task, 'done');
      git('checkout', '-q', 'main');
      git('merge', '-q', '--ff-only', 'chg-1/keys');
      const reviewed = git('rev-parse', 'HEAD');
      commit('never reviewed');
      const extra = git('rev-parse', 'HEAD').slice(0, 7);

      expect(await push('--branch', '--repo')).toEqual({
        code: 19,
        out: `${stray(extra, 'never reviewed')}\n${strayForPerson(extra, 'never reviewed')}\n`,
        err: '',
      });
      git('reset', '-q', '--hard', reviewed);
      expect((await push('--branch', '--repo')).code).toBe(0);
    });

    // Field study F1, day 2: an agent committed straight on main in the shared checkout while CAM-1
    // was in review. No hook runs on a commit, and the repo had no pre-push hook either, so nothing
    // said anything until the person ran git log. The push gate would refuse these commits (the test
    // above); until a push, the agents and the person must be told that main holds work nobody
    // approved, because every worktree cut from main carries it.
    describe('what show says of the local base', () => {
      const WARNING = 'Warning: your local main holds';
      const inReview = async () => {
        person(task, 'implementing');
        commit('keys');
        await otea('move', task, 'implementing__review');
        git('checkout', '-q', 'main');
      };
      const another = async (branch: string, repoName = name) =>
        (
          await json(
            'create',
            '--collection',
            'Tareas de repo',
            '--parent',
            'CHANGES-1',
            '--title',
            'Other',
            '--field',
            `repo=${repoName}`,
            '--field',
            `branch=${branch}`,
          )
        ).id as string;

      it('warns that the local base holds commits nobody approved, before any push', async () => {
        await inReview();
        commit('never reviewed');
        const extra = git('rev-parse', 'HEAD');

        const shown = (await otea('show', task)).out;
        expect(shown).toContain(
          `${WARNING} 1 commit that origin/main (as last fetched) lacks and no approved item holds or records, so nobody reviewed it: ${extra.slice(0, 7)} (never reviewed).`,
        );
        expect(shown).toContain(`Do not push main or cut a branch from it for ${task}`);
        // The assistant, who reads where an item stands and not its page, is warned of it too.
        const state = await assistantShows(repo.dir, task);
        expect(state).toContain(
          `${WARNING} 1 commit that origin/main (as last fetched) lacks and no approved item holds or records, so nobody reviewed it: ${extra.slice(0, 7)} (never reviewed).`,
        );
        const data = await json('show', task);
        expect(data.baseStray).toMatchObject({
          base: 'main',
          remote: 'origin/main',
          commits: [{ commit: extra, subject: 'never reviewed' }],
        });
      });

      it('says nothing when the base is where the remote has it', async () => {
        await inReview();

        expect((await otea('show', task)).out).not.toContain(WARNING);
        expect((await json('show', task)).baseStray).toBeUndefined();
      });

      it('says nothing of a closed item', async () => {
        await inReview();
        person(task, 'done');
        commit('never reviewed');

        expect((await otea('show', task)).out).not.toContain(WARNING);
      });

      it('says nothing of an item that works on the base itself', async () => {
        person(task, 'implementing');
        await otea('update', task, '--field', 'branch=main');
        git('checkout', '-q', 'main');
        commit('its own work');

        expect((await otea('show', task)).out).not.toContain(WARNING);
      });

      it('says nothing when the repo has no remote-tracking base to measure against', async () => {
        await inReview();
        git('update-ref', '-d', 'refs/remotes/origin/main');
        commit('never reviewed');

        expect((await otea('show', task)).out).not.toContain(WARNING);
      });

      it('says nothing of the base of another repo the project has no checkout of', async () => {
        await inReview();
        commit('never reviewed');
        const elsewhere = await another('chg-2/there', 'elsewhere');

        expect((await otea('show', elsewhere)).out).not.toContain(WARNING);
      });

      // The moment the agent must push: what the person approved is in the local base and waits for
      // its push. It is no stray, so show must not tell the agent to push nothing.
      it('does not warn of an approved branch merged into the local base', async () => {
        const open = await another('chg-2/other');
        await inReview();
        person(task, 'done');
        git('merge', '-q', '--ff-only', 'chg-1/keys');

        expect((await otea('show', open)).out).not.toContain(WARNING);
      });

      it('does not warn of a commit an approved item records as its own, and warns again for another', async () => {
        const open = await another('chg-2/other');
        await inReview();
        person(task, 'done');
        commit('Logo 2026');
        const logo = git('rev-parse', 'HEAD').slice(0, 7);
        expect((await otea('show', open)).out).toContain(`${logo} (Logo 2026)`);
        expect((await otea('merged', task, '--commit', logo)).code).toBe(0);

        expect((await otea('show', open)).out).not.toContain(WARNING);
        commit('never reviewed');
        expect((await otea('show', open)).out).toContain('(never reviewed)');
      });
    });

    // P5-R3-3: a board that commits approved work straight on main, in its land step, writes each
    // commit's id on its item (Commit en main). git push origin main was refused all the same, «this
    // push brings in none», and the only advice was --no-verify.
    it('takes into the base the commits approved or Done items record as their own, and names the rest', async () => {
      git('checkout', '-q', 'main');
      commit('Logo 2026');
      const logo = git('rev-parse', 'HEAD').slice(0, 7);
      const project = openProject(repo.dir);
      try {
        // Its Rama left empty, as on a board where it is asked only when the piece is in the repo.
        project.db
          .prepare(
            "UPDATE items SET fields = (SELECT json_group_object(key, CASE WHEN value = 'chg-1/keys' THEN '' ELSE value END) FROM json_each(items.fields)) WHERE id = ?",
          )
          .run(task);
      } finally {
        project.db.close();
      }
      person(task, 'implementing');
      const noted = await otea('update', task, '--field', `Descripción=Hecho en main: ${logo}`);
      expect(noted.code, noted.err).toBe(0);
      await otea('move', task, 'implementing__review');
      expect((await push('--branch', '--repo')).code).toBe(19);
      person(task, 'done');

      expect(await push('--branch', '--repo')).toMatchObject({
        code: 0,
        out: `push allowed: ${task} is Done and records ${logo} as its own; main takes it.\n`,
      });
      commit('Retoques');
      const extra = git('rev-parse', 'HEAD').slice(0, 7);
      expect(await push('--branch', '--repo')).toEqual({
        code: 19,
        out: `${stray(extra, 'Retoques')}\n${strayForPerson(extra, 'Retoques')}\n`,
        err: '',
      });
    });

    it('takes a merge commit that joins a Done branch into the base', async () => {
      person(task, 'implementing');
      commit('keys');
      await otea('move', task, 'implementing__review');
      person(task, 'done');
      git('checkout', '-q', 'main');
      commit('on main meanwhile');
      git('update-ref', 'refs/remotes/origin/main', 'main');
      git(
        '-c',
        'user.name=t',
        '-c',
        'user.email=t@t',
        'merge',
        '-q',
        '--no-ff',
        '-m',
        'merge',
        'chg-1/keys',
      );

      expect(await push('--branch', '--repo')).toMatchObject({
        code: 0,
        out: `push allowed: ${task} is Done; main takes its branch.\n`,
      });
    });

    it('stops a real push into the base through the pre-push hook until the item is Done', async () => {
      const remote = tempGitRepo();
      try {
        const bare = join(remote.dir, 'origin.git');
        execFileSync('git', ['init', '-q', '--bare', bare]);
        git('push', '-q', '--no-verify', bare, 'main:main');
        installGitHook(
          repo.dir,
          oteaLauncher(fileURLToPath(new URL('./main.ts', import.meta.url)), {
            execPath: process.execPath,
          }),
        );
        person(task, 'implementing');
        commit('keys');
        await otea('move', task, 'implementing__review');
        git('checkout', '-q', 'main');
        git('merge', '-q', '--ff-only', 'chg-1/keys');

        const refused = (() => {
          try {
            git('push', '-q', bare, 'main');
            return 'pushed';
          } catch (error) {
            return String((error as { stdout?: string }).stdout);
          }
        })();
        expect(refused).toContain(
          `push refused: ${task} is in Implementar, round 1; main takes its branch only once ${task} is Done.`,
        );
        expect(git('--git-dir', bare, 'rev-parse', 'main')).not.toBe(git('rev-parse', 'main'));
        person(task, 'done');
        commit('rides along unreviewed');
        const riding = (() => {
          try {
            git('push', '-q', bare, 'main');
            return 'pushed';
          } catch (error) {
            return String((error as { stdout?: string }).stdout);
          }
        })();
        expect(riding).toContain(
          'push refused: main would take 1 commit that no approved item holds on its branch or records as its own',
        );
        git('reset', '-q', '--hard', 'chg-1/keys');
        git('push', '-q', bare, 'main');
        expect(git('--git-dir', bare, 'rev-parse', 'main')).toBe(git('rev-parse', 'main'));
      } finally {
        remote.remove();
      }
    });

    // The check reads the commit the remote has to tell what a push brings in beyond the branches
    // approved. A git that does not answer for it is no «the remote has nothing»: the commits that
    // ride along were never read, and the push is not allowed on that silence.
    // Nor is a history it cannot walk (`for-each-ref`, `log`) «nothing outside».
    it.each([
      ['the commit the remote has', () => git('rev-parse', 'main')],
      ['a commit in the middle of what the push sends', () => git('rev-parse', 'HEAD~2')],
    ])(
      'refuses a push, rather than allowing it, when git does not answer for %s',
      async (_label, damaged) => {
        const from = git('rev-parse', 'main');
        person(task, 'implementing');
        commit('keys');
        commit('more');
        await otea('move', task, 'implementing__review');
        person(task, 'done');
        git('checkout', '-q', 'main');
        git('merge', '-q', '--ff-only', 'chg-1/keys');
        commit('rides along unreviewed');
        const sent = [
          '--branch',
          'main',
          '--repo',
          '--commits',
          `${from}..${git('rev-parse', 'HEAD')}`,
        ];
        expect((await push(...sent)).code).toBe(19);

        const restore = damageObject(repo.dir, damaged(), 'corrupt');
        const silent = await push(...sent);
        restore();

        expect(silent.code).toBe(19);
        expect(silent.out).toMatch(
          /^push refused: could not check: git did not answer in .* \(exit 128: .*\)\. Nothing was allowed\. Push again; if it fails the same way/,
        );
        expect(silent.out).not.toContain('--no-verify');
      },
    );

    it('refuses a push to the base that brings in no item, by the commits the push sends', async () => {
      const root = git('rev-parse', 'HEAD');
      git('checkout', '-q', 'main');
      commit('straight onto main');
      const head = git('rev-parse', 'HEAD');
      // The commit it sends, by its id and subject, for the agent and the person (P5-R3-3).
      const none = `${stray(head.slice(0, 7), 'straight onto main')}\n${strayForPerson(head.slice(0, 7), 'straight onto main')}\n`;

      expect(await push('--branch', '--repo')).toEqual({ code: 19, out: none, err: '' });
      expect(await push('--branch', 'main', '--repo', '--commits', `${root}..${head}`)).toEqual({
        code: 19,
        out: none,
        err: '',
      });
      // A delete brings in nothing to name: the base's own refusal.
      expect(
        await push('--branch', 'main', '--repo', '--commits', `${head}..${'0'.repeat(40)}`),
      ).toEqual({
        code: 19,
        out: `push refused: main is the base branch Tareas de repo protects; it takes only the branch of an item of Tareas de repo that is Done, and this push brings in none.\n${FOR_PERSON}\n`,
        err: '',
      });
      // P8-R3-4: a force push back to an older commit removes commits from main.
      expect(await push('--branch', 'main', '--repo', '--commits', `${head}..${root}`)).toEqual({
        code: 19,
        out: `push refused: this push removes commits from main, the base branch Tareas de repo protects; main only takes the branch of an item of Tareas de repo that is Done, added on top of what it has.\n${FOR_PERSON}\n`,
        err: '',
      });
    });

    // P5-R3-2: a branch no item named went to the remote before any approval («no item with a
    // push gate matches; push allowed»). With the base protected, it is refused, the person's way
    // past it said under it; the hook stops a real push of it.
    it('refuses a push of a branch no item names, and the hook stops it', async () => {
      const remote = tempGitRepo();
      try {
        const bare = join(remote.dir, 'origin.git');
        execFileSync('git', ['init', '-q', '--bare', bare]);
        installGitHook(
          repo.dir,
          oteaLauncher(fileURLToPath(new URL('./main.ts', import.meta.url)), {
            execPath: process.execPath,
          }),
        );
        git('checkout', '-q', '-b', 'refresh-2026');
        commit('a new look');

        expect(await push('--branch', '--repo')).toEqual({
          code: 19,
          out: `push refused: no item names the branch refresh-2026, and Tareas de repo protects main: a push in this project takes only the branch of an item, while its step allows it, or main, as the board lets it. Push the branch of the item you work on, as otea next shows it under Branch; to push refresh-2026 for an item, set it on that item first, in a step that pushes it: otea update <id> --field "Rama=refresh-2026". Once the person approved the item, its Rama is frozen on its land step: take it back for review to change it.\nPara la persona: si la rama es tuya, pásala por el tablero (pídele a tu agente un ítem con esa rama y apruébalo en Otea) o súbela tú esta vez con git push --no-verify, que se salta la revisión de Otea. Un agente nunca usa --no-verify.\n`,
          err: '',
        });
        const refused = (() => {
          try {
            git('push', '-q', bare, 'refresh-2026');
            return 'pushed';
          } catch (error) {
            return String((error as { stdout?: string }).stdout);
          }
        })();
        expect(refused).toContain('push refused: no item names the branch refresh-2026');
        expect(git('--git-dir', bare, 'branch', '--list')).toBe('');
        // The person pushes their own branch past the hook, as the refusal says.
        git('push', '-q', '--no-verify', bare, 'refresh-2026');
        expect(git('--git-dir', bare, 'branch', '--list')).toContain('refresh-2026');
      } finally {
        remote.remove();
      }
    });

    // P3C-R3-3: a commit the repo does not have leaves the check blind; it says so, and refuses.
    it('refuses, saying it could not check, a push or merge of a commit this repo does not have', async () => {
      const root = git('rev-parse', 'HEAD');
      const missing = 'f'.repeat(40);
      for (const gate of ['push', 'merge']) {
        const checked = await otea(
          'check',
          '--gate',
          gate,
          '--branch',
          'other',
          '--repo',
          '--commits',
          `${root}..${missing}`,
        );
        expect(checked).toEqual({
          code: 19,
          out: `${gate} refused: could not check: ${missing} is not in this repository; fetch first.\n`,
          err: '',
        });
      }
    });
  });
});
