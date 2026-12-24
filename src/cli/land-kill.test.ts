import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { landedByOtea } from '../app/landing.ts';
import { openProject } from '../app/project.ts';
import { createServer } from '../server/server.ts';
import { LOCAL_HOST, SESSION_COOKIE, TOKEN } from '../server/testing.ts';
import { landWorld, until } from './land-testing.ts';

// A landing killed for real, at each step the review of the landing listed, in a child process; then a
// second look (`otea land`, what a clock look of the server runs) ends it, and what is on disk and what
// every surface says is checked. The rule: nothing lands that the person did not approve, nothing is
// said landed that is not, nothing of theirs is lost, and what lands is what was checked.
const POINTS = [
  {
    n: 1,
    name: 'after it marked itself running, before it took the hold',
    how: 'seam',
    step: 'running',
  },
  { n: 2, name: 'after the fetch', how: 'seam', step: 'fetched' },
  { n: 3, name: 'in the middle of the merge (MERGE_HEAD left)', how: 'merge' },
  { n: 4, name: 'after the merge commit, before the checks', how: 'seam', step: 'merged' },
  { n: 5, name: 'during a check', how: 'check' },
  { n: 6, name: 'after the checks, before the branch push', how: 'seam', step: 'checked' },
  { n: 7, name: 'after the branch push, before the gate', how: 'seam', step: 'branch-pushed' },
  { n: 8, name: 'the remote took the push, the client never read the answer', how: 'ack' },
  { n: 9, name: 'after the push, before it read the remote', how: 'seam', step: 'pushed' },
  { n: 10, name: 'after the Commit field, before the handoff', how: 'seam', step: 'committed' },
  {
    n: 11,
    name: 'after the handoff, before it marked itself done',
    how: 'seam',
    step: 'handed-off',
  },
  {
    n: 12,
    name: 'after it marked itself done, before the person’s folder',
    how: 'seam',
    step: 'marked',
  },
] as const;

const unix = (path: string) => path.replace(/\\/g, '/');

describe('a landing killed at every step', () => {
  const w = landWorld();

  it.each(POINTS)(
    '$n: $name',
    async (point) => {
      const checks = w.withChecks();
      const id = await w.handedIn(1, 'Make it two', { 'shared.txt': 'two\n' });
      // (made once for the twelve: what a case does is what happens after the approval)
      const moved = await w.once('main moves', () =>
        w.moveRemote({ 'other.txt': 'changed elsewhere\n' }),
      );
      const before = w.git('rev-parse', 'main');
      await w.once(`approved ${id}`, () => w.approveHeld(id));
      writeFileSync(join(w.repo.dir, 'mine.txt'), 'not git’s\n');
      const folder = () => w.git('status', '--porcelain');
      const untouched = folder();

      // The kill.
      if (point.how === 'seam') {
        const killed = await w.land(id, { OTEA_LAND_CRASH: point.step });
        expect(killed.code, `${killed.out}${killed.err}`).toBe(97);
      } else {
        const flag = unix(join(w.scratch(), 'hang'));
        if (point.how === 'merge')
          writeFileSync(
            join(w.repo.dir, '.git', 'hooks', 'pre-merge-commit'),
            `#!/bin/sh\nif [ -f "${flag}" ]; then echo x > "${flag}.in"; sleep 120; fi\nexit 0\n`,
            { mode: 0o755 },
          );
        if (point.how === 'ack')
          writeFileSync(
            join(w.remote, 'hooks', 'post-receive'),
            `#!/bin/sh\nwhile read old new ref; do\n  if [ "$ref" = "refs/heads/main" ] && [ -f "${flag}" ]; then echo x > "${flag}.in"; sleep 120; fi\ndone\nexit 0\n`,
            { mode: 0o755 },
          );
        const hang = point.how === 'check' ? unix(checks.hang) : flag;
        writeFileSync(hang, 'hang');
        const child = w.landChild(id);
        expect(
          await until(() => existsSync(`${hang}.in`), 90_000),
          'the step was never reached',
        ).toBe(true);
        child.kill();
        await child.done;
        rmSync(hang, { force: true });
      }

      // What every surface says between the kill and the second look: «landed» only if the remote has it.
      const remoteHolds = () => {
        try {
          return w.onRemote('show', 'main:shared.txt') === 'two';
        } catch {
          return false;
        }
      };
      const shown = await w.otea('show', id);
      const landedWords = /landed by Otea|was landed|Landed/;
      if (!remoteHolds()) {
        expect(w.done(id), 'Done before the remote held it').toBe(false);
        expect(w.project((p) => landedByOtea(p, id))).toBeUndefined();
        expect(shown.out).not.toMatch(landedWords);
      }

      // The second look: what `otea land` and a look of the server's clock run, here in this process (the
      // only kill the test needs is the first one).
      let again = await w.landHere(id);
      // What the kill left running of git may still hold the base for a moment: then the landing waits
      // for the remote, and the next look of the clock goes on. Any other stop is a failure at once.
      const stop = Date.now() + 60_000;
      while (w.view(id)?.state === 'waiting-remote' && Date.now() < stop) {
        await new Promise((resolve) => setTimeout(resolve, 1000));
        again = await w.landHere(id);
      }
      if (!w.done(id)) throw new Error(`not done: ${JSON.stringify(again)}`);

      // Done once, by Otea.
      expect(w.closings(id)).toEqual([{ kind: 'otea', name: 'otea' }]);
      // The remote's main holds the approved content exactly once, and at most the one merge.
      const now = w.remoteMain();
      expect(w.onRemote('show', 'main:shared.txt')).toBe('two');
      expect(w.onRemote('show', 'main:other.txt')).toBe('changed elsewhere');
      expect(w.onRemote('rev-list', '--no-merges', '--count', `${moved}..main`)).toBe('1');
      expect(w.onRemote('rev-list', '--merges', '--count', `${moved}..main`)).toBe('1');
      // The checks ran on the very commit that is on the remote.
      expect(checks.ran()).toContain(now);
      // The person's folder is as it was, and follows main.
      expect(existsSync(join(w.repo.dir, '.git', 'MERGE_HEAD'))).toBe(false);
      expect(readFileSync(join(w.repo.dir, 'mine.txt'), 'utf8')).toBe('not git’s\n');
      expect(folder()).toBe(untouched);
      expect(w.git('rev-parse', 'main')).toBe(now);
      expect(before).not.toBe(now);
      // No surface still says it waits.
      expect(w.view(id)).toBeUndefined();
      expect(w.project((p) => landedByOtea(p, id))).toMatchObject({ base: 'main' });
    },
    300_000,
  );
});

