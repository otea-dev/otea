import { describe, expect, it } from 'vitest';
import { publishBoard, saveDraft } from '../app/boards.ts';
import { markStored, presentMarks } from '../app/evidence-marks.ts';
import { attachFiles } from '../app/intake.ts';
import { getItem } from '../app/items.ts';
import { liveBoardOf } from '../app/next.ts';
import { DONE } from '../core/board/model.ts';
import { step } from '../core/board/testing.ts';
import { pngBytes } from '../core/facts-testing.ts';
import { selectEvidence } from '../store/queries.ts';
import { landWorld, person } from './land-testing.ts';

// Otea takes the item and hands it in itself to land it: what the person marked on its pictures is
// still for the agent that did the work, never for Otea.

const ZONE = { x: 10, y: 20, w: 100, h: 50, text: 'this corner is wrong' };
const PERSON = { actor: person, channel: 'ui' } as const;

describe('marks on an item that Otea lands itself', () => {
  const w = landWorld();

  const withPicture = (id: string): number =>
    w.project(
      (p) =>
        attachFiles(p, { id, ...PERSON }, [{ filename: 'shot.png', bytes: pngBytes(320, 200) }])[0]
          ?.id as number,
    );

  const mark = (id: string, picture: number) =>
    w.project(
      (p) =>
        void markStored(p, {
          id,
          evidence: picture,
          marks: { w: 320, h: 200, marks: [ZONE] },
          ...PERSON,
        }),
    );

  // What the desk says of who has them.
  const seen = (id: string, picture: number) =>
    w.project((p) =>
      presentMarks(p, getItem(p, id), selectEvidence(p.db, id)).find(({ id }) => id === picture),
    )?.marksSeen;

  const list = async () => {
    const listed = await w.otea('list');
    expect(listed.code, listed.err).toBe(0);
    return listed.out;
  };

  const addStepAfterLand = () =>
    w.project((p) => {
      const board = liveBoardOf(p, 'Cambios');
      if (!board) throw new Error('no board');
      const def = structuredClone(board.def);
      // The land step may still close the item, so it stays one; it goes on to the new step.
      def.steps.at(-1)?.ways.push(DONE);
      def.steps.push(step('scheck', 'Comprobar', { doer: 'you', reviewer: 'none' }));
      saveDraft(p, board.id, { definition: def, baseVersion: board.version });
      publishBoard(p, board.id, { moves: {}, by: person });
    });

  it('with no step after the landing, tells the agent that handed it in once it is Done', async () => {
    const id = await w.handedIn(1, 'Make it two', { 'shared.txt': 'two\n' });
    const picture = withPicture(id);
    mark(id, picture);
    await w.approve(id);
    expect(w.done(id)).toBe(true);
    // Nobody read them yet, and Otea is no reader.
    expect(seen(id, picture)).toEqual({ state: 'unread' });

    expect(await list()).toContain(`${id}, which you handed in: the person marked a picture`);
    expect(seen(id, picture)).toEqual({ state: 'given', agent: 'quill' });
  }, 180_000);

  it('while Otea holds it to land it, keeps them for the agent that handed it in', async () => {
    const id = await w.handedIn(1, 'Make it two', { 'shared.txt': 'two\n' });
    const picture = withPicture(id);
    w.approveHeld(id);
    mark(id, picture);

    expect(seen(id, picture)).toEqual({ state: 'done', agent: 'quill' });
    expect(await list()).toContain(`${id}, which you handed in: the person marked a picture`);
  }, 180_000);

  it('with a step after the landing, tells the agent what is marked once Otea handed it in', async () => {
    addStepAfterLand();
    const id = await w.handedIn(1, 'Make it two', { 'shared.txt': 'two\n' });
    const picture = withPicture(id);
    w.approveHeld(id);
    expect(await w.landHere(id)).toMatchObject({ kind: 'landed' });
    expect(w.done(id)).toBe(false);
    mark(id, picture);

    expect(seen(id, picture)).toEqual({ state: 'done', agent: 'quill' });
    expect(await list()).toContain(`${id}, which you handed in: the person marked a picture`);
  }, 180_000);
});
