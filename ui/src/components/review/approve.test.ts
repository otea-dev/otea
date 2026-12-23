import { beforeAll, describe, expect, it } from 'vitest';
import { setLanguage } from '../../i18n/i18n.ts';
import { ARM_GUARD_MS, askLine, judgePress, type Left, leftLine } from './approve.ts';

const all: Left = { unseen: 0, total: 11, flagged: 0, notes: 0 };
const some: Left = { unseen: 3, total: 11, flagged: 0, notes: 0 };
const asked = { left: some, ask: undefined, at: 1000 };

describe('Aprobar with something not done', () => {
  beforeAll(() => setLanguage('es'));

  it('says what was not done, in the person’s words, the same for the desk and the phone', () => {
    expect(leftLine(some)).toBe('No revisaste 3 de 11 archivos.');
    expect(leftLine({ ...all, flagged: 1, notes: 2 })).toBe(
      'Marcaste 1 para cambiar y dejaste 2 notas.',
    );
    expect(leftLine({ unseen: 1, total: 4, flagged: 0, notes: 1 })).toBe(
      'No revisaste 1 de 4 archivos. Dejaste 1 nota.',
    );
    expect(leftLine(all)).toBeNull();
    expect(askLine(some, undefined, 'Aprobar')).toBe(
      'No revisaste 3 de 11 archivos. Pulsa Aprobar otra vez para aprobar igual.',
    );
    expect(askLine(all, undefined, 'Aprobar')).toBeNull();
    // The page's own question stands with it, saying itself how to go on.
    expect(askLine(some, 'Falta una prueba.', 'Aprobar')).toBe(
      'No revisaste 3 de 11 archivos. Falta una prueba.',
    );
  });

  it('approves at once with nothing left, and asks first otherwise', () => {
    expect(judgePress(null, all, undefined, {}, 0)).toBe('go');
    expect(judgePress(null, some, undefined, {}, 0)).toBe('ask');
    expect(judgePress(null, all, 'Falta una prueba.', {}, 0)).toBe('ask');
  });

  it('takes only a deliberate second press as the answer', () => {
    const later = 1000 + ARM_GUARD_MS;
    expect(judgePress(asked, some, undefined, {}, later)).toBe('go');
    expect(judgePress(asked, some, undefined, {}, later - 1)).toBe('wait');
    expect(judgePress(asked, some, undefined, { detail: 2 }, later)).toBe('wait');
    expect(judgePress(asked, some, undefined, { held: true }, later)).toBe('wait');
  });

  it('asks again when more is left than was said, not when less is', () => {
    const later = 5000;
    expect(judgePress(asked, { ...some, unseen: 2 }, undefined, {}, later)).toBe('go');
    expect(judgePress(asked, { ...some, notes: 1 }, undefined, {}, later)).toBe('ask');
  });
});
