import { describe, expect, it } from 'vitest';
import { setLanguage } from '../../i18n/i18n.ts';
import {
  dividerBounds,
  dividerKey,
  intakeTarget,
  moreOf,
  penPath,
  penReaches,
  pressInView,
  resumedToastOf,
  shortTitle,
  stuckToastOf,
  toastOf,
} from './frame.ts';

describe('the divider (mock:3220-3255)', () => {
  it('keeps the list between 340 and the room less the divider and 440 for the sheet', () => {
    expect(dividerBounds(1440 - 260)).toEqual([340, 731]);
    expect(dividerBounds(600)).toEqual([340, 340]);
  });

  it('keeps a page between its readable width and the room less the divider and 560 for the sheet', () => {
    expect(dividerBounds(2284, 'page')).toEqual([960, 1715]);
    expect(dividerBounds(1440 - 260, 'page')).toEqual([960, 960]);
  });

  it('steps 16 with the arrows, 64 with shift, to the ends with Home and End, home with Enter', () => {
    const b: [number, number] = [340, 731];
    expect(dividerKey('ArrowLeft', false, 520, b)).toEqual({ w: 504 });
    expect(dividerKey('ArrowRight', true, 520, b)).toEqual({ w: 584 });
    expect(dividerKey('ArrowLeft', true, 360, b)).toEqual({ w: 340 });
    expect(dividerKey('Home', false, 520, b)).toEqual({ w: 340 });
    expect(dividerKey('End', false, 520, b)).toEqual({ w: 731 });
    expect(dividerKey('Enter', false, 520, b)).toBe('home');
    expect(dividerKey('a', false, 520, b)).toBeNull();
  });
});

describe('the pen (mock:2845-2863)', () => {
  it('runs from the row across the divider, turns down with a 9 px radius into the headline', () => {
    const p = penPath({ x0: 500, y0: 300.5, xs: 547.5, xe: 561, y1: 120.5 });
    expect(p.d).toBe('M500 300.5H538.5Q547.5 300.5 547.5 291.5V129.5Q547.5 120.5 556.5 120.5H561');
    expect(p.len).toBe(61 + 180);
  });

  // At 721 px the item covers the list: the pen ran from a row under the sheet across the item's
  // own content (UI3-3). It is drawn only from a row the sheet leaves in view.
  it('is drawn only when the row ends left of where the sheet begins', () => {
    const seen = { y0: 120, height: 840 };
    expect(penReaches({ ...seen, x0: 500, sheetLeft: 547 })).toBe(true);
    expect(penReaches({ ...seen, x0: 590, sheetLeft: 10 })).toBe(false);
    expect(penReaches({ ...seen, x0: 500, sheetLeft: 500 })).toBe(false);
  });

  // After a send-back the row moves far down the list: the line ran down the divider to nothing.
  it('is drawn only from a row that is on the screen', () => {
    const beside = { x0: 500, sheetLeft: 547, height: 840 };
    expect(penReaches({ ...beside, y0: 1400 })).toBe(false);
    expect(penReaches({ ...beside, y0: -40 })).toBe(false);
    expect(penReaches({ ...beside, y0: 839 })).toBe(true);
  });

  it('bends with an S when the row and the headline are almost level', () => {
    expect(penPath({ x0: 500, y0: 120.5, xs: 547.5, xe: 561, y1: 130.5 }).d).toBe(
      'M500 120.5H527.5C547.5 120.5 547.5 130.5 567.5 130.5H561',
    );
  });
});

describe('the details', () => {
  it('shows five, then says how many more', () => {
    expect(moreOf(9)).toBe(4);
    expect(moreOf(5)).toBe(0);
  });
});

