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
      });
      // The person approved once: nothing after that is written as theirs.
      const humanMoves = moves.filter(({ actor }) => actor.kind === 'human');
      expect(humanMoves).toHaveLength(1);
      // What the agent hears says what Otea did, and that it lands the item as for any approval.
      expect(said).toMatch(/carried .*approval over it/);
      expect(said).not.toContain('waits for the person to review');
      const pending = (await flow.ok('pending')).out;
      expect(pending).not.toMatch(new RegExp(`${second} .*waits for their review`));
      // It lands through the usual gate: main takes exactly the commit Otea checked.
      flow.git('switch', '-q', 'main');
      flow.git('merge', '-q', '--ff-only', 'cambio/dos');
      const gate = await flow.otea('check', '--gate', 'push', '--branch', 'main');
      expect(gate.code, `${gate.out}${gate.err}`).toBe(0);
    },
  );
});
