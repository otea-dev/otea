import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { selectEvents } from '../store/queries.ts';
import { landWorld } from './land-testing.ts';

// What is already in the base when Otea looks is closed as what it is: landed by somebody else's push,
// and only where what is there is what the person approved. Else it is theirs to look at, and nothing
// is closed in Otea's name.
describe('a commit that is already in the base when Otea lands', () => {
  const w = landWorld();

  it('is closed as landed by somebody else’s push when it is exactly what was approved', async () => {
    const id = await w.handedIn(1, 'Make it two', { 'shared.txt': 'two\n' });
    const branch = w.git('-C', w.treeOf(id), 'rev-parse', '--abbrev-ref', 'HEAD');
    const tip = w.git('-C', w.treeOf(id), 'rev-parse', 'HEAD');
    w.approveHeld(id);
    // Somebody pushes the approved commit to main by hand, before Otea does.
    w.git('push', '-q', 'origin', `${tip}:refs/heads/main`);
    expect(w.remoteMain()).toBe(tip);
    expect(branch).not.toBe('');
    const result = await w.landHere(id);
    expect(result.kind, JSON.stringify(result)).toBe('landed');
    expect(w.done(id)).toBe(true);
    const closing = w.project((p) =>
      selectEvents(p.db, id)
        .filter(({ type, data }) => type === 'transitioned' && String(data.to) === 'done')
        .at(-1),
    );
    // It says whose push it was: not Otea's.
    expect(JSON.stringify(closing?.data)).toContain('landed_by_other');
    expect(w.remoteMain()).toBe(tip);
  }, 300_000);

  it('is closed as Otea’s own when its earlier try pushed it and was cut before it closed', async () => {
    const id = await w.handedIn(1, 'Make it two', { 'shared.txt': 'two\n' });
    const tip = w.git('-C', w.treeOf(id), 'rev-parse', 'HEAD');
    w.approveHeld(id);
    // The killed landing left what it leaves: its row says it was pushing this commit, and the remote has it.
    w.project((p) =>
      p.db
        .prepare(
          `INSERT INTO landing (item_id, tip, state, tries, pushing) VALUES (?, ?, 'pending', 0, ?)
           ON CONFLICT (item_id) DO UPDATE SET pushing = excluded.pushing, tip = excluded.tip, state = 'pending'`,
        )
        .run(id, tip, tip),
    );
    w.git('push', '-q', 'origin', `${tip}:refs/heads/main`);
    const result = await w.landHere(id);
    expect(result.kind, JSON.stringify(result)).toBe('landed');
    const closing = w.project((p) =>
      selectEvents(p.db, id)
        .filter(({ type, data }) => type === 'transitioned' && String(data.to) === 'done')
        .at(-1),
    );
    expect(JSON.stringify(closing?.data)).not.toContain('landed_by_other');
  }, 300_000);

  it('goes to the person when what is there is more than what they approved, and closes nothing', async () => {
    const id = await w.handedIn(1, 'Make it two', { 'shared.txt': 'two\n' });
    const tip = w.git('-C', w.treeOf(id), 'rev-parse', 'HEAD');
    w.approveHeld(id);
    // After the approval the branch got another commit nobody reviewed, and that one was pushed to main by hand.
    writeFileSync(join(w.treeOf(id), 'other.txt'), 'not reviewed\n');
    w.git('-C', w.treeOf(id), 'add', '-A');
    w.git('-C', w.treeOf(id), 'commit', '-q', '-m', 'after the approval');
    const beyond = w.git('-C', w.treeOf(id), 'rev-parse', 'HEAD');
    expect(beyond).not.toBe(tip);
    w.git('push', '-q', 'origin', `${beyond}:refs/heads/main`);
    const result = await w.landHere(id);
    expect(result.kind, JSON.stringify(result)).not.toBe('landed');
    expect(w.done(id)).toBe(false);
    const view = w.view(id);
    expect(view?.by).toBe('person');
    expect(view?.reason?.key).toBe('base_holds_other');
  }, 300_000);
});

// What Otea says it was pushing is kept only while it may have gone: a push the remote surely refused
// leaves none, so a later push by somebody else of that very commit is told as theirs.
describe('a push the remote refused', () => {
  const w = landWorld();

  it('is not Otea’s when the same commit reaches main by someone else’s hand later', async () => {
    const id = await w.handedIn(1, 'Make it two', { 'shared.txt': 'two\n' });
    const tip = w.git('-C', w.treeOf(id), 'rev-parse', 'HEAD');
    writeFileSync(
      join(w.remote, 'hooks', 'pre-receive'),
      '#!/bin/sh\necho "protected" >&2\nexit 1\n',
      { mode: 0o755 },
    );
    w.approveHeld(id);
    const first = await w.landHere(id);
    expect(first.kind).toBe('stopped');
    // Surely not taken: nothing says Otea was pushing it any more.
    const pushing = w.project(
      (p) =>
        (
          p.db.prepare('SELECT pushing FROM landing WHERE item_id = ?').get(id) as
            | { pushing: string | null }
            | undefined
        )?.pushing,
    );
    expect(pushing ?? null).toBeNull();
    // The person lifts the rule and pushes the approved commit themselves.
    rmSync(join(w.remote, 'hooks', 'pre-receive'));
    w.git('push', '-q', 'origin', `${tip}:refs/heads/main`);
    const again = await w.landHere(id, { manual: true });
    expect(again.kind, JSON.stringify(again)).toBe('landed');
    const closing = w.project((p) =>
      selectEvents(p.db, id)
        .filter(({ type, data }) => type === 'transitioned' && String(data.to) === 'done')
        .at(-1),
    );
    expect(JSON.stringify(closing?.data)).toContain('landed_by_other');
  }, 300_000);
});
