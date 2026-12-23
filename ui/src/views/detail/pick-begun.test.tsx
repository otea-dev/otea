// @vitest-environment happy-dom
import { act, useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { type Mounted, mount, press, typeInto } from '../../test-dom.tsx';
import type { MoveChoice } from './moves.ts';
import { PickForm, type PickMade } from './PickForm.tsx';

// What was begun on a hand-in is that one's; a comment erased before any option was touched began
// nothing.
const way = {
  kind: 'approve',
  label: 'Elegir y cerrar',
  move: { to: 'done', by: 'human', reasonRequired: false, turn: 'none', closes: 'done' },
} as unknown as MoveChoice;
const option = { letter: 'A', name: 'Cola', summary: '', gains: [], costs: [], recommended: true };

let page: Mounted | undefined;
afterEach(() => page?.unmount());

describe('a pick whose option stands chosen from the start', () => {
  it('is of the hand-in shown when its comment is written again after being erased', async () => {
    const made: PickMade[] = [];
    let again = () => undefined as unknown;
    function Form() {
      const [handIn, set] = useState('first');
      again = () => set('second');
      return (
        <PickForm
          pick={{ options: [option], start: 'A' }}
          ways={[way]}
          handIn={handIn}
          onChoose={(_, one) => {
            made.push(one);
            return undefined;
          }}
          says={() => null}
        />
      );
    }
    page = mount(<Form />);
    const box = () => document.querySelector('.pick textarea');
    await typeInto(box(), 'Va.');
    await act(async () => {
      again();
    });
    await typeInto(box(), '');
    await typeInto(box(), 'Ahora sí.');
    await press(document.querySelector<HTMLButtonElement>('.pick-ways button'));

    expect(made.map((one) => one.on)).toEqual(['second']);
  });
});
