import { describe, expect, it } from 'vitest';
import { chipOf } from '../../conversation.ts';
import { ago, item, NOW, officialType } from '../../derive/fixtures.ts';
import { setLanguage, t } from '../../i18n/i18n.ts';
import { rowCall } from './TocaView.tsx';

// D-4b7783 (rc11, u7 and u4): the same change came back to their review two and three times, each
// time as «handed over by quill», as for a first delivery. A round that only brings main into what
// they approved says so on Your turn's row and on Talk's chip, from the server's one reading
// (`item.mergeRound`); and only a round Otea checked says «only».
const bug = officialType('bug-triage');
const ctx = { now: NOW, feed: [], types: () => bug };

describe('a review that is only main merged into what you approved', () => {
  const first = item({ id: 'A', state: 'verify' });

  it('says nothing of a merge for a first delivery', () => {
    expect(rowCall(first, 'revisiones', ctx).sub.key).not.toMatch(/merge/);
  });

  it('says only the merge changed when Otea checked it, and that a clean merge changed nothing', () => {
    const merged = item({ id: 'A', state: 'verify', mergeRound: { files: 2 } });
    const clean = item({ id: 'A', state: 'verify', mergeRound: { files: 0 } });

    expect(rowCall(merged, 'revisiones', ctx).sub.key).toBe('toca.sub.mergeOnly');
    expect(t('toca.sub.mergeOnly')).toMatch(/only the merge changed/);
    expect(rowCall(clean, 'revisiones', ctx).sub.key).toBe('toca.sub.mergeNothing');
  });

  it('never says «only» of a round nothing checked: the agent only said it came back', () => {
    const said = item({ id: 'A', state: 'verify', mergeRound: { files: null } });

    expect(rowCall(said, 'revisiones', ctx).sub.key).toBe('toca.sub.mergeIn');
    expect(t('toca.sub.mergeIn')).not.toMatch(/only/);
  });

  // Truth audit (fc-landing l11): «you approved the rest» was said of a round with a commit of its own.
  it('never says the rest was approved of a round nothing checked, in either language', () => {
    const said = item({ id: 'A', state: 'verify', mergeRound: { files: null } });
    const items = new Map([['A', said]]);
    try {
      for (const language of ['en', 'es'] as const) {
        setLanguage(language);
        expect(t('toca.sub.mergeIn')).not.toMatch(/approved|aprob/);
        // The chip's key is a plain one for a review that waits (no `{first}` to fill).
        expect(t(chipOf('A', items, NOW).state as 'hablar.st.yours')).not.toMatch(/approved|aprob/);
      }
    } finally {
      setLanguage('en');
    }
  });

  // Truth audit rc12 (D-6affee): the approved item that waits for an overlapping one says whom it
  // waits for and why, and that it comes back once for the merge: the land order's own reason.
  it('says an approved item waits for the one that changes the same files, and why', () => {
    const waits = item({
      id: 'B',
      state: 'land',
      turn: 'agent',
      landing: true,
      landsAfter: { first: 'A', text: 'waits to land', overlap: true },
    });
    const call = rowCall(waits, 'encamino', ctx);
    expect(call.sub).toEqual({ key: 'toca.sub.landsAfterFiles', agent: 'A' });
    for (const language of ['en', 'es'] as const) {
      setLanguage(language);
      const said = t('toca.sub.landsAfterFiles', { agent: 'A' });
      expect(said).toContain('A');
      expect(said).toMatch(/same files|mismos archivos/);
      expect(said).toMatch(/once|una vez/);
    }
    setLanguage('en');
    // Not an overlap: the plain order, as before.
    const plain = item({
      id: 'C',
      state: 'land',
      turn: 'agent',
      landing: true,
      landsAfter: { first: 'A', text: 'waits to land' },
    });
    expect(rowCall(plain, 'encamino', ctx).sub.key).toBe('toca.sub.landsAfter');
  });

  // The request changing after the approval is said before the wait for the item ahead, as on the
  // item page, Talk's chip and `otea pending` (core/board/landing-state.ts).
  it('says the request changed after the approval before what it waits for', () => {
    const both = item({
      id: 'B',
      state: 'land',
      turn: 'agent',
      landing: true,
      changedAfterApproval: { by: 'sol', at: ago(5) },
      landsAfter: { first: 'A', text: 'waits to land', overlap: true },
    });

    expect(rowCall(both, 'encamino', ctx).act).toBe(t('boardView.approvedChanged'));
    expect(rowCall(both, 'encamino', ctx).act).toMatch(/changed/);
    setLanguage('es');
    expect(rowCall(both, 'encamino', ctx).act).toMatch(/cambió/);
    setLanguage('en');
  });

  it('is said on the chip of Talk too, not as a first delivery', () => {
    const items = new Map([
      ['A', first],
      ['B', item({ id: 'B', state: 'verify', mergeRound: { files: 1 } })],
    ]);

    expect(chipOf('A', items, NOW).state).toBe('hablar.st.yours');
    expect(chipOf('B', items, NOW).state).toBe('hablar.st.yoursMerge');
  });
});
