import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openProject } from '../app/project.ts';
import { mergeCheckWords } from '../core/board/merge-check.ts';
import { selectEvents } from '../store/queries.ts';
import { type Flow, startFlow } from './merge-flow-testing.ts';

const SLOW = { timeout: 180_000 };

// The other half of an approval that meets a merge of main: when Otea could not carry it over, it
// says so, with the cause and the evidence, and the item stays in the person's review. Each case
// below is a different reason; none lands anything and none is written as the person.
describe('an approval that did not carry over a merge of main', () => {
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
  const BOTH = `node -e "const t=require('fs').readFileSync('shared.txt','utf8');if(t.includes('uno changed')&&t.includes('dos changed')){console.error('both are here');process.exit(3)}"`;

  it(
    'warns when what came in from another item breaks the check together with the approved work',
    SLOW,
    async () => {
      await flow.setCheck(BOTH);
      const first = await flow.change('uno', 2);
      const second = await flow.change('dos', 9);
      flow.approve(first);
      flow.approve(second);
      await flow.landFirst(first);

      await flow.mergeBack(second);
      await flow.settle();

      // It waits for the person, who approved nothing new; Otea moved nothing.
      expect(flow.inReview(second)).toBe(true);
      const moves = events(second).filter(({ type }) => type === 'transitioned');
      expect(moves.filter(({ actor }) => actor.kind === 'otea')).toHaveLength(0);
      const warned = events(second).findLast(({ type }) => type === 'merge_checked');
      expect(warned?.actor).toEqual({ kind: 'otea', name: 'otea' });
      expect(warned?.data).toMatchObject({ cause: 'failed', evidence: { exit: 3 } });

      // One fact, said by each surface from it: the item the desk reads, the agent's reply, show, pending.
      const check = flow.item(second).mergeCheck;
      expect(check).toMatchObject({
        carried: false,
        cause: 'failed',
        evidence: {
          exit: 3,
          ahead: [first],
          others: [{ item: first, subject: 'shared.txt' }],
        },
      });
      expect(check?.evidence.tail).toContain('both are here');
      if (!check) return;
      const words = mergeCheckWords(check);
      expect(words).toContain(first);
      expect(words).toContain('both are here');
      expect((await flow.ok('show', second)).out).toContain(words);
      const pending = (await flow.ok('pending')).out;
      expect(pending).toContain(words);
      expect(pending).toMatch(new RegExp(`${second} .*waits for their review`));
    },
  );

  it('warns, and never carries, when the project has no check command', SLOW, async () => {
    const first = await flow.change('uno', 2);
    const second = await flow.change('dos', 9);
    flow.approve(first);
    flow.approve(second);
    await flow.landFirst(first);

    await flow.mergeBack(second);
    await flow.settle();

    expect(flow.inReview(second)).toBe(true);
    expect(flow.item(second).mergeCheck).toMatchObject({ carried: false, cause: 'unconfigured' });
    expect((await flow.ok('pending')).out).toContain('no check command');
  });

  it('warns when the merge was a conflict the agent resolved by hand', SLOW, async () => {
    await flow.setCheck('node -e "process.exit(0)"');
    const first = await flow.change('uno', 9);
    const second = await flow.change('dos', 9);
    flow.approve(first);
    flow.approve(second);
    await flow.landFirst(first);

    await flow.mergeBack(
      second,
      undefined,
      flow.lines(10, { 9: 'uno changed line 9\ndos changed line 9' }),
    );
    await flow.settle();

    expect(flow.inReview(second)).toBe(true);
    expect(flow.item(second).mergeCheck).toMatchObject({
      carried: false,
      cause: 'changed',
      evidence: { files: ['shared.txt'], ahead: [first] },
    });
  });

  it(
    'does not take the agent’s word: a round with a commit of its own is a plain review',
    SLOW,
    async () => {
      await flow.setCheck('node -e "process.exit(0)"');
      const first = await flow.change('uno', 2);
      const second = await flow.change('dos', 9);
      flow.approve(first);
      flow.approve(second);
      await flow.landFirst(first);

      await flow.mergeBack(second, () => flow.commit('extra.txt', 'a change nobody approved\n'));
      await flow.settle();

      expect(flow.inReview(second)).toBe(true);
      expect(flow.item(second).mergeCheck).toBeUndefined();
      expect(events(second).some(({ type }) => type === 'merge_checked')).toBe(false);
      expect(
        events(second).some(
          ({ actor, data }) => actor.kind === 'otea' && data.carried !== undefined,
        ),
      ).toBe(false);
    },
  );
});
