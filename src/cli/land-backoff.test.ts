import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { getItem } from '../app/items.ts';
import { GIVE_UP_TRIES, landingsDue, MAX_RETRY_MS, RETRY_MS, retryAfter } from '../app/landing.ts';
import { pendingOf } from '../app/pending.ts';
import { reasonText } from '../core/landing-reason.ts';
import { waitsForPerson } from '../core/waiting.ts';
import { landWorld } from './land-testing.ts';

// A remote that does not answer is asked again after longer each time, up to a limit, and then it waits
// for the person, with the reason: Otea never runs the person's pre-push hook every two minutes for
// ever. The clock is the test's own, so no test waits for what it is about.
describe('how long Otea leaves a remote before it asks again', () => {
  it('doubles after each wait in a row, up to the limit', () => {
    expect([1, 2, 3, 4, 5, 6, 7].map((tries) => retryAfter(tries) / 60_000)).toEqual([
      2, 4, 8, 16, 32, 60, 60,
    ]);
    expect(retryAfter(1, RETRY_MS)).toBe(RETRY_MS);
    expect(retryAfter(50)).toBe(MAX_RETRY_MS);
    // A limit lower than the first wait never makes it shorter than that.
    expect(retryAfter(3, 1000, 10)).toBe(1000);
    // Giving up comes before the wait is hours long for ever.
    expect(GIVE_UP_TRIES).toBeGreaterThanOrEqual(5);
  });
});

describe('a remote that never lets main in', () => {
  const w = landWorld();

  it('is asked again after longer each time, then waits for the person, and the hook of theirs ran only as many times as it was asked', async () => {
    const id = await w.handedIn(1, 'Make it two', { 'shared.txt': 'two\n' });
    const log = join(w.scratch(), 'pre-push.log').replace(/\\/g, '/');
    // The person's own hook, which counts the pushes that reach it.
    writeFileSync(
      join(w.repo.dir, '.git', 'hooks', 'pre-push'),
      `#!/bin/sh\necho push >> "${log}"\nexit 0\n`,
      { mode: 0o755 },
    );
    // The remote refuses main as a protected branch.
    const refuse =
      '#!/bin/sh\nwhile read old new ref; do\n  if [ "$ref" = "refs/heads/main" ]; then\n    echo "remote: error: GH006: Protected branch update failed for refs/heads/main." >&2\n    exit 1\n  fi\ndone\nexit 0\n';
    writeFileSync(join(w.remote, 'hooks', 'pre-receive'), refuse, { mode: 0o755 });
    // (the log is the hook's own: a missing one is no push)
    const pushes = (): number => {
      try {
        return readFileSync(log, 'utf8').split('\n').filter(Boolean).length;
      } catch {
        return 0;
      }
    };
    w.approveHeld(id);

    let t = Date.parse('2026-12-20T10:00:00.000Z');
    const now = () => new Date(t).toISOString();
    const due = () => w.project((p) => landingsDue(p, { now }));
    const later = (ms: number): void => {
      t += ms;
    };
    const attempt = () => w.landHere(id, { now, giveUpTries: 4 });

    // 1: the first wait, due again after 2 minutes and not before.
    expect(await attempt()).toMatchObject({ kind: 'stopped', state: 'waiting-remote' });
    expect(w.view(id)).toMatchObject({ by: 'otea', state: 'waiting-remote' });
    later(2 * 60_000 - 1000);
    expect(due()).toEqual([]);
    later(2000);
    expect(due()).toEqual([id]);

    // 2: asked again, and now it waits 4 minutes.
    expect(await attempt()).toMatchObject({ kind: 'stopped', state: 'waiting-remote' });
    later(4 * 60_000 - 1000);
    expect(due()).toEqual([]);
    later(2000);
    expect(due()).toEqual([id]);

    // 3: asked again, and now 8.
    expect(await attempt()).toMatchObject({ kind: 'stopped', state: 'waiting-remote' });
    later(8 * 60_000 - 1000);
    expect(due()).toEqual([]);
    later(2000);
    expect(due()).toEqual([id]);

    // 4: the last. It stops asking and waits for the person, with the reason.
    const last = await attempt();
    expect(last).toMatchObject({ kind: 'stopped', state: 'waiting-person' });
    if (last.kind !== 'stopped') throw new Error('stopped');
    expect(last.reason.key).toBe('remote_gave_up');
    expect(last.reason.facts).toMatchObject({ tries: 4, remote: 'origin', id });
    expect(reasonText(last.reason)).toContain(`otea land ${id}`);
    expect(reasonText(last.reason)).toContain('GH006');

    // Nothing asks the remote again by itself, however long it is left.
    later(10 * 24 * 3_600_000);
    expect(due()).toEqual([]);
    // The person's hook ran at each of the four pushes of main and at no more.
    expect(pushes()).toBe(4);

    // It is their wait now, by the one rule, with the words to do it.
    expect(w.view(id)).toMatchObject({ by: 'person', state: 'waiting-person' });
    w.project((p) => {
      expect(waitsForPerson(getItem(p, id), Date.now())).toBe(true);
      const pending = pendingOf(p);
      expect(pending.entries.map(({ ref }) => ref)).toContain(id);
      expect(pending.entries.find(({ ref }) => ref === id)?.text).toContain(`otea land ${id}`);
    });

    // The remote lets main in; the person asks Otea to try again, and it lands (the count starts again).
    rmSync(join(w.remote, 'hooks', 'pre-receive'));
    const landed = await w.land(id);
    expect(landed.code, `${landed.out}${landed.err}`).toBe(0);
    expect(w.done(id)).toBe(true);
    expect(w.closings(id)).toHaveLength(1);
  }, 300_000);
});
