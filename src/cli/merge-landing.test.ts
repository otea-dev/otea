import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openProject } from '../app/project.ts';
import { selectEvents } from '../store/queries.ts';
import { type Flow, startFlow } from './merge-flow-testing.ts';

const SLOW = { timeout: 240_000 };

// What lands is what Otea checked (judge finding 2 of docs/specs/2026-12-06-approval-carries-over-
// merge.md). An approval carried over a merge may land only the tree Otea ran the check on, and an
// approved item that never came back to merge is held the same way when the project has a check
// command: main moved on since the person approved it, so the combination is checked, with the work
// of the other items incorporated, before it lands; a combination that breaks sends it back to the
// person's review with why. With no command nothing is added.
describe('landing what was checked', () => {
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
  const gate = async () => {
    const done = await flow.otea('check', '--gate', 'push', '--branch', 'main');
    return { code: done.code, said: `${done.out}${done.err}` };
  };
  // The agent lands the item: its branch merged onto main as the person's checkout has it.
  const landOnMain = async (id: string, branch: string) => {
    await flow.ok('claim', id);
    flow.git('switch', '-q', 'main');
    flow.git('merge', '-q', '--no-edit', branch);
  };
  // Both changes together break the check; either alone does not.
  const BOTH = `node -e "const fs=require('fs');if(fs.readFileSync('shared.txt','utf8').includes('uno changed')&&fs.readFileSync('other.txt','utf8').includes('dos changed')){console.error('both are here');process.exit(3)}"`;

  it('holds a carried approval to the tree Otea checked when main moved again', SLOW, async () => {
    await flow.setCheck('node -e "process.exit(0)"');
    const first = await flow.change('uno', 2);
    const second = await flow.change('dos', 9);
    flow.approve(first);
    flow.approve(second);
    await flow.landFirst(first);
    await flow.mergeBack(second);
    await flow.settle();
    expect(flow.onLandStep(second)).toBe(true);

    // Another change reaches main after Otea checked.
    flow.git('switch', '-q', 'main');
    flow.commit('other.txt', flow.lines(10, { 3: 'another change' }));
    flow.git('push', '-q', 'origin', 'main');
    await flow.ok('claim', second);
    flow.git('merge', '-q', '--no-edit', 'cambio/dos');

    // What this would write is a tree nobody checked: refused, and Otea checks it.
    const refused = await gate();
    expect(refused.code).not.toBe(0);
    expect(refused.said).toContain('has not checked');
    expect(events(second).some(({ type }) => type === 'merge_check_wanted')).toBe(true);

    await flow.settle();

    const verified = events(second).findLast(({ type }) => type === 'landing_verified');
    expect(verified?.actor).toEqual({ kind: 'otea', name: 'otea' });
    expect(verified?.data.tree).toBe(flow.git('rev-parse', 'HEAD^{tree}'));
    const allowed = await gate();
    expect(allowed.code, allowed.said).toBe(0);
  });

  it('checks an approved item that never came back, once main moved on', SLOW, async () => {
    await flow.setCheck('node -e "process.exit(0)"');
    const first = await flow.change('uno', 2);
    const second = await flow.change('dos', 9, 'other.txt');
    flow.approve(first);
    flow.approve(second);
    await flow.landFirst(first);
    await landOnMain(second, 'cambio/dos');

    const refused = await gate();
    expect(refused.code).not.toBe(0);
    expect(refused.said).toContain('has not checked');

    await flow.settle();

    expect(flow.onLandStep(second)).toBe(true);
    const allowed = await gate();
    expect(allowed.code, allowed.said).toBe(0);
  });

  it(
    'warns and does not land when what came in breaks it together with the item',
    SLOW,
    async () => {
      await flow.setCheck(BOTH);
      const first = await flow.change('uno', 2);
      const second = await flow.change('dos', 9, 'other.txt');
      flow.approve(first);
      flow.approve(second);
      await flow.landFirst(first);
      await landOnMain(second, 'cambio/dos');
      expect((await gate()).code).not.toBe(0);

      await flow.settle();

      // The item is back in the person's review, with why; Otea moved it, never as the person.
      expect(flow.onLandStep(second)).toBe(false);
      expect(flow.inReview(second)).toBe(true);
      const back = events(second)
        .filter(({ type }) => type === 'transitioned')
        .at(-1);
      expect(back?.actor).toEqual({ kind: 'otea', name: 'otea' });
      expect(flow.item(second).mergeCheck).toMatchObject({
        carried: false,
        cause: 'failed',
        evidence: { exit: 3 },
      });
      expect(flow.item(second).mergeCheck?.evidence.tail).toContain('both are here');
      expect((await flow.ok('pending')).out).toMatch(
        new RegExp(`${second} .*waits for their review`),
      );
      expect((await gate()).code).not.toBe(0);

      // The person approves it again knowing why: they were told, so the gate does not hold it again.
      flow.approve(second);
      const told = await gate();
      expect(told.code, told.said).toBe(0);
    },
  );

  it('adds nothing when the project has no check command', SLOW, async () => {
    const first = await flow.change('uno', 2);
    const second = await flow.change('dos', 9, 'other.txt');
    flow.approve(first);
    flow.approve(second);
    await flow.landFirst(first);
    await landOnMain(second, 'cambio/dos');

    const allowed = await gate();

    expect(allowed.code, allowed.said).toBe(0);
    expect(events(second).some(({ type }) => type === 'merge_check_wanted')).toBe(false);
  });
});
