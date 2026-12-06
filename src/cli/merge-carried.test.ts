import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openProject } from '../app/project.ts';
import { selectEvents } from '../store/queries.ts';
import { type Flow, startFlow } from './merge-flow-testing.ts';

const SLOW = { timeout: 180_000 };

// An approval carries over a merge of main that Otea checked (docs/specs/2026-12-06-approval-
// carries-over-merge.md). The person approved two items that change the same file; the first landed;
// the second's agent merged main into it. Nothing the person approved changed and the project's check
// passes on the combined result, so the approval stands: Otea moves the item on, signed `otea`, and
// the agent lands it through the usual gate. Nobody is asked to approve it again.
describe('an approval that carries over a merge of main', () => {
  let flow: Flow;
  beforeEach(async () => {
    flow = await startFlow();
  }, 120_000);
  afterEach(() => flow.remove());

  const events = (id: string) => {
    const project = openProject(flow.repo.dir);
    try {
      return selectEvents(project.db, id);
    } finally {
      project.db.close();
    }
  };

  it(
    'stands when Otea checked the merge: the item goes on to land, signed otea',
    SLOW,
    async () => {
      await flow.setCheck('node -e "console.log(`checked`)"');
      const first = await flow.change('uno', 2);
      const second = await flow.change('dos', 9);
      flow.approve(first);
      flow.approve(second);
      await flow.landFirst(first);

      const said = await flow.mergeBack(second);

      // The handoff call ends at once: the check is the server's, in the background. Meanwhile the
      // item is «being checked», no wait of the person's, and says so on every surface.
      expect(said).toContain('Otea is checking the merge');
      expect(said).not.toContain('waits for the person to review');
      expect(flow.item(second).waitingOn).toMatchObject({ who: 'Otea', checking: true });
      expect(flow.item(second).mergeCheck).toMatchObject({ checking: true });
      expect((await flow.ok('pending')).out).toContain('Otea is checking the merge');
      expect((await flow.ok('pending')).out).not.toMatch(new RegExp(`${second} .*waits for their`));
      expect((await flow.ok('show', second)).out).toContain('Otea is checking the merge');

      await flow.settle();

      expect(flow.inReview(second)).toBe(false);
      expect(flow.onLandStep(second)).toBe(true);
      const moves = events(second).filter(({ type }) => type === 'transitioned');
      const carried = moves.at(-1);
      expect(carried?.actor).toEqual({ kind: 'otea', name: 'otea' });
      expect(carried?.data.carried).toMatchObject({
        since: expect.stringMatching(/^[0-9a-f]{40}$/),
        tip: flow.git('rev-parse', 'cambio/dos'),
        command: 'node -e "console.log(`checked`)"',
        exit: 0,
        ms: expect.any(Number),
        approvedBy: 'fede',
        tree: expect.stringMatching(/^[0-9a-f]{40}$/),
      });
      // The person approved once: nothing after that is written as theirs.
      const humanMoves = moves.filter(({ actor }) => actor.kind === 'human');
      expect(humanMoves).toHaveLength(1);
      const pending = (await flow.ok('pending')).out;
      expect(pending).toContain('carried');
      expect(pending).not.toMatch(new RegExp(`${second} .*waits for their review`));
      // It lands through the usual gate: main takes exactly the commit Otea checked.
      flow.git('switch', '-q', 'main');
      flow.git('merge', '-q', '--ff-only', 'cambio/dos');
      const gate = await flow.otea('check', '--gate', 'push', '--branch', 'main');
      expect(gate.code, `${gate.out}${gate.err}`).toBe(0);
    },
  );

  it('does not check a round twice, nor again when its handoff is amended', SLOW, async () => {
    await flow.setCheck('node -e "process.exit(3)"');
    const first = await flow.change('uno', 2);
    const second = await flow.change('dos', 9);
    flow.approve(first);
    flow.approve(second);
    await flow.landFirst(first);
    await flow.mergeBack(second);

    await flow.settle();
    await flow.settle();
    // The agent amends the note of the handoff while the review waits: same round, same verdict.
    await flow.ok('handoff', second, '--note', 'a clearer note');
    await flow.settle();

    const kinds = events(second).map(({ type }) => type);
    expect(kinds.filter((type) => type === 'merge_checked')).toHaveLength(1);
    expect(kinds.filter((type) => type === 'merge_check_started')).toHaveLength(1);
    expect(flow.item(second).mergeCheck).toMatchObject({ carried: false, cause: 'failed' });
  });

  it('never carries when the person acts while Otea checks', SLOW, async () => {
    await flow.setCheck('node -e "process.exit(0)"');
    const first = await flow.change('uno', 2);
    const second = await flow.change('dos', 9);
    flow.approve(first);
    flow.approve(second);
    await flow.landFirst(first);
    await flow.mergeBack(second);

    // The person opens the round and comments on it before Otea has its verdict.
    flow.leaveNote(second, 'the header looks off');
    await flow.settle();

    expect(flow.onLandStep(second)).toBe(false);
    expect(flow.inReview(second)).toBe(true);
    expect(events(second).some(({ actor, data }) => actor.kind === 'otea' && data.carried)).toBe(
      false,
    );
    // They are on it: it is no longer «being checked», and no verdict is written over their review.
    expect(flow.item(second).waitingOn).toBeUndefined();
    expect(events(second).some(({ type }) => type === 'merge_checked')).toBe(false);
  });

  it('says what became of a check the server stopped in the middle of', SLOW, async () => {
    await flow.setCheck('node -e "process.exit(0)"');
    const first = await flow.change('uno', 2);
    const second = await flow.change('dos', 9);
    flow.approve(first);
    flow.approve(second);
    await flow.landFirst(first);
    await flow.mergeBack(second);

    // A first server began the check and was stopped before it had a verdict (its claim is all there
    // is); a second one takes the round again, once.
    await flow.interrupt(second, 'server-1');
    expect(flow.item(second).mergeCheck).toMatchObject({ checking: true });
    await flow.settle('server-2');

    expect(flow.onLandStep(second)).toBe(true);
    expect(events(second).filter(({ type }) => type === 'merge_check_started')).toHaveLength(2);
  });

  it('warns, never silently waits, when a check was interrupted twice', SLOW, async () => {
    await flow.setCheck('node -e "process.exit(0)"');
    const first = await flow.change('uno', 2);
    const second = await flow.change('dos', 9);
    flow.approve(first);
    flow.approve(second);
    await flow.landFirst(first);
    await flow.mergeBack(second);

    await flow.interrupt(second, 'server-1');
    await flow.interrupt(second, 'server-2');
    await flow.settle('server-3');

    expect(flow.inReview(second)).toBe(true);
    expect(flow.item(second).mergeCheck).toMatchObject({ carried: false, cause: 'unchecked' });
    expect(flow.item(second).waitingOn).toBeUndefined();
    expect((await flow.ok('pending')).out).toMatch(
      new RegExp(`${second} .*waits for their review`),
    );
  });

  it('is no longer «being checked» when no server took it', SLOW, async () => {
    await flow.setCheck('node -e "process.exit(0)"');
    const first = await flow.change('uno', 2);
    const second = await flow.change('dos', 9);
    flow.approve(first);
    flow.approve(second);
    await flow.landFirst(first);
    await flow.mergeBack(second);

    // Nobody ran the check, and the minute went by: the person is asked, saying why.
    const later = flow.item(second, Date.now() + 5 * 60_000);
    expect(later.mergeCheck).toMatchObject({ carried: false, cause: 'unchecked' });
    expect(later.waitingOn).toBeUndefined();
  });
});
