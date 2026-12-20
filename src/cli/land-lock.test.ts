import { describe, expect, it } from 'vitest';
import { refFault } from '../app/landing.ts';
import { landWorld } from './land-testing.ts';

// One landing per repository at a time, with the landing itself: two processes, and two calls for the
// same item; and the names an agent writes never become options of git.
describe('landings that meet at one repository', () => {
  const w = landWorld();

  it('two processes landing two approved items at once both land, the remote holds both once', async () => {
    const first = await w.handedIn(1, 'First', { 'a.txt': 'a\n' });
    const second = await w.handedIn(2, 'Second', { 'b.txt': 'b\n' });
    w.approveHeld(first);
    w.approveHeld(second);
    const [one, two] = await Promise.all([w.land(first), w.land(second)]);
    expect([one.code, two.code], `${one.out}${one.err}${two.out}${two.err}`).toEqual([0, 0]);
    expect(w.done(first)).toBe(true);
    expect(w.done(second)).toBe(true);
    expect(w.onRemote('show', 'main:a.txt')).toBe('a');
    expect(w.onRemote('show', 'main:b.txt')).toBe('b');
    expect(w.onRemote('log', '--format=%s', '--no-merges', 'main').split('\n').sort()).toEqual([
      'First',
      'Second',
      'first',
    ]);
    expect(w.closings(first)).toHaveLength(1);
    expect(w.closings(second)).toHaveLength(1);
  }, 300_000);

  it('the same item landed twice at once is landed once, and the second reads what stands again', async () => {
    const id = await w.handedIn(1, 'Make it two', { 'shared.txt': 'two\n' });
    w.approveHeld(id);
    const results = await Promise.all([w.landHere(id), w.landHere(id)]);
    expect(results.map(({ kind }) => kind).sort()).toEqual(['landed', 'not_mine']);
    expect(w.closings(id)).toHaveLength(1);
    // The second never overwrote «done» with a failure of its own.
    const state = w.project(
      (p) =>
        (p.db.prepare('SELECT state FROM landing WHERE item_id = ?').get(id) as { state: string })
          .state,
    );
    expect(state).toBe('done');
    expect(w.view(id)).toBeUndefined();
  }, 240_000);
});

describe('a name an agent wrote is never an option of git', () => {
  it.each([
    ['--upload-pack=calc', 'starts with a dash'],
    ['-x', 'starts with a dash'],
    ['', 'empty'],
    ['a b', 'not a name'],
    ['a..b', 'not a name'],
    ['a:b', 'not a name'],
    ['ref@{1}', 'not a name'],
    ['x.lock', 'not a name'],
    ['/abs', 'not a name'],
    ['a\u0001b', 'not a name'],
  ])('%j is refused (%s)', (name) => {
    expect(refFault(name)).toBeDefined();
  });

  it.each(['main', 'cambio/CAM-1-make-it-two', 'feat/x_y.z', 'release-1.2'])(
    '%j is a branch',
    (name) => {
      expect(refFault(name)).toBeUndefined();
    },
  );
});
