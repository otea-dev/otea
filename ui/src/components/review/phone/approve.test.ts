import { beforeEach, describe, expect, it } from 'vitest';
import { setLanguage } from '../../../i18n/i18n.ts';
import { ARM_GUARD_MS, type Asked, approveWarning, press } from './approve.ts';

beforeEach(() => setLanguage('es'));

const nothing = { unseen: 0, total: 11, flagged: 0, notes: 0, queued: 0, unsent: 0 };

describe('what Aprobar says before the second press', () => {
  it('says nothing when all was looked at and nothing was left', () => {
    expect(approveWarning(nothing)).toBeNull();
  });

  it('says how many files were not looked at', () => {
    expect(approveWarning({ ...nothing, unseen: 3 })).toBe('No revisaste 3 de 11 archivos.');
  });

  it('says what was marked and left', () => {
    expect(approveWarning({ ...nothing, flagged: 1, notes: 2 })).toBe(
      'Marcaste 1 para cambiar y dejaste 2 notas.',
    );
    expect(approveWarning({ ...nothing, unseen: 1, total: 4, notes: 1 })).toBe(
      'No revisaste 1 de 4 archivos. Dejaste 1 nota.',
    );
  });

  it('says the notes that have not gone', () => {
    expect(approveWarning({ ...nothing, queued: 2, unsent: 1 })).toBe(
      '2 notas siguen en cola, sin enviar. 1 nota sin enviar.',
    );
  });
});

describe('the second press', () => {
  const line = 'No revisaste 3 de 11 archivos.';
  const first = (now: number): Asked => press(null, 'a', line, {}, now).asked as Asked;

  it('goes at once when there is nothing to say', () => {
    expect(press(null, 'a', null, {}, 0).go).toBe(true);
  });

  it('is not the second click of a double tap, a held key, or a press too soon', () => {
    const asked = first(1000);
    expect(press(asked, 'a', line, {}, 1000 + ARM_GUARD_MS - 1).go).toBe(false);
    expect(press(asked, 'a', line, { detail: 2 }, 5000).go).toBe(false);
    expect(press(asked, 'a', line, { held: true }, 5000).go).toBe(false);
    expect(press(asked, 'a', line, { detail: 1 }, 5000).go).toBe(true);
  });

  it('is asked again when the item, its files or the sentence changed', () => {
    const asked = first(1000);
    expect(press(asked, 'b', line, {}, 5000).go).toBe(false);
    expect(press(asked, 'a', 'No revisaste 2 de 11 archivos.', {}, 5000).go).toBe(false);
  });
});
