import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect } from 'vitest';
import { getItem, moveItem } from '../app/items.ts';
import { runMergeChecks } from '../app/merge-carry.ts';
import { setMergeCheck } from '../app/merge-check.ts';
import { approveItem, liveBoardOf } from '../app/next.ts';
import { leaveNote } from '../app/notes.ts';
import { openProject } from '../app/project.ts';
import { isClosed, isLandStep, positionOf, stateOf } from '../core/board/engine.ts';
import { MERGE_CHECK_STARTED, pendingRound } from '../core/board/merge-check.ts';
import { appendEvent, selectEvents, updateItemState } from '../store/queries.ts';
import { type Cli, cliAt, declareProfiles, type TempRepo, tempGitRepo } from './testing.ts';

// The scene of an approval that meets a merge of main (docs/specs/2026-12-06-approval-carries-over-
// merge.md), with real git and a bare remote: two items of the Cambios board change the same file
// (`shared.txt`) in different places, the person approves both, the first lands, and the second comes
// back to merge main in. What happens to its approval then is what the tests of the carry and of the
// warning read.

const person = { kind: 'human' as const, name: 'fede' };

export type Flow = {
  repo: TempRepo;
  origin: string;
  otea: Cli;
  git: (...args: string[]) => string;
  write: (file: string, text: string) => void;
  commit: (file: string, text: string) => void;
  lines: (n: number, edits: Record<number, string>) => string;
  // Makes an item whose branch `cambio/<title>` changes one line of `file` (a file nobody else
  // changes keeps it clear of the merge-first rule that sends overlapping items back).
  change: (title: string, line: number, file?: string) => Promise<string>;
  approve: (id: string) => void;
  ok: (...argv: string[]) => Promise<{ out: string; err: string; code: number }>;
  setCheck: (command: string) => Promise<void>;
  landFirst: (first: string) => Promise<void>;
  // The second item's agent brings main into its branch and hands it off for the one review.
  mergeBack: (
    second: string,
    between?: () => void | Promise<void>,
    resolved?: string,
    // Runs once the agent took the item back from its land step and holds it again, before it hands the merge off.
    afterReturn?: () => void | Promise<void>,
  ) => Promise<string>;
  // The person takes an approved item back from its land step to the step they approved, or leaves a
  // note on it: either is a human act on the item after their approval.
  sendBackFromLand: (id: string) => void;
  leaveNote: (id: string, text: string) => void;
  // What the desk's server does in the background once a round is handed off: runs the checks that
  // wait (app/merge-carry.ts `runMergeChecks`), as the server boot `boot`.
  settle: (boot?: string) => Promise<void>;
  // A server began checking the round and stopped before it had a verdict: only its claim is left.
  interrupt: (id: string, boot: string) => void;
  // The item as the desk reads it, at the given moment (ms) when one is given.
  item: (id: string, atMs?: number) => ReturnType<typeof getItem>;
  onLandStep: (id: string) => boolean;
  inReview: (id: string) => boolean;
  remove: () => void;
};

