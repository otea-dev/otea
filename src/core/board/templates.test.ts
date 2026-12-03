import { describe, expect, it } from 'vitest';
import { assertIconName } from '../icons.ts';
import { viewsOf } from './analysis.ts';
import { backWaysOf, handoffCheck, initialPosition, mayTake, waysOf } from './engine.ts';
import { sequenceIds } from './ids.ts';
import { mentionText } from './mentions.ts';
import {
  DONE,
  EVIDENCE_KINDS,
  EVIDENCE_SHOWS,
  guardedBranch,
  partOf,
  usedRefs,
  workedBase,
} from './model.ts';
import { problemsOf } from './problems.ts';
import {
  blankBoard,
  instantiate,
  instantiateSet,
  LISTED_KEYS,
  listedTemplates,
  requestsBoard,
  requireSet,
  requireTemplate,
  TEMPLATE_SETS,
  TEMPLATES,
  templateView,
} from './templates.ts';
import { CATALOGUE_TEMPLATES } from './templates-catalogue.ts';

describe('templates', () => {
  it('lists the templates of the design, in order, the sets last', () => {
    expect(listedTemplates('es').map(({ key, name }) => `${key}:${name}`)).toEqual([
      'todos:Pendientes',
      'bug-reports:Errores',
      'changes:Cambios',
      'mainline:Código en main',
      'research:Investigación',
      'decisions:Decisiones',
      'content:Contenido',
      'design:Diseño visual',
      'experiments:Experimentos',
      'ideas:Ideas → Tareas',
      'repos:Entregas con PR',
    ]);
  });

  it.each(TEMPLATE_SETS.flatMap((set) => (['en', 'es'] as const).map((lang) => ({ set, lang }))))(
    'copies the set $set.key in $lang into boards that publish clean, nothing left raw',
    ({ set, lang }) => {
      const ids = set.boards.map((_, index) => ({ id: `b${index}` }));
      const defs = instantiateSet(set, lang, ids, sequenceIds());
      const boards = defs.map((def, index) => ({
        id: `b${index}`,
        name: def.name,
        ...(def.split ? { split: def.split } : {}),
      }));
      defs.forEach((def, index) => {
        expect(def.template).toBe(set.key);
        expect(assertIconName(def.icon)).toBe(def.icon);
        expect(problemsOf(def, { id: `b${index}`, boards })).toEqual([]);
        for (const step of def.steps)
          for (const text of Object.values(step.instructions))
            expect(mentionText(def, text)).not.toMatch(/@[[{]/);
      });
    },
  );

  it('joins Trabajos to its Entregas by the child board id, always', () => {
    const [jobs, deliveries] = instantiateSet(requireSet('repos'), 'es', [
      { id: 'btra', name: 'Trabajos' },
      { id: 'bent' },
    ]);
    expect(jobs?.split).toEqual({ board: 'bent', always: true });
    expect(deliveries?.name).toBe('Entregas');
    expect(deliveries?.split).toBeUndefined();
    expect(jobs?.madeWith).toEqual(['bent']);
    expect(deliveries?.madeWith).toEqual(['btra']);
    const view = listedTemplates('es').find(({ key }) => key === 'repos');
    expect(view?.boards?.map(({ name, item }) => `${name}/${item}`)).toEqual([
      'Trabajos/Trabajo',
      'Entregas/Entrega',
    ]);
  });

  for (const template of TEMPLATES.filter(({ hidden }) => !hidden)) {
    for (const lang of ['en', 'es'] as const) {
      it(`copies ${template.key} in ${lang} into a board that publishes without errors`, () => {
        const def = instantiate(template, lang, {}, sequenceIds());
        expect(assertIconName(def.icon)).toBe(def.icon);
        expect(problemsOf(def, {}).filter(({ level }) => level === 'error')).toEqual([]);
        if (CATALOGUE_TEMPLATES.includes(template)) expect(problemsOf(def, {})).toEqual([]);
        for (const ref of usedRefs(def)) expect(partOf(def, ref)?.name).toBeTruthy();
        for (const step of def.steps) {
          for (const text of Object.values(step.instructions)) {
            expect(mentionText(def, text)).not.toContain('@');
            expect(mentionText(def, text)).not.toContain('…');
          }
        }
        expect(def.template).toBe(template.key);
        expect(def.samples.length).toBeGreaterThan(0);
      });
    }
  }

  it('maps the analysis roles where they fit: bugs by effort, risk and area, changes and tasks by effort', () => {
    const roles = (key: string) => {
      const def = instantiate(requireTemplate(key), 'es', {}, sequenceIds());
      return Object.fromEntries(
        Object.entries(def.analysis ?? {}).map(([role, ref]) => [role, partOf(def, ref)?.name]),
      );
    };

    expect(roles('bug-reports')).toEqual({ effort: 'Esfuerzo', risk: 'Riesgo', area: 'Área' });
    expect(roles('changes')).toEqual({ effort: 'Esfuerzo', impact: 'Impacto' });
    expect(roles('ideaboard')).toEqual({ effort: 'Esfuerzo', impact: 'Impacto' });
    expect(roles('implementation')).toEqual({ effort: 'Tamaño' });
    expect(roles('todos')).toEqual({ effort: 'Esfuerzo', impact: 'Impacto' });
  });

  it('opens the Matrix on Ideas, Cambios and Pendientes, an effort read as a size, never as «crítica»', () => {
    for (const key of ['ideaboard', 'changes', 'todos', 'bug-reports']) {
      const def = instantiate(requireTemplate(key), 'es', {}, sequenceIds());
      if (key !== 'bug-reports') expect(viewsOf(def)).toEqual(['matrix']);
      const effort = partOf(def, def.analysis?.effort ?? '');
      expect(effort?.kind).toBe('choice');
      expect(effort?.options.map(({ name }) => name)).toEqual([
        'Pequeño',
        'Mediano',
        'Grande',
        'Enorme',
      ]);
      // The agent can estimate them at any step, and the person correct them.
      expect(def.anytime).toEqual(expect.arrayContaining([def.analysis?.effort]));
    }
    const en = instantiate(requireTemplate('changes'), 'en', {}, sequenceIds());
    expect(partOf(en, en.analysis?.effort ?? '')?.options.map(({ name }) => name)).toEqual([
      'Small',
      'Medium',
      'Large',
      'Huge',
    ]);
  });

  // Code on main promised «Otea rechaza el push de main hasta que lo apruebes» while nothing
  // enforced it (P2S-R3-1): only Otea's pre-push hook refuses a push, so the step says so.
  it('says on Code on main that only the git hook refuses an early push of main', () => {
    const said = {
      en: /Otea's git hook \(otea hook install --git\)/,
      es: /el hook de git de Otea \(otea hook install --git\)/,
    };
    for (const lang of ['en', 'es'] as const) {
      const def = instantiate(requireTemplate('mainline'), lang, {}, sequenceIds());
      const doit = def.steps[1];
      expect(doit?.instructions.take).toMatch(said[lang]);
      expect(doit?.instructions.take).not.toMatch(
        /Otea refuses a push of main until|Otea rechaza el push de main hasta/,
      );
    }
  });

  // P2-F1, P2-F3, P8-F9: the board asked for git push origin main and a diff against origin/main
  // in a repo that has no remote, so no honest handoff existed. It adapts instead of refusing a
  // first local repo: the diff says what to use with no origin, the Push step says nothing is
  // pushed and how to add a remote, and the hash field says what it holds then.
  it('says what Code on main does with no remote, in both languages', () => {
    const said = { en: /no remote/, es: /sin remoto/ };
    for (const lang of ['en', 'es'] as const) {
      const def = instantiate(requireTemplate('mainline'), lang, {}, sequenceIds());
      const land = def.steps.at(-1);
      expect(land?.instructions.take).toMatch(said[lang]);
      expect(land?.instructions.take).toMatch(/git remote add origin <url>/);
      const parts = Object.values(def.parts);
      expect(parts.find(({ kind }) => kind === 'code')?.hint).toMatch(said[lang]);
      expect(parts.find(({ key }) => key === 'commit')?.hint).toMatch(said[lang]);
    }
  });

  // Field study 5, V7: on a repo with no remote the worker asked «¿la actualizo?» after 9 of 10
  // approvals. The Land step says the approval is the yes, and what landing is with no remote.
  it('says in the Land step that approving is the yes, and what landing is with no remote', () => {
    const said = {
      en: [/never ask whether to/, /no remote/, /otea land sync/],
      es: [/nunca preguntes si hacerlo/, /sin remoto/i, /otea land sync/],
    };
    for (const key of ['changes', 'bug-reports', 'design'] as const) {
      for (const lang of ['en', 'es'] as const) {
        const def = instantiate(requireTemplate(key), lang, {}, sequenceIds());
        const land = def.steps.find(({ name }) => name === (lang === 'en' ? 'Land' : 'Integrar'));
        for (const pattern of said[lang]) expect(land?.instructions.take).toMatch(pattern);
        // One guarded way into the person's checkout: otea land sync, never a merge by the worker.
        expect(land?.instructions.take).not.toContain('--ff-only');
      }
    }
  });

  // P8-F1: the commit field the guard names is checked by a handoff; boards keep naming it.
  it('names the commit field of Code on main, so a handoff checks it', () => {
    const def = instantiate(requireTemplate('mainline'), 'en', {}, sequenceIds());
    const branch = guardedBranch(def);
    const commit = branch?.guard.commit ? def.parts[branch.guard.commit] : undefined;
    // Not «Commit pushed»: a repo with no remote pushes nothing (D-f432cd).
    expect(commit?.name).toBe('Commit on main');
    expect(branch?.guard.base).toBe('main');
  });

  // Rama had to be typed «main» on every item of Code on main (P2S-R3-10): it starts there.
  it('starts every item of Code on main on main, a board that works straight on its base', () => {
    const def = instantiate(requireTemplate('mainline'), 'es', {}, sequenceIds());
    expect(guardedBranch(def)?.initial).toBe('main');
    expect(workedBase(def)).toBe('main');
    expect(workedBase(instantiate(requireTemplate('changes'), 'es', {}, sequenceIds()))).toBe(
      undefined,
    );
  });

  it('speaks the language asked for', () => {
    const es = instantiate(requireTemplate('bugs'), 'es', {}, sequenceIds());
    const en = instantiate(requireTemplate('bugs'), 'en', {}, sequenceIds());
    expect([es.name, es.item, es.steps.map(({ name }) => name)]).toEqual([
      'Bugs',
      'Bug',
      ['Refinar', 'Arreglar'],
    ]);
    expect([en.name, en.item, en.steps.map(({ name }) => name)]).toEqual([
      'Bugs',
      'Bug',
      ['Refine', 'Fix'],
    ]);
    expect(es.title).toBe('Título');
    expect(en.title).toBe('Title');
  });

  it('takes the name and item name given, and fresh ids every time', () => {
    const one = instantiate(requireTemplate('design'), 'es', {
      name: 'Criaturas del pantano',
      item: 'Bicho',
    });
    const two = instantiate(requireTemplate('design'), 'es', {});
    expect([one.name, one.item]).toEqual(['Criaturas del pantano', 'Bicho']);
    expect(one.steps[0]?.id).not.toBe(two.steps[0]?.id);
  });

  it('describes a template for the home: its words and a definition to draw its route', () => {
    const view = templateView(requireTemplate('tasks'), 'es');
    expect(view.key).toBe('tasks');
    expect(view.name).toBe('Tareas simples');
    expect(view.description).toBe('Un solo paso: un agente lo hace y tú lo revisas.');
    expect(view.definition.steps.map(({ name }) => name)).toEqual(['Hacerlo']);
  });
});

describe('blankBoard', () => {
  it('already works: one step any agent does and you review', () => {
    const def = blankBoard('es', { name: 'Criaturas', item: 'Criatura' }, sequenceIds());
    expect(def.steps).toEqual([
      expect.objectContaining({ name: 'Hacerlo', doer: 'any', reviewer: 'you', hand: [] }),
    ]);
    expect(def.title).toBe('Título');
    expect(problemsOf(def, {})).toEqual([]);
    expect(blankBoard('en', { name: 'Creatures' }).item).toBe('Item');
  });
});

describe('requestsBoard', () => {
  it('is the project board for loose requests, with what you need and what was done', () => {
    const es = requestsBoard('es', sequenceIds());
    expect(es.name).toBe('Pedidos');
    expect(es.item).toBe('Pedido');
    expect(Object.values(es.parts).map(({ name }) => name)).toEqual(['Qué necesitas', 'Qué hice']);
    expect(requestsBoard('en').name).toBe('Requests');
  });

  // A code change done on a Request would close Done with nothing merged (P8-R2-6).
  it('sends a code change a board lands to that board', () => {
    const take = requestsBoard('en').steps[0]?.instructions.take ?? '';
    expect(take).toContain('is not done here');
    expect(take).toContain('otea create --collection "<board>"');
  });
});

describe('the Research template', () => {
  it('speaks of any project, not of a game', () => {
    for (const lang of ['en', 'es'] as const) {
      const def = instantiate(requireTemplate('research'), lang, {});
      const words = JSON.stringify([def.about, def.samples, def.steps.map((s) => s.instructions)]);
      expect(words).not.toMatch(/engine|wolves|saved game|motor|lobos|partida/i);
    }
  });
});

describe('the official catalogue', () => {
  // Every way the item page draws evidence must be offered by at least one template a person can
  // pick, or the catalogue never shows what the detail view can do.
  it('uses every evidence kind and every way of showing it', () => {
    const official = TEMPLATES.filter(({ key }) => LISTED_KEYS.includes(key)).concat(
      TEMPLATE_SETS.flatMap(({ boards }) => boards.map(requireTemplate)),
    );
    const used = new Set(
      official.flatMap(({ parts }) =>
        parts.flatMap(({ kind, show }) => {
          const shows = EVIDENCE_SHOWS[kind as keyof typeof EVIDENCE_SHOWS];
          return shows ? [`${kind}:${show ?? shows[0]}`] : [kind];
        }),
      ),
    );
    const wanted = EVIDENCE_KINDS.flatMap((kind) => {
      const shows = EVIDENCE_SHOWS[kind];
      return shows ? shows.map((show) => `${kind}:${show}`) : [kind];
    });
    expect(wanted.filter((kind) => !used.has(kind))).toEqual([]);
  });
});

describe('templates that fit the work', () => {
  // What a step hands in, by the part's name, with the value of the part that makes it required.
  const handOf = (key: string, step: string) => {
    const def = instantiate(requireTemplate(key), 'es', {}, sequenceIds());
    const found = def.steps.find(({ name }) => name === step);
    return (found?.hand ?? []).map(({ ref, req, fresh, when }) => {
      const cond = when ? partOf(def, when.part) : undefined;
      const value = cond?.options.find(({ id }) => id === when?.value)?.name ?? when?.value;
      return [partOf(def, ref)?.name, req, fresh, cond ? `${cond.name}=${value}` : undefined];
    });
  };

  // Field study: Go live read «on the channel chosen in <empty>» when the optional Channel was left
  // empty, so the Write step now holds the handoff until the channel is chosen.
  it.each(['en', 'es'] as const)(
    'holds the Content draft until its channel is chosen, so Go live never reads an empty one (%s)',
    (lang) => {
      const def = instantiate(requireTemplate('content'), lang, {}, sequenceIds());
      const write = def.steps.find(({ key }) => key === 'sdraft');
      const draft = Object.values(def.parts).find(({ name }) => /^(Draft|Borrador)$/.test(name));
      const channel = Object.values(def.parts).find(({ name }) => /^(Channel|Canal)$/.test(name));
      if (!write || !draft || !channel) throw new Error('the Content board lost a step or a part');
      const note = 'cut nothing';
      const blank = handoffCheck(def, write.id, {
        fields: { [draft.id]: 'text' },
        evidence: [],
        note,
      });
      const chosen = handoffCheck(def, write.id, {
        fields: { [draft.id]: 'text', [channel.id]: channel.options[0]?.id },
        evidence: [],
        note,
      });

      expect(blank.missing.map(({ name }) => name)).toEqual([channel.name]);
      expect(chosen.ok).toBe(true);
    },
  );

  it('offers a board for work that is not code: no branch, no diff, no tests', () => {
    expect(LISTED_KEYS[0]).toBe('todos');
    const def = instantiate(requireTemplate('todos'), 'es', {}, sequenceIds());
    expect([def.name, def.item]).toEqual(['Pendientes', 'Pendiente']);
    expect(Object.values(def.parts).map(({ kind }) => kind)).not.toEqual(
      expect.arrayContaining(['branch']),
    );
    for (const kind of ['branch', 'code', 'log', 'test'])
      expect(Object.values(def.parts).some((part) => part.kind === kind)).toBe(false);
    expect(handOf('todos', 'Hacerlo')[0]).toEqual(['Lo que hice', 'always', false, undefined]);
  });

  // P4-R3-6: the board said «Cosas que la persona le encarga a un agente» though it holds the
  // person's own chores too, and Studio read «En Lo haces tú, lo haces tú».
  it('says the person’s own to-dos are on the board too, in a step named apart from who does it', () => {
    const es = instantiate(requireTemplate('todos'), 'es', {}, sequenceIds());
    const en = instantiate(requireTemplate('todos'), 'en', {}, sequenceIds());
    expect(es.steps.map(({ name }) => name)).toEqual(['Tu parte', 'Hacerlo']);
    expect(en.steps.map(({ name }) => name)).toEqual(['Your part', 'Do it']);
    expect(es.about).toContain('lo que haces tú');
    expect(es.about).not.toContain('Cosas que la persona le encarga a un agente');
    expect(en.about).toContain('what you do yourself');
    // Short enough for the board's page to show it under the name (StudioDek, 280 at most).
    for (const def of [es, en]) expect(def.about.length).toBeLessThanOrEqual(280);
  });

  // P4-R2-12: the person's own chores (taking photos, a call) have a path that is theirs, and no
  // agent is offered them.
  it('keeps a to-do the person does themselves in a step of theirs, never an agent', () => {
    const def = instantiate(requireTemplate('todos'), 'es', {}, sequenceIds());
    const step = (name: string) => def.steps.find((s) => s.name === name);
    const mine = Object.values(def.parts).find(({ name }) => name === 'Lo hago yo');
    const own = step('Tu parte');
    const doIt = step('Hacerlo');
    expect(mine?.kind).toBe('yesno');
    expect(mine?.initial).toBe('no');
    expect(def.form.map(({ ref }) => ref)).toContain(mine?.id);
    expect([own?.doer, own?.reviewer]).toEqual(['you', 'none']);
    expect(mayTake(def, own?.id ?? '')).toBe(false);
    const facts = (fields: Record<string, unknown>) => ({ fields, evidence: [] });
    // Asked of an agent, it starts at Hacerlo, as before; the person's own stays with them.
    expect(initialPosition(def, facts({ [mine?.id ?? '']: 'no' })).position).toEqual({
      step: doIt?.id,
      phase: 'doing',
    });
    expect(initialPosition(def, facts({ [mine?.id ?? '']: 'yes' })).position).toEqual({
      step: own?.id,
      phase: 'doing',
    });
    // The person closes it from there, and only once it is no longer theirs passes it to an agent
    // (P4-R3-1); an agent that finds the to-do is the person's takes it back there, with a
    // reason, instead of asking.
    expect(waysOf(def, own?.id ?? '', facts({ [mine?.id ?? '']: 'yes' }))).toEqual([DONE]);
    expect(waysOf(def, own?.id ?? '', facts({ [mine?.id ?? '']: 'no' }))).toEqual([doIt?.id, DONE]);
    expect(backWaysOf(def, doIt?.id ?? '')).toEqual([own?.id]);
    // Taken back, it is made theirs first, so it leads to Hecho there too.
    expect(doIt?.instructions.take).toContain(`otea update <id> --field "@[${mine?.id}]=yes"`);
  });

  it('asks Diseño visual for its branch and diff once, and only for a piece in the repository', () => {
    const create = handOf('design', 'Crear');
    expect(create).toContainEqual(['Rama', 'when', false, 'En el repositorio=yes']);
    expect(create).toContainEqual(['Cambios', 'when', false, 'En el repositorio=yes']);
    expect(create).toContainEqual(['Imágenes', 'always', true, undefined]);
    expect(handOf('design', 'Integrar')).toContainEqual([
      'Commit en main',
      'when',
      false,
      'En el repositorio=yes',
    ]);
    const def = instantiate(requireTemplate('design'), 'es', {}, sequenceIds());
    expect(Object.values(def.parts).find(({ name }) => name === 'Imágenes')?.show).toBe('gallery');
    // P5-R2-12: a standalone image is the common case; Rama and Cambios are asked only when the
    // person says the piece is in the repository.
    expect(Object.values(def.parts).find(({ name }) => name === 'En el repositorio')?.initial).toBe(
      'no',
    );
  });
});

// D-a9f8d4 (final study, u6): a Bugs board in a repo with no remote showed Done and «merged in Land»
// while the local main never got the commit: the board's branch guard named no base and no commit
// field, so the hash its Land step takes was never checked against the base nor brought to it.
// A board whose Land step records the commit that landed says where it lands and where it writes it.
describe('a board that lands code', () => {
  const landing = TEMPLATES.flatMap((template) =>
    template.parts.flatMap((part) =>
      part.guard?.push.some((step) => /^s?land$/.test(step)) ? [[template.key, part] as const] : [],
    ),
  );

  it('names the base it lands on and the field holding the commit', () => {
    expect(landing.length).toBeGreaterThan(0);
    for (const [key, part] of landing) {
      expect({ key, base: part.guard?.base, commit: part.guard?.commit }).toEqual({
        key,
        base: 'main',
        commit: expect.any(String),
      });
    }
  });
});

describe('LISTED_KEYS', () => {
  it('holds the keys Studio offers, in its order', () => {
    expect(LISTED_KEYS).toEqual(listedTemplates('en').map(({ key }) => key));
  });
});
