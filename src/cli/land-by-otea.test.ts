import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { setChecks } from '../app/checks.ts';
import { getItem, moveItem } from '../app/items.ts';
import { landByOtea, landingOf, landingsDue } from '../app/landing.ts';
import { setPaperwork } from '../app/paperwork.ts';
import { openProject } from '../app/project.ts';
import { reasonText } from '../core/landing-reason.ts';
import { selectEvents } from '../store/queries.ts';
import { landWorld, person, until } from './land-testing.ts';

// Landing by Otea, on real git and a bare remote: what the person approves is what lands, and
// anything else stops it, lands nothing and says why. The whole way, as it runs: an agent claims the
// item and gets its copy, hands it in, the person approves through the desk's route, and the server
// lands it after the reply.
describe('what the person approves, landed by Otea', () => {
  const w = landWorld();

  it('lands it: the remote holds exactly what was approved, the item is Done as Otea’s act, and the person’s folder follows', async () => {
    const id = await w.handedIn(1, 'Make it two', { 'shared.txt': 'two\n' });
    const tip = w.git('-C', w.treeOf(id), 'rev-parse', 'HEAD');
    await w.approve(id);
    expect(w.done(id)).toBe(true);
    expect(w.remoteMain()).toBe(tip);
    expect(w.git('rev-parse', 'main')).toBe(tip);
    expect(readFileSync(join(w.repo.dir, 'shared.txt'), 'utf8').replace(/\r\n/g, '\n')).toBe(
      'two\n',
    );
    w.project((p) => {
      const closing = selectEvents(p.db, id)
        .filter(({ type }) => type === 'transitioned')
        .at(-1);
      expect(closing?.actor).toEqual({ kind: 'otea', name: 'otea' });
      expect(
        selectEvents(p.db, id).some(
          ({ actor, type }) => type === 'transitioned' && actor.kind === 'human',
        ),
      ).toBe(true);
    });
    // The copy is gone, as for any closed item (taken away by the process that closed it).
    expect(await until(() => !existsSync(w.treeOf(id)), 30_000), 'the copy is still there').toBe(
      true,
    );
  }, 180_000);

  it('an agent waiting for the item hears it was landed by Otea, and is not told another holds it while Otea does', async () => {
    const id = await w.handedIn(1, 'Make it two', { 'shared.txt': 'two\n' });
    // The agent waits in its own process, as its handoff would with --wait.
    const waiting = w.asAgent(id)('wait', id, '--timeout', '90s');
    const listening = () =>
      w.project(
        (p) =>
          p.db
            .prepare("SELECT 1 AS x FROM agents WHERE name = 'quill' AND waiting_turn = 'item'")
            .get() !== undefined,
      );
    expect(await until(listening, 30_000), 'the wait never started').toBe(true);
    await w.approve(id);
    const heard = await waiting;
    expect(heard.code, `${heard.out}${heard.err}`).toBe(0);
    expect(heard.out).toContain(`${id} was approved by the person and landed by Otea: main is at`);
    expect(heard.out).not.toContain('held by otea');
    expect(w.done(id)).toBe(true);
  }, 240_000);

  it('merges a main that moved with no conflict, and lands that merge', async () => {
    const id = await w.handedIn(1, 'Make it two', { 'shared.txt': 'two\n' });
    const moved = w.moveRemote({ 'other.txt': 'changed elsewhere\n' });
    await w.approve(id);
    expect(
      w.done(id),
      w.project((p) => JSON.stringify(landingOf(p, id))),
    ).toBe(true);
    const landed = w.remoteMain();
    expect(landed).not.toBe(moved);
    expect(w.onRemote('show', `${landed}:shared.txt`)).toBe('two');
    expect(w.onRemote('show', `${landed}:other.txt`)).toBe('changed elsewhere');
    expect(w.onRemote('merge-base', '--is-ancestor', moved, landed)).toBe('');
  }, 180_000);

  it('main moved and conflicts: nothing lands, the item goes back to its agent with the files, and the copy is clean', async () => {
    const id = await w.handedIn(1, 'Make it two', { 'shared.txt': 'two\n' });
    const moved = w.moveRemote({ 'shared.txt': 'three\n' });
    await w.approve(id);
    expect(w.done(id)).toBe(false);
    expect(w.remoteMain()).toBe(moved);
    w.project((p) => {
      expect(w.bounced(p, id)).toBe(true);
      const last = selectEvents(p.db, id)
        .filter(({ type }) => type === 'transitioned')
        .at(-1);
      expect(String(last?.data.reason)).toContain('conflicts with what you handed in (shared.txt)');
      // The same reason as a key with its facts, for the desk to say in the person's language.
      expect(last?.data.reasonOf).toMatchObject({
        key: 'bounce_conflict',
        facts: { base: 'main', files: 'shared.txt' },
      });
      expect(landingOf(p, id)).toBeUndefined();
    });
    expect(w.git('-C', w.treeOf(id), 'status', '--porcelain')).toBe('');
    expect(existsSync(join(w.treeOf(id), '.git'))).toBe(true);
  }, 180_000);

  it('main moved with no conflict and the checks fail once merged: nothing lands, the agent gets the failing lines', async () => {
    w.repo.write(
      'check.mjs',
      "import { readFileSync } from 'node:fs'; if (readFileSync('other.txt', 'utf8').replace(/\\r\\n/g, '\\n') !== 'other\\n') { console.error('FAIL other.txt changed'); process.exit(1); }\n",
    );
    w.git('add', '-A');
    w.git('commit', '-q', '-m', 'check');
    w.git('push', '-q', 'origin', 'main');
    w.project(
      (p) => void setChecks(p, '*', { checks: [{ name: 'tests', run: 'node check.mjs' }] }, person),
    );
    const id = await w.handedIn(1, 'Make it two', { 'shared.txt': 'two\n' });
    const moved = w.moveRemote({ 'other.txt': 'changed elsewhere\n' });
    await w.approve(id);
    expect(w.done(id)).toBe(false);
    expect(w.remoteMain()).toBe(moved);
    w.project((p) => {
      const last = selectEvents(p.db, id)
        .filter(({ type }) => type === 'transitioned')
        .at(-1);
      expect(String(last?.data.reason)).toContain('the checks fail');
      expect(String(last?.data.reason)).toContain('FAIL other.txt changed');
    });
  }, 240_000);

  it('a branch changed after the approval lands nothing, and the land step is the agent’s with the reason', async () => {
    const id = await w.handedIn(1, 'Make it two', { 'shared.txt': 'two\n' });
    const before = w.remoteMain();
    // After the person's review, and before they approve: anyone adds a commit to the branch.
    writeFileSync(join(w.treeOf(id), 'sneaky.txt'), 'not reviewed\n');
    w.git('-C', w.treeOf(id), 'add', '-A');
    w.git('-C', w.treeOf(id), 'commit', '-q', '-m', 'sneaky');
    // (pushed, so it is the approval's tip that refuses it, not the rule that nothing unpushed lands)
    const sneaky = w.git('-C', w.treeOf(id), 'rev-parse', 'HEAD');
    w.git('-C', w.treeOf(id), 'push', '-q', 'origin', 'HEAD');
    await w.approve(id);
    expect(w.done(id)).toBe(false);
    expect(w.remoteMain()).toBe(before);
    expect(() => w.onRemote('merge-base', '--is-ancestor', sneaky, 'main')).toThrow();
    const view = w.view(id);
    expect(view?.by).toBe('agent');
    expect(view?.state).toBe('failed');
    // (what goes up with the branch is the approved commit and nothing else: the extra one is refused
    // before anything is pushed; nothing sends it back to review, so the agent is told to hand it in again)
    expect(view?.reason?.key).toBe('branch_moved');
    expect(reasonText(view?.reason ?? { key: 'plain' })).toContain(
      'hand it in again (otea handoff)',
    );
  }, 180_000);

  // (a landing killed at each step, two at once, a hold that is not taken, and the one that died are
  // read in land-kill.test.ts and land-lock.test.ts, with real processes)

  it('a push the remote refuses (a protected branch) is not landed, and waits for the remote with its words', async () => {
    // Only main is protected: the agent's branch still goes up with its handoff.
    writeFileSync(
      join(w.remote, 'hooks', 'pre-receive'),
      '#!/bin/sh\nwhile read old new ref; do\n  if [ "$ref" = "refs/heads/main" ]; then\n    echo "remote: error: GH006: Protected branch update failed for refs/heads/main." >&2\n    exit 1\n  fi\ndone\nexit 0\n',
      { mode: 0o755 },
    );
    const id = await w.handedIn(1, 'Make it two', { 'shared.txt': 'two\n' });
    const before = w.remoteMain();
    await w.approve(id);
    expect(w.remoteMain()).toBe(before);
    const view = w.view(id);
    // The remote's wait is Otea's to look at again, never an agent's task.
    expect(view).toMatchObject({ by: 'otea', state: 'waiting-remote' });
    expect(view?.reason?.key).toBe('remote_protected');
    expect(reasonText(view?.reason ?? { key: 'plain' })).toContain('Protected branch');
  }, 180_000);

  it('a pre-push hook that refuses is respected: nothing is pushed, whatever Otea checked', async () => {
    const id = await w.handedIn(1, 'Make it two', { 'shared.txt': 'two\n' });
    writeFileSync(
      join(w.repo.dir, '.git', 'hooks', 'pre-push'),
      '#!/bin/sh\necho "lint: not today" >&2\nexit 1\n',
      { mode: 0o755 },
    );
    const before = w.remoteMain();
    await w.approve(id);
    expect(w.remoteMain()).toBe(before);
    const view = w.view(id);
    expect(view?.by).toBe('agent');
    expect(reasonText(view?.reason ?? { key: 'plain' })).toContain('lint: not today');
  }, 180_000);

  it('with the agent doing the paperwork, nothing is landed by Otea and the land step is the agent’s as it was', async () => {
    const id = await w.handedIn(1, 'Make it two', { 'shared.txt': 'two\n' });
    w.project((p) => void setPaperwork(p, 'agent', person));
    const before = w.remoteMain();
    await w.approve(id, { wait: false });
    // Nothing is due, nobody holds it, and landing it by Otea is refused: the agent lands it.
    w.project((p) => {
      expect(landingsDue(p)).toEqual([]);
      expect(landingOf(p, id)).toBeUndefined();
      expect(getItem(p, id).lease).toBeNull();
    });
    const p = openProject(w.repo.dir);
    try {
      expect(await landByOtea(p, id, { env: w.env() })).toMatchObject({ kind: 'not_mine' });
    } finally {
      p.db.close();
    }
    expect(w.done(id)).toBe(false);
    expect(w.remoteMain()).toBe(before);
  }, 180_000);
});

