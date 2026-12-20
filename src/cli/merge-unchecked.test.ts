import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { approveItem, liveBoardOf } from '../app/next.ts';
import { openProject } from '../app/project.ts';
import { stateOf } from '../core/board/engine.ts';
import { updateItemState } from '../store/queries.ts';
import {
  agentsDoPaperwork,
  type Cli,
  cliAt,
  declareProfiles,
  type TempRepo,
  tempGitRepo,
} from './testing.ts';

const SLOW = { timeout: 120_000 };

// Truth audit (fc-landing, l11): CAM-4 came back after CAM-2 landed with main merged in AND a commit of
// its own. Otea could not confirm the round holds only the merge (no `mergeRound.files`), yet
// `otea pending` said «they approved the rest already»: a claim nothing backed. A round Otea did not
// check says only what is known: it came back after another change landed.
describe('a round that came back to merge main and holds a commit of its own', () => {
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
  const commit = (file: string, text: string) => {
    write(file, text);
    git('add', file);
    git('commit', '-q', '-m', file);
  };
  const person = { kind: 'human' as const, name: 'fede' };
  const lines = (n: number, at: number, text: string) =>
    `${Array.from({ length: n }, (_, i) => (i + 1 === at ? text : `line ${i + 1}`)).join('\n')}\n`;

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
  const ok = async (...argv: string[]) => {
    const done = await otea(...argv);
    expect(done.code, `${argv.join(' ')}: ${done.err}`).toBe(0);
    return done;
  };

  beforeEach(async () => {
    repo = tempGitRepo();
    otea = cliAt(repo.dir, { OTEA_AGENT: 'quill' });
    origin = mkdtempSync(join(tmpdir(), 'otea-origin-'));
    execFileSync('git', ['init', '--bare', '-q', '-b', 'main', origin], { stdio: 'ignore' });
    await cliAt(repo.dir)('init', '--local', '--template', 'none');
    agentsDoPaperwork(repo.dir);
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

  // An item of Cambios on its own branch, handed off for review from that branch.
  const change = async (title: string, line: number) => {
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
    commit('shared.txt', lines(10, line, `${title} changed line ${line}`));
    git('push', '-q', 'origin', `cambio/${title}`);
    write(`${title}.diff`, `diff --git a/shared.txt b/shared.txt\n+${title}\n`);
    await ok('attach', made, `${title}.diff`);
    await ok('handoff', made, '--note', title);
    git('switch', '-q', 'main');
    return made;
  };

  it('does not say they approved the rest: nothing checked it', SLOW, async () => {
    const first = await change('uno', 2);
    const second = await change('dos', 9);
    approve(first);
    approve(second);

    // The first lands on main; the second, overlapping it, comes back to merge main in.
    await ok('claim', first);
    git('merge', '-q', '--ff-only', 'cambio/uno');
    git('push', '-q', 'origin', 'main');
    await ok('update', first, '--field', `Commit en main=${git('rev-parse', '--short', 'HEAD')}`);
    await ok('handoff', first, '--note', 'landed');

    await ok('claim', second);
    git('switch', '-q', 'cambio/dos');
    git('merge', '-q', '--no-edit', 'origin/main');
    commit('extra.txt', 'a change nobody approved\n');
    git('push', '-q', 'origin', 'cambio/dos');
    await ok('handoff', second, '--way', 'Hacerlo', '--reason', 'main merged in');
    await ok('claim', second);
    write('dos-r2.diff', 'diff --git a/shared.txt b/shared.txt\n+merged\n');
    await ok('attach', second, 'dos-r2.diff');
    await ok('handoff', second, '--note', 'main merged in, and one more change');

    const pending = (await ok('pending')).out;
    const line = pending.split('\n').find((each) => each.includes(`${second} `)) ?? '';
    expect(line, pending).toContain('waits for their review');
    expect(line).toContain('landed');
    expect(line).not.toMatch(/approved the rest/);
    expect(line).not.toMatch(/only main merged/);
  });
});
