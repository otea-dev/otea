import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openProject } from '../app/project.ts';
import { selectEvents } from '../store/queries.ts';
import { type Flow, startFlow } from './merge-flow-testing.ts';

const SLOW = { timeout: 180_000 };

// An approval the person withdrew is never carried over a merge of main (judge finding 1 of
// docs/specs/2026-12-06-approval-carries-over-merge.md). Only the agent's own return from the land
// step, with nothing of the person's since their approval, is the round an approval may carry over.
describe('an approval the person withdrew', () => {
  let flow: Flow;
  beforeEach(async () => {
    flow = await startFlow();
    await flow.setCheck('node -e "process.exit(0)"');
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
  const carriedBy = (id: string) =>
    events(id).some(({ actor, data }) => actor.kind === 'otea' && data.carried !== undefined);

  it('is not carried when the person sent the item back from its land step', SLOW, async () => {
    const first = await flow.change('uno', 2);
    const second = await flow.change('dos', 9);
    flow.approve(first);
    flow.approve(second);
    await flow.landFirst(first);

    // The person takes it back themselves; its agent merges main and hands it off as any round.
    flow.sendBackFromLand(second);
    await flow.ok('claim', second);
    flow.git('switch', '-q', 'cambio/dos');
    flow.git('merge', '-q', '--no-edit', 'origin/main');
    flow.git('push', '-q', 'origin', 'cambio/dos');
    flow.write('dos-r2.diff', 'diff --git a/shared.txt b/shared.txt\n+merged\n');
    await flow.ok('attach', second, 'dos-r2.diff');
    await flow.ok('handoff', second, '--note', 'main merged in');
    await flow.settle();

    expect(carriedBy(second)).toBe(false);
    expect(flow.inReview(second)).toBe(true);
    expect(flow.item(second).mergeCheck).toBeUndefined();
  });

  it('is not carried when the person left a note after approving', SLOW, async () => {
    const first = await flow.change('uno', 2);
    const second = await flow.change('dos', 9);
    flow.approve(first);
    flow.approve(second);
    await flow.landFirst(first);

    await flow.mergeBack(second, undefined, undefined, async () => {
      flow.leaveNote(second, 'wait, check the header too');
      await flow.ok('reply', second, '--note', '1', 'checked the header');
    });
    await flow.settle();

    expect(carriedBy(second)).toBe(false);
    expect(flow.inReview(second)).toBe(true);
  });
});
