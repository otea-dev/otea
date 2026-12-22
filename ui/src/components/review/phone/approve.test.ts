import { beforeEach, describe, expect, it } from 'vitest';
import { setLanguage } from '../../../i18n/i18n.ts';
import { approveWarning } from './approve.ts';

beforeEach(() => setLanguage('es'));

describe('what Aprobar says before the second press', () => {
  it('says nothing when all was looked at and nothing was left', () => {
    expect(approveWarning({ unseen: 0, total: 11, flagged: 0, notes: 0 })).toBeNull();
  });

  it('says how many files were not looked at', () => {
    expect(approveWarning({ unseen: 3, total: 11, flagged: 0, notes: 0 })).toBe(
      'No revisaste 3 de 11 archivos.',
    );
  });

  it('says what was marked and left', () => {
    expect(approveWarning({ unseen: 0, total: 11, flagged: 1, notes: 2 })).toBe(
      'Marcaste 1 para cambiar y dejaste 2 notas.',
    );
    expect(approveWarning({ unseen: 1, total: 4, flagged: 0, notes: 1 })).toBe(
      'No revisaste 1 de 4 archivos. Dejaste 1 nota.',
    );
  });
});