describe('the toast after a move, and its Undo', () => {
  // B1 fix: the notice of the person's own move is one short line after the item's id («TAR-2
  // aprobado · pasa a Hecho»), and never carries the title, so no routine confirmation needs «ver
  // más» on a phone. The title is the screen reader's.
  it('names the move and where the item goes, in one line with no title', () => {
    expect(toastOf('approve', 'Los lobos no cruzan', 'Fixed')).toBe('Approved · on to Fixed');
    expect(toastOf('sendback', 'X', 'fixing')).toBe('Sent back');
    expect(toastOf('discard', 'X', 'rejected')).toBe('Discarded');
    setLanguage('es');
    expect(toastOf('approve', 'Los lobos no cruzan', 'Hecho')).toBe('Aprobado · pasa a Hecho');
    expect(toastOf('sendback', 'X', 'Hacerlo')).toBe('Devuelto');
    expect(toastOf('discard', 'X', 'Descartado')).toBe('Descartado');
    setLanguage('en');
  });

  it('never says the title, however long it is', () => {
    const title = 'a very long title that would make a toast of three lines at 390 px '.repeat(5);
    for (const kind of [
      'approve',
      'sendback',
      'discard',
      'own',
      'deliver',
      'close',
      'move',
    ] as const)
      expect(toastOf(kind, title, 'Done').length).toBeLessThan(40);
  });

  // D-3cf576: the notice after an answer said only the title, and a reader had to hunt the page for
  // what was chosen.
  it('names what was chosen when an answer is sent, cut to a short line', () => {
    expect(toastOf('answer', 'Show the price', '', 'Keep the current format')).toBe(
      'Answered: Keep the current format',
    );
    expect(toastOf('answer', 'X', '')).toBe('Answered');
    expect(toastOf('answer', 'X', '', 'a'.repeat(200))).toMatch(/^Answered: a+…$/);
    expect(toastOf('answer', 'X', '', 'a'.repeat(200)).length).toBeLessThan(50);
    setLanguage('es');
    expect(toastOf('answer', 'X', '', 'Sí, créalo')).toBe('Respondido: Sí, créalo');
    setLanguage('en');
  });

  it('says where a stuck item went: back in the queue of its step, or left for an agent', () => {
    expect(stuckToastOf({ title: 'Los pasos suenan dos veces', state: 'fixing' })).toBe(
      'Back in the queue of fixing',
    );
    expect(stuckToastOf({ title: 'X', state: 'fixing', agent: 'quill' })).toBe('Left for quill');
    setLanguage('es');
    expect(stuckToastOf({ title: 'X', state: 'En arreglo' })).toBe(
      'Otra vez en la cola de En arreglo',
    );
    expect(stuckToastOf({ title: 'X', state: 'En arreglo', agent: 'quill' })).toBe(
      'Dejado para quill',
    );
    setLanguage('en');
  });

  it('says an item set aside for later was taken up again, for the agents to see', () => {
    expect(resumedToastOf('X')).toBe('Taken up again · the agents see it once more');
    setLanguage('es');
    expect(resumedToastOf('X')).toBe('Retomado · los agentes lo verán otra vez');
    setLanguage('en');
  });

  it('cuts a long title', () => {
    expect(shortTitle('a'.repeat(60))).toBe(`${'a'.repeat(44)}…`);
  });
});

describe('the sheet after Crear (mock:3990)', () => {
  it('shows the form until the created item is the one the place asks for, so the sheet swaps', () => {
    expect(intakeTarget(true, null, null)).toBe('intake');
    expect(intakeTarget(false, null, 'ERR-9')).toBe('intake');
    expect(intakeTarget(false, 'ERR-1', 'ERR-9')).toBe('intake');
    expect(intakeTarget(false, 'ERR-9', 'ERR-9')).toBe('ERR-9');
  });

  it('follows the place otherwise', () => {
    expect(intakeTarget(false, 'ERR-1', null)).toBe('ERR-1');
    expect(intakeTarget(false, null, null)).toBeNull();
  });
});

describe('pressInView', () => {
  it('brings a move button into view before pressing it, so the box it opens is on screen', () => {
    const calls: string[] = [];
    const button = {
      scrollIntoView: (o: ScrollIntoViewOptions) => calls.push(`scroll ${o.block}`),
      click: () => calls.push('click'),
    };
    pressInView(button);
    expect(calls).toEqual(['scroll center', 'click']);
  });
});