describe('a repository with no remote', () => {
  const w = landWorld({ noRemote: true });

  it('brings the person’s main up to it when the folder is clean, and asks them, in plain words, when it has changes of its own', async () => {
    const id = await w.handedIn(1, 'Two', { 'shared.txt': 'two\n' });
    const tip = w.git('-C', w.treeOf(id), 'rev-parse', 'HEAD');
    const p = openProject(w.repo.dir);
    try {
      const land = w.landStep(p);
      moveItem(p, { id, to: land.id, actor: person, channel: 'ui' });
      // The person's folder has a change of its own to a tracked file: it is theirs to settle.
      writeFileSync(join(w.repo.dir, 'shared.txt'), 'mine, not committed\n');
      const waits = await landByOtea(p, id, { env: w.env() });
      expect(waits).toMatchObject({ kind: 'stopped', state: 'waiting-person' });
      if (waits.kind === 'stopped')
        expect(reasonText(waits.reason)).toBe(
          'Your folder has changes to tracked files (shared.txt), so main was not moved. Put them aside or commit them. Then try again',
        );
      expect(w.git('rev-parse', 'main')).not.toBe(tip);
      expect(readFileSync(join(w.repo.dir, 'shared.txt'), 'utf8')).toBe('mine, not committed\n');
      // «I did it: try again»
      w.git('checkout', '--', 'shared.txt');
      const again = await landByOtea(p, id, { env: w.env() });
      expect(again.kind).toBe('landed');
    } finally {
      p.db.close();
    }
    expect(w.git('rev-parse', 'main')).toBe(tip);
    expect(readFileSync(join(w.repo.dir, 'shared.txt'), 'utf8').replace(/\r\n/g, '\n')).toBe(
      'two\n',
    );
  }, 240_000);
});

