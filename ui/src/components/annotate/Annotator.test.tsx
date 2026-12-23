// @vitest-environment happy-dom
import { act, useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { buttonNamed, type Mounted, mount, press, settle } from '../../test-dom.tsx';
import { Annotator, type AnnotatorMark, type AnnotatorWords } from './Annotator.tsx';
import { inPercent, spotBetween } from './spot.ts';

const words: AnnotatorWords = {
  label: 'Note',
  placeholder: 'What',
  save: 'Save',
  cancel: 'Cancel',
  remove: 'Remove',
  mark: 'Mark',
  marking: 'Point or zone',
  where: (s) => `${s.x} ${s.y}`,
};

let page: Mounted | undefined;
let kept: AnnotatorMark[] = [];
afterEach(() => {
  page?.unmount();
  page = undefined;
  kept = [];
});

function Host() {
  const [marks, setMarks] = useState<AnnotatorMark[]>([]);
  kept = marks;
  return (
    <Annotator
      words={words}
      marks={marks}
      onAdd={(spot, text) => setMarks((m) => [...m, { id: m.length + 1, spot, text }])}
    >
      <img alt="" />
    </Annotator>
  );
}

async function marking(): Promise<HTMLElement> {
  page = mount(<Host />);
  await press(buttonNamed(page.root, 'Mark'));
  const surface = page.root.querySelector<HTMLElement>('.an-surface') as HTMLElement;
  surface.getBoundingClientRect = () =>
    ({ left: 100, top: 50, width: 200, height: 100 }) as DOMRect;
  return surface;
}

const pointer = async (el: Element, type: string, x: number, y: number) => {
  await act(async () => {
    el.dispatchEvent(new PointerEvent(type, { bubbles: true, clientX: x, clientY: y }));
  });
};

async function write(text: string) {
  const area = page?.root.querySelector('textarea') as HTMLTextAreaElement;
  await act(async () => {
    const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
    set?.call(area, text);
    area.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await press(buttonNamed(page?.root as HTMLElement, 'Save'));
  await settle();
}

describe('marking a place on anything', () => {
  it('keeps a drag as a zone in percent, cut to the thing, with its note and a numbered pin', async () => {
    const surface = await marking();
    await pointer(surface, 'pointerdown', 150, 75);
    await pointer(surface, 'pointerup', 400, 100);
    await write('  Too wide  ');
    expect(kept).toEqual([{ id: 1, spot: { x: 25, y: 25, w: 75, h: 25 }, text: 'Too wide' }]);
    expect(page?.root.querySelector('.vw-pin')?.getAttribute('aria-label')).toBe('1. Too wide');
  });

  it('marks a point with the keyboard: arrows move, Enter places', async () => {
    const surface = await marking();
    for (const key of ['ArrowRight', 'ArrowUp', 'Enter'])
      await act(async () => {
        surface.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
      });
    await write('Here');
    expect(kept[0]?.spot).toEqual({ x: 52, y: 48, w: 0, h: 0 });
  });

  it('takes a press that barely moved for a point', () => {
    expect(spotBetween({ x: 10, y: 10 }, { x: 12, y: 11 })).toEqual({ x: 10, y: 10, w: 0, h: 0 });
    expect(inPercent({ x: -20, y: 90, w: 10, h: 40 }, { w: 100, h: 100 })).toEqual({
      x: 0,
      y: 90,
      w: 0,
      h: 0,
    });
  });
});