export async function startFlow(): Promise<Flow> {
  const repo = tempGitRepo();
  const otea = cliAt(repo.dir, { OTEA_AGENT: 'quill' });
  const origin = mkdtempSync(join(tmpdir(), 'otea-origin-'));
  execFileSync('git', ['init', '--bare', '-q', '-b', 'main', origin], { stdio: 'ignore' });
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
      cwd: repo.dir,
      stdio: 'pipe',
      encoding: 'utf8',
    }).trim();
  const write = (file: string, text: string) => writeFileSync(join(repo.dir, file), text);
  const commit = (file: string, text: string) => {
    write(file, text);
    git('add', file);
    git('commit', '-q', '-m', file);
  };
  const lines = (n: number, edits: Record<number, string>) =>
    `${Array.from({ length: n }, (_, i) => edits[i + 1] ?? `line ${i + 1}`).join('\n')}\n`;
  const ok = async (...argv: string[]) => {
    const done = await otea(...argv);
    expect(done.code, `${argv.join(' ')}: ${done.err}`).toBe(0);
    return done;
  };
  const withProject = <T>(use: (project: ReturnType<typeof openProject>) => T): T => {
    const project = openProject(repo.dir);
    try {
      return use(project);
    } finally {
      project.db.close();
    }
  };
  const inDoing = (id: string) =>
    withProject((project) => {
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
    });

  await cliAt(repo.dir)('init', '--local', '--template', 'none');
  await cliAt(repo.dir)('board', 'add', 'Cambios', '--template', 'changes');
  declareProfiles(repo.dir, 'quill');
  git('config', 'core.autocrlf', 'false');
  commit('shared.txt', lines(10, {}));
  commit('other.txt', lines(10, {}));
  git('branch', '-M', 'main');
  git('remote', 'add', 'origin', origin);
  git('push', '-q', '-u', 'origin', 'main');

  const change = async (title: string, line: number, file = 'shared.txt') => {
    const made = JSON.parse(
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
    inDoing(made);
    await ok('claim', made);
    git('switch', '-q', '-c', `cambio/${title}`, 'main');
    commit(file, lines(10, { [line]: `${title} changed line ${line}` }));
    git('push', '-q', 'origin', `cambio/${title}`);
    write(`${title}.diff`, `diff --git a/${file} b/${file}\n+${title}\n`);
    await ok('attach', made, `${title}.diff`);
    await ok('handoff', made, '--note', title);
    git('switch', '-q', 'main');
    return made;
  };

  return {
    repo,
    origin,
    otea,
    git,
    write,
    commit,
    lines,
    change,
    ok,
    approve: (id) =>
      withProject((project) => {
        approveItem(project, { id, actor: person, channel: 'ui' });
      }),
    // What the desk does when the person saves the check (server: POST /project/check).
    setCheck: async (command) =>
      withProject((project) => {
        setMergeCheck(project.db, { command, timeoutMs: 120_000 }, person);
      }),
    // The first item (branch cambio/uno) lands on main, as its agent does it.
    landFirst: async (first) => {
      await ok('claim', first);
      git('merge', '-q', '--ff-only', 'cambio/uno');
      git('push', '-q', 'origin', 'main');
      await ok('update', first, '--field', `Commit en main=${git('rev-parse', '--short', 'HEAD')}`);
      await ok('handoff', first, '--note', 'landed');
    },
    mergeBack: async (second, between, resolved, afterReturn) => {
      await ok('claim', second);
      git('switch', '-q', 'cambio/dos');
      try {
        git('merge', '-q', '--no-edit', 'origin/main');
      } catch (error) {
        // A clash the agent resolves by hand, with the text it settled on.
        if (resolved === undefined) throw error;
        write('shared.txt', resolved);
        git('add', 'shared.txt');
        git('commit', '-q', '--no-edit');
      }
      await between?.();
      git('push', '-q', 'origin', 'cambio/dos');
      await ok('handoff', second, '--way', 'Hacerlo', '--reason', 'main merged in');
      await ok('claim', second);
      await afterReturn?.();
      write('dos-r2.diff', 'diff --git a/shared.txt b/shared.txt\n+merged\n');
      await ok('attach', second, 'dos-r2.diff');
      return (await ok('handoff', second, '--note', 'main merged in')).out;
    },
    sendBackFromLand: (id) =>
      withProject((project) => {
        const doit = liveBoardOf(project, 'Cambios')?.def.steps.find(
          ({ name }) => name === 'Hacerlo',
        );
        if (!doit) throw new Error('no Hacerlo');
        moveItem(project, {
          id,
          to: stateOf({ step: doit.id, phase: 'doing' }),
          actor: person,
          channel: 'ui',
          reason: 'I changed my mind about this',
        });
      }),
    leaveNote: (id, text) =>
      withProject((project) => {
        leaveNote(project, { id, text, actor: person, channel: 'ui' });
      }),
    settle: async (boot = 'test') => {
      const project = openProject(repo.dir);
      try {
        await runMergeChecks(project, { boot });
      } finally {
        project.db.close();
      }
    },
    interrupt: (id, boot) =>
      withProject((project) => {
        const round = pendingRound(selectEvents(project.db, id), getItem(project, id).state);
        if (!round) throw new Error(`${id} has no round being checked`);
        appendEvent(project.db, {
          itemId: id,
          type: MERGE_CHECK_STARTED,
          actor: { kind: 'otea', name: 'otea' },
          at: new Date().toISOString(),
          data: { job: 'round', tip: round.tip, handoff: round.handoff.id, boot, limitMs: 120_000 },
        });
      }),
    item: (id, atMs) =>
      withProject((project) =>
        getItem(project, id, atMs === undefined ? undefined : () => new Date(atMs).toISOString()),
      ),
    onLandStep: (id) =>
      withProject((project) => {
        const item = getItem(project, id);
        const at = positionOf(item.state);
        const board = liveBoardOf(project, item.collection);
        return (
          board !== undefined &&
          !isClosed(at) &&
          at.phase === 'doing' &&
          isLandStep(board.def, at.step)
        );
      }),
    inReview: (id) =>
      withProject((project) => {
        const at = positionOf(getItem(project, id).state);
        return !isClosed(at) && at.phase !== 'doing';
      }),
    remove: () => {
      repo.remove();
      rmSync(origin, { recursive: true, force: true, maxRetries: 10 });
    },
  };
}
