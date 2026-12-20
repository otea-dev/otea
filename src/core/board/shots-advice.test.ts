import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { sequenceIds } from './ids.ts';
import { mentionText } from './mentions.ts';
import { nextText } from './next.ts';
import { SHOTS_LOADED } from './shots-advice.ts';
import { instantiate, requireTemplate } from './templates.ts';
import { creatures } from './testing.ts';

// A before and an after that do not match (a page caught half loaded) tell the person nothing:
// the advice to capture a loaded page, the same way twice, stands wherever an agent reads about
// screenshots.
describe('the advice to capture a fully loaded page, the same way twice', () => {
  it.each([
    ['changes', 'en'],
    ['changes', 'es'],
    ['mainline', 'en'],
    ['mainline', 'es'],
    ['design', 'en'],
    ['design', 'es'],
  ] as const)('is in the instructions of the %s board (%s)', (key, lang) => {
    const def = instantiate(requireTemplate(key), lang, {}, sequenceIds());
    const before = def.steps.map(({ instructions }) => mentionText(def, instructions.before ?? ''));
    expect(before.some((text) => text.includes(SHOTS_LOADED[lang]))).toBe(true);
  });

  it('is in what otea next prints for a before-and-after screenshots part, not for other images', () => {
    const def = creatures();
    const compare = Object.values(def.parts).find(({ kind }) => kind === 'images');
    expect(compare).toBeDefined();
    if (!compare) return;
    const text = (show: string) => {
      compare.show = show;
      return nextText(def, {
        id: 'CRI-12',
        title: 'Tortuga',
        round: 1,
        fields: {},
        evidence: {},
        position: { step: 'sconcept', phase: 'doing' },
        missing: [{ ref: compare.id, name: compare.name, reason: 'missing', fresh: false }],
      });
    };
    expect(text('ba')).toContain(SHOTS_LOADED.es);
    expect(text('gallery')).not.toContain(SHOTS_LOADED.es);
  });

  it.each(['presets/tasks/playbook.md', 'presets/bug-triage/playbook.md'])(
    'is in the playbook %s',
    (file) => {
      const text = readFileSync(file, 'utf8');
      expect(text).toContain('fully loaded');
      expect(text).toContain('same window size, same page, same scroll position, same data');
    },
  );
});
