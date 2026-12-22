import { afterEach, describe, expect, it } from 'vitest';
import { setLanguage } from '../../../i18n/i18n.ts';
import { holdFor } from '../caution.ts';
import { v2Caution } from './caution.ts';

afterEach(() => setLanguage('en'));

// Aprobar is never off for what was not seen: the line asks for a second press, never blocks.
describe('what Aprobar says of what was not seen', () => {
  it('says nothing when everything was seen and no note stands unsent', () => {
    expect(v2Caution({ group: null, notes: 0, action: 'Approve' })).toBeNull();
    expect(
      v2Caution({ group: null, unseen: { n: 0, total: 4 }, notes: 0, action: 'Approve' }),
    ).toBeNull();
  });

  it('asks for a second press when files were not opened', () => {
    setLanguage('es');
    expect(
      v2Caution({ group: null, unseen: { n: 3, total: 11 }, notes: 0, action: 'Aprobar' }),
    ).toBe('No revisaste 3 de 11 archivos. Elige Aprobar otra vez para aprobar igualmente.');
  });

  it('adds the notes left and not sent, and keeps what a step already asks', () => {
    setLanguage('es');
    expect(
      v2Caution({ group: null, unseen: { n: 3, total: 11 }, notes: 2, action: 'Aprobar' }),
    ).toBe(
      'No revisaste 3 de 11 archivos y dejaste 2 notas sin enviar. Elige Aprobar otra vez para aprobar igualmente.',
    );
    const group =
      'Screens (1 of 2) is short of what the step asks for. Press Approve again to approve anyway.';
    setLanguage('en');
    expect(v2Caution({ group, notes: 1, action: 'Approve' })).toBe(
      `You left 1 note that is not sent. ${group}`,
    );
  });

  it('lets the second press through, and asks again when what was not seen changes', () => {
    const first = v2Caution({
      group: null,
      unseen: { n: 2, total: 5 },
      notes: 0,
      action: 'Approve',
    });
    const key = 'CAM-1:review:t:1';
    expect(holdFor(null, key, 'next', first)).toBe(first);
    const asked = { key, to: 'next', line: first as string };
    expect(holdFor(asked, key, 'next', first)).toBeNull();
    const changed = v2Caution({
      group: null,
      unseen: { n: 1, total: 5 },
      notes: 0,
      action: 'Approve',
    });
    expect(holdFor(asked, key, 'next', changed)).toBe(changed);
  });
});
