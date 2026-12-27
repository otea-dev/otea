// The rule of a still picture's size, and the arrangement of boxes it rests on.

import { describe, expect, it } from 'vitest';
import { readDiagramDoc } from '../../../src/core/diagram.ts';
import { boxHeight, linesOf } from './box-size.ts';
import { captionsOf } from './captions.ts';
import { formBoxes, formScene } from './forms/form.ts';
import { drawn } from './model.ts';
import { FLOOR, leastScale, stillSize } from './still-size.ts';

const view = (value: unknown, narrow = false) => {
  const read = readDiagramDoc(JSON.stringify(value), 'x.diagram.json');
  if (!read.ok) throw new Error(read.why);
  return formBoxes(drawn(read.doc, undefined, [], []), narrow);
};

const nodes = (...labels: string[]) => labels.map((label, i) => ({ id: `n${i}`, label }));

describe('the size of a still picture', () => {
  it('is never larger than the drawing, nor so small a word goes under its floor', () => {
    const least = leastScale(view({ format: 1, nodes: nodes('A name long enough for two lines') }));
    // The smallest name of that drawing is written at 13.5 in the world.
    expect(least * 13.5).toBeGreaterThanOrEqual(FLOOR.words);
    expect(stillSize({ w: 200, h: 100 }, 900, least)).toMatchObject({
      width: 228,
      height: 128,
      clipped: false,
    });
    const wide = stillSize({ w: 2000, h: 100 }, 700, least);
    expect((wide.width - 28) / 2000).toBeCloseTo(least);
    expect(wide.clipped).toBe(true);
    expect(stillSize({ w: 300, h: 2000 }, 700, least).clipped).toBe(true);
  });

  it("keeps a box's details at 11 px", () => {
    const least = leastScale(
      view({
        format: 1,
        view: 'compare',
        zones: [{ id: 'z', label: 'Z' }],
        nodes: [{ id: 'a', label: 'A', zone: 'z', description: 'words' }],
      }),
    );
    expect(least * 13).toBeGreaterThanOrEqual(FLOOR.details);
  });

  it('writes a timeline down the page where across does not fit', () => {
    const made = view({
      format: 1,
      view: 'timeline',
      nodes: nodes('a', 'b', 'c', 'd').map((n) => ({ ...n, when: 'May' })),
    });
    const across = formScene(made, false)?.bounds;
    const down = formScene(made, true)?.bounds;
    expect(across && down && across.w > down.w && down.h > across.h).toBe(true);
  });
});

describe('the boxes of a form', () => {
  const long = 'Words that go on and on '.repeat(12).trim();

  it('grows for a description written whole', () => {
    const [box] = view({
      format: 1,
      view: 'compare',
      zones: [{ id: 'z', label: 'Z' }],
      nodes: [{ id: 'a', label: 'A', zone: 'z', description: long }],
    }).nodes;
    expect(
      linesOf(box as object)
        .map((l) => l.text)
        .join(' '),
    ).toBe(long);
  });

  it('makes the cells of a row, and the participants of a sequence, one height', () => {
    const compared = view({
      format: 1,
      view: 'compare',
      zones: [
        { id: 'x', label: 'X' },
        { id: 'y', label: 'Y' },
      ],
      nodes: [
        { id: 'a', label: 'A', zone: 'x', row: 'r', description: long },
        { id: 'b', label: 'B', zone: 'y', row: 'r' },
      ],
    }).nodes;
    expect(boxHeight(compared[1] as object)).toBe(boxHeight(compared[0] as object));
    const talk = view(
      {
        format: 1,
        view: 'sequence',
        nodes: nodes('A participant with a very long name that takes lines', 'B'),
        edges: [{ id: 'e', from: 'n0', to: 'n1' }],
      },
      true,
    ).nodes;
    expect(boxHeight(talk[1] as object)).toBe(boxHeight(talk[0] as object));
  });

  it("leaves a flow's boxes as they were", () => {
    const [box] = view({ format: 1, nodes: [{ id: 'a', label: 'A', description: long }] }).nodes;
    expect(box?.full).toBeUndefined();
    expect(linesOf(box as object)).toHaveLength(6);
  });
});

describe('the words round a drawing', () => {
  const drawing = { x: 0, y: 0, w: 216, h: 64 };

  it('sets the title over it and why under it, within what is seen', () => {
    const { title, why } = captionsOf(
      { title: 'A long title that must wrap '.repeat(4), why: 'Because' },
      drawing,
      false,
      300,
    );
    expect(title && title.y + title.h).toBeLessThan(drawing.y);
    expect(why?.y).toBeGreaterThan(drawing.h);
    expect(title?.w).toBeLessThanOrEqual(300);
    expect(title?.h).toBeGreaterThan(50);
  });

  // A story's label (52 high) rides over a box, or under it on a timeline: it never covers them.
  it('leaves the story labels their room, where there is a story', () => {
    const said = { title: 'A title', why: 'Because', told: true };
    const { title, why } = captionsOf(said, drawing, false);
    expect(title && drawing.y - (title.y + title.h)).toBeGreaterThanOrEqual(52);
    expect(why && why.y - (drawing.y + drawing.h)).toBeGreaterThanOrEqual(52);
  });

  it('has nothing where the file says neither', () => {
    expect(captionsOf({}, drawing, false)).toEqual({});
  });
});