describe('what the checks run on when a branch is not what was approved', () => {
  const w = landWorld();

  it('runs none of them on a commit nobody approved: the branch is judged first', async () => {
    const marker = join(w.scratch(), 'ran.txt');
    w.repo.write(
      'check.mjs',
      `import { appendFileSync } from 'node:fs'; appendFileSync(${JSON.stringify(marker)}, 'ran\\n');\n`,
    );
    w.git('add', '-A');
    w.git('commit', '-q', '-m', 'check');
    w.git('push', '-q', 'origin', 'main');
    w.project(
      (p) => void setChecks(p, '*', { checks: [{ name: 'tests', run: 'node check.mjs' }] }, person),
    );
    const id = await w.handedIn(1, 'Make it two', { 'shared.txt': 'two\n' });
    const atHandoff = existsSync(marker) ? readFileSync(marker, 'utf8').split('\n').length : 0;
    writeFileSync(join(w.treeOf(id), 'sneaky.txt'), 'not reviewed\n');
    w.git('-C', w.treeOf(id), 'add', '-A');
    w.git('-C', w.treeOf(id), 'commit', '-q', '-m', 'sneaky');
    w.git('-C', w.treeOf(id), 'push', '-q', 'origin', 'HEAD');
    await w.approve(id);
    expect(w.view(id)?.reason?.key).toBe('branch_moved');
    // Not one more run of the person's checks, on a commit that was never going to land.
    const now = existsSync(marker) ? readFileSync(marker, 'utf8').split('\n').length : 0;
    expect(now).toBe(atHandoff);
  }, 240_000);
});
