import { afterEach, describe, expect, it } from 'vitest';
import { setLanguage, t } from '../../i18n/i18n.ts';
import { branchSaid } from './board-item.ts';
import { standOf } from './facts.ts';
import { type MoveChoice, moveSaysOf } from './moves.ts';

// Who lands what the person approves is said from one reading (src/app/landing.ts `landingOf`, sent as
// `landsBy` and `landingBy`): where Otea lands it, every sentence says Otea, and an agent only when
// Otea could not, with why; everywhere else an agent, as it was.

afterEach(() => setLanguage('en'));

const base = {
  look: 'queued' as const,
  agent: null,
  round: 1,
  question: false,
  own: false,
  quiet: null,
  byYou: false,
  landing: true,
};

// A stand's sentence, with its own words filled in.
const said = (stand: { key: string; why?: string | undefined }): string =>
  (t as (key: string, values?: Record<string, string>) => string)(stand.key, {
    why: stand.why ?? '',
  });

describe('what an approved item waits for', () => {
  it('says Otea is landing it while Otea has not given up', () => {
    const stand = standOf({ ...base, landingBy: { by: 'otea', state: 'running' } });
    expect(stand.key).toBe('sheet.stand.landingOtea');
    expect(said(stand)).toBe(
      'Approved. Otea is adding it to the project; until it has, it is not done.',
    );
  });

  it('says why Otea could not, and who it falls to', () => {
    const agent = standOf({
      ...base,
      landingBy: {
        by: 'agent',
        state: 'failed',
        reason: {
          key: 'base_moved_no_copy',
          facts: { id: 'CAM-1', base: 'main', branch: 'change/CAM-1' },
        },
      },
    });
    expect(said(agent)).toBe(
      'Approved, but Otea could not add it to the project: main moved after CAM-1 was approved and its copy is gone, so Otea cannot merge it: an agent merges main into change/CAM-1 and hands it in again. An agent adds it now.',
    );
    // Only the person can settle it: it is theirs, never an agent's.
    const you = standOf({
      ...base,
      landingBy: {
        by: 'person',
        state: 'waiting-person',
        reason: { key: 'local_changes_unnamed', facts: { base: 'main' } },
      },
    });
    expect(said(you)).toContain('It waits for you.');
    // As the page reads it: an item that waits for the person is theirs («yours»), and still says why
    // Otea could not land it (it read as «your turn» with no word of the landing).
    const theirs = standOf({
      ...base,
      look: 'yours',
      landingBy: {
        by: 'person',
        state: 'waiting-person',
        reason: { key: 'local_changes_unnamed', facts: { base: 'main' } },
      },
    });
    expect(theirs.key).toBe('sheet.stand.landingFailed.you');
    expect(said(theirs)).toContain('Your folder has changes to tracked files');
    // The remote makes it wait: it stays Otea's, which looks again, and no agent is told it is theirs.
    const remote = standOf({
      ...base,
      landingBy: {
        by: 'otea',
        state: 'waiting-remote',
        reason: {
          key: 'remote_protected',
          facts: { remote: 'origin', base: 'main', said: 'GH006' },
        },
      },
    });
    expect(said(remote)).toContain(
      'It waits for the online repository, and Otea tries again by itself.',
    );
    expect(said(remote)).not.toContain('agent');
  });

  it('says an agent lands it where the project has no landing by Otea, as it did', () => {
    expect(standOf(base).key).toBe('sheet.stand.landing');
    expect(t('sheet.stand.landing')).toContain('until an agent lands it');
  });

  it('says the same in Spanish', () => {
    setLanguage('es');
    const stand = standOf({ ...base, landingBy: { by: 'otea', state: 'pending' } });
    expect(said(stand)).toBe(
      'Aprobado. Otea lo está agregando al proyecto; hasta que termine no está hecho.',
    );
  });
});

const approve = {
  kind: 'approve',
  label: 'Approve',
  blocked: undefined,
  move: { to: 'sland', turn: 'agent' },
} as unknown as MoveChoice;
const says = (lands: object) =>
  moveSaysOf(approve, {
    agent: null,
    round: 1,
    word: (state) => state,
    back: () => ({ agent: null, round: 1, ...lands }),
  });

describe('what the Approve button says follows', () => {
  it.each([
    [
      { lands: 'main', landStep: 'Land', byOtea: true },
      'Otea then adds it to main, as the Land step says; an agent only if Otea cannot',
    ],
    [
      { lands: 'main', landStep: 'Land', pushes: true, byOtea: true },
      'Otea then adds it to main and sends it to the online repository; an agent only if Otea cannot',
    ],
    [
      { lands: 'main', landStep: 'Land', local: true, byOtea: true },
      'Otea then adds it to main in your folder; nothing is sent',
    ],
    [
      { lands: 'main', landStep: 'Land', own: true, byOtea: true },
      'Otea then sends main to the online repository; an agent only if Otea cannot',
    ],
    [{ lands: 'main', landStep: 'Land' }, 'an agent then lands it in main, as the Land step says'],
  ])('%j', (lands, expected) => {
    expect(says(lands).tail).toBe(expected);
  });
});

describe('the branch line of the land step', () => {
  const strip = { tone: 'ok', key: 'landing', value: 'b', base: 'main', step: 'Land' } as const;
  it('says who lands it', () => {
    expect(branchSaid({ ...strip, byOtea: true })).toBe(
      'Otea adds it to main next, as the Land step says',
    );
    expect(branchSaid(strip)).toBe('an agent lands it in main next, as the Land step says');
    expect(branchSaid({ ...strip, byOtea: true, own: true })).toBe(
      'Otea sends main to the online repository next',
    );
  });

  it('says it waits for the person, never that Otea or an agent does it next, when only they can settle it', () => {
    expect(branchSaid({ ...strip, person: true })).toBe(
      'Waits for you: Otea could not add it to main',
    );
  });
});
