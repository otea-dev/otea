import { beforeEach, describe, expect, it } from 'vitest';
import { type BoardDefinition, clone, type Part } from '../../../src/core/board/model.ts';
import { changePlan } from '../../../src/core/board/plan.ts';
import { instantiate, requireTemplate } from '../../../src/core/board/templates.ts';
import { changeText } from '../board-studio/words.ts';
import { setLanguage } from '../i18n/i18n.ts';
import { changesSaid, wholeSaid } from './lines.ts';

// The agent whose draft is read chooses its ids, its names and its texts: none of them may make a
// line say what the board does not do.

beforeEach(() => setLanguage('es'));

const field = (id: string, name: string, options: Part['options'] = []): Part => ({
  id,
  name,
  kind: 'choice',
  hint: '',
  options,
});

function board(): BoardDefinition {
  const def = instantiate(requireTemplate('bug-reports'), 'es', {});
  def.parts.fsev = field('fsev', 'Gravedad', [
    { id: 'high', name: 'alta' },
    { id: 'low', name: 'baja' },
  ]);
  const step = def.steps[0];
  if (!step) throw new Error('no step');
  step.lead = { to: 'done', when: { part: 'fsev', value: 'high' } };
  return def;
}

const said = (live: BoardDefinition, draft: BoardDefinition, place: string) =>
  changesSaid(live, draft).lines.find((line) => line.place.includes(place));

describe('a line says what the board does, whatever the agent called things', () => {
  it('reads a choice only in the field it is a choice of', () => {
    const live = board();
    const draft = clone(live);
    draft.parts = {
      fx: field('fx', 'Otro', [{ id: 'low', name: 'alta' }]),
      ...draft.parts,
    };
    const lead = draft.steps[0]?.lead;
    if (lead) lead.when.value = 'low';
    expect(said(live, draft, 'Atajo')).toMatchObject({ was: 'alta', now: 'baja' });
  });

  it('says the id when two choices of one field have one name', () => {
    const live = board();
    const draft = clone(live);
    const low = draft.parts.fsev?.options[1];
    if (low) low.name = 'alta';
    const lead = draft.steps[0]?.lead;
    if (lead) lead.when.value = 'low';
    expect(said(live, draft, 'Atajo')).toMatchObject({ was: 'alta (high)', now: 'alta (low)' });
  });

  it('says a branch as it is written, though a choice has it for an id', () => {
    const live = board();
    live.parts.fbranch = {
      ...field('fbranch', 'Rama'),
      kind: 'branch',
      guard: { push: [], base: 'main' },
    };
    const draft = clone(live);
    if (draft.parts.fbranch?.guard) draft.parts.fbranch.guard.base = 'develop';
    draft.parts.fsev?.options.push({ id: 'develop', name: 'main' });
    expect(said(live, draft, 'Rama base')).toMatchObject({ was: 'main', now: 'develop' });
  });

  it('reads a level as a level, whatever options the draft gives it', () => {
    const live = board();
    const level = live.parts.fsev;
    if (!level) throw new Error('no field');
    Object.assign(level, { kind: 'level', options: [] });
    const draft = clone(live);
    draft.parts.fsev?.options.push({ id: 'low', name: 'Alta' });
    const lead = draft.steps[0]?.lead;
    if (lead) lead.when.value = 'low';
    expect(said(live, draft, 'Atajo')).toMatchObject({ was: 'alta', now: 'baja' });
  });

  it('says the same of a start value and of a branch in the sentences beside the tick', () => {
    const live = board();
    const level = live.parts.fsev;
    if (!level) throw new Error('no field');
    Object.assign(level, { kind: 'level', options: [] });
    live.parts.fbranch = {
      ...field('fbranch', 'Rama'),
      kind: 'branch',
      guard: { push: ['sfix'], base: 'main' },
    };
    live.anytime = ['fsev', 'fbranch'];
    const draft = clone(live);
    Object.assign(draft.parts.fsev ?? {}, {
      initial: 'low',
      options: [{ id: 'low', name: 'Alta' }],
    });
    if (draft.parts.fbranch?.guard) draft.parts.fbranch.guard.base = 'm\u0430in';
    const says = changePlan(live, draft).map(changeText).join('\n');
    expect(says).toContain('Gravedad: baja');
    expect(says).not.toMatch(/empieza.*Alta/i);
    expect(says).toContain('m[U+0430]in');
  });

  it('says by its code a letter of another alphabet in a branch', () => {
    const live = board();
    live.parts.fbranch = {
      ...field('fbranch', 'Rama'),
      kind: 'branch',
      guard: { push: [], base: 'main' },
    };
    const draft = clone(live);
    if (draft.parts.fbranch?.guard) draft.parts.fbranch.guard.base = 'm\u0430in';
    expect(said(live, draft, 'Rama base')?.now).toBe('m\u0430in (m[U+0430]in)');
  });

  it('never calls a choice or a field by a word of Otea’s, whatever its id', () => {
    const draft = board();
    draft.parts.review = field('review', 'Mi campo', [{ id: 'constructor', name: 'Mi opción' }]);
    const places = changesSaid(board(), draft).lines.map(({ place }) => place);
    expect(places).toContain('Campo «Mi campo» · Nombre');
    expect(places).toContain('Campo «Mi campo» · Opción · «Mi opción» · Nombre');
  });

  it('says a text that looks like a list as the text it is', () => {
    const live = board();
    const draft = clone(live);
    draft.about = '["a"], ["b"]';
    expect(said(live, draft, 'Sobre este tablero')?.now).toBe('["a"], ["b"]');
  });

  it('says by its code what does not show, and leaves an emoji whole', () => {
    const draft = board();
    draft.about = 'al\u202eta\u200b 👩\u200d💻';
    const about = wholeSaid(draft).lines.find(({ place }) => place === 'Sobre este tablero');
    expect(about?.now).toBe('al[U+202E]ta[U+200B] 👩\u200d💻');
  });
});