describe('a merge Otea made and never checked', () => {
  const w = landWorld();

  it('is checked before it lands, even when someone pushed its branch meanwhile', async () => {
    const checks = w.withChecks();
    const id = await w.handedIn(1, 'Make it two', { 'shared.txt': 'two\n' });
    w.moveRemote({ 'other.txt': 'changed elsewhere\n' });
    w.approveHeld(id);
    // Killed with the merge made and the checks not yet run.
    const killed = await w.land(id, { OTEA_LAND_CRASH: 'merged' });
    expect(killed.code).toBe(97);
    const merged = w.git('-C', w.treeOf(id), 'rev-parse', 'HEAD');
    expect(checks.ran()).not.toContain(merged);
    // The branch goes up as the merge left it (an agent's push, a person's): the gate has nothing to
    // say against it, so only the checks stand between it and main.
    w.git('-C', w.treeOf(id), 'push', '-q', 'origin', 'HEAD');
    const again = await w.landHere(id);
    expect(w.done(id), JSON.stringify(again)).toBe(true);
    expect(w.remoteMain()).toBe(merged);
    expect(checks.ran()).toContain(merged);
  }, 240_000);
});

describe('the server that was gone between the approval and the landing', () => {
  const w = landWorld();

  it('a server that starts later finds the approved item held by Otea and lands it, once', async () => {
    const id = await w.handedIn(1, 'Make it two', { 'shared.txt': 'two\n' });
    const before = w.remoteMain();
    w.approveHeld(id);
    // The approval is written and the server is gone: nothing lands, the item says Otea does.
    expect(w.view(id)).toMatchObject({ by: 'otea', state: 'pending' });
    expect(w.remoteMain()).toBe(before);
    // The server starts again, with no desk open: it lands what is approved on its own clock.
    const p = openProject(w.repo.dir);
    const server = createServer(p, { token: TOKEN, env: w.env() });
    let landed = false;
    try {
      const open = await server.app.request(
        `/p/${p.identity.id}/api/items`,
        { headers: { host: LOCAL_HOST, cookie: SESSION_COOKIE } },
        { incoming: { socket: { remoteAddress: '127.0.0.1' } } },
      );
      expect(open.status).toBe(200);
      landed = await until(() => w.done(id), 90_000);
    } finally {
      server.close();
      p.db.close();
    }
    expect(landed, `the new server never landed it: ${JSON.stringify(w.view(id))}`).toBe(true);
    expect(w.remoteMain()).not.toBe(before);
    expect(w.onRemote('show', 'main:shared.txt')).toBe('two');
    expect(w.closings(id)).toEqual([{ kind: 'otea', name: 'otea' }]);
  }, 240_000);
});
