import { readdirSync, readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { en } from './en.ts';
import { es } from './es.ts';
import { setLanguage, t } from './i18n.ts';

afterEach(() => setLanguage('en'));

// The words one thing goes by, the same wherever it shows, in each language.
describe('the copy says one thing one way', () => {
  it('says a span of hours with its minutes as minutes', () => {
    setLanguage('es');
    expect(t('when.left', { time: t('when.hoursMinutes', { hours: 2, minutes: 59 }) })).toBe(
      'reserva: quedan 2 h 59 min',
    );
    setLanguage('en');
    expect(t('when.hoursMinutes', { hours: 2, minutes: 59 })).toBe('2 h 59 min');
  });

  it('says an attachment in Actividad as the history does, and a handoff with its step', () => {
    setLanguage('es');
    expect(t('event.attached', { file: 'fix.diff' })).toBe('Adjuntó fix.diff');
    expect(t('activity.attached', { file: 'fix.diff', id: 'BUG-1' })).toBe(
      'adjuntó fix.diff a BUG-1',
    );
    expect(t('activity.attachedYou', { file: 'fix.diff', id: 'BUG-1' })).toBe(
      'Adjuntaste fix.diff a BUG-1',
    );
    expect(t('activity.handed', { id: 'BUG-1', state: 'Triar' })).toBe('te pasó BUG-1 en Triar');
    setLanguage('en');
    expect(t('activity.attached', { file: 'fix.diff', id: 'BUG-1' })).toBe(
      'attached fix.diff to BUG-1',
    );
    expect(t('activity.attachedYou', { file: 'fix.diff', id: 'BUG-1' })).toBe(
      'You attached fix.diff to BUG-1',
    );
    expect(t('activity.handed', { id: 'BUG-1', state: 'Triage' })).toBe(
      'handed you BUG-1 in Triage',
    );
  });

  it('names who handed an item over the same way in Te toca and in Proyectos', () => {
    setLanguage('en');
    expect(t('projects.sub.hands', { agent: 'kiln' })).toBe(t('toca.sub.hands', { agent: 'kiln' }));
    expect(t('toca.sub.hands', { agent: 'kiln' })).toBe('handed over by kiln');
    setLanguage('es');
    expect(t('projects.sub.hands', { agent: 'kiln' })).toBe(t('toca.sub.hands', { agent: 'kiln' }));
  });

  // The phone said «en el ordenador» (Spain) and Preferencias «en el equipo» (P7-R2-7): one neutral
  // word for the computer Otea runs on.
  it('calls the computer «equipo» in Spanish, never «ordenador»', () => {
    const said = Object.entries(es).filter(([, value]) =>
      JSON.stringify(value).includes('ordenador'),
    );
    expect(said.map(([key]) => key)).toEqual([]);
    setLanguage('es');
    expect(t('phone.desk')).toBe('Studio y Configuración están en el equipo.');
  });

  it('says an empty Atasco plainly', () => {
    setLanguage('es');
    expect(t('toca.dekStuck.none')).toBe('Nada parado: los agentes siguen dando señales.');
    setLanguage('en');
    expect(t('toca.dekStuck.none')).toBe('Nothing stuck: the agents keep checking in.');
  });

  it('writes a published version one way in the editor’s badge, its pair and the home', () => {
    for (const lang of ['es', 'en'] as const) {
      setLanguage(lang);
      const chip = t('bs.editor.chip.live', { v: 3 });
      expect(t('bs.editor.pair.live', { v: 3 })).toBe(chip.toLowerCase());
      expect(t('bs.home.live', { version: 3 })).toBe(chip.toLowerCase());
    }
    setLanguage('es');
    expect(t('bs.editor.pair.live', { v: 3 })).toBe('publicado · v3');
  });

  it('calls the editor’s discard "Descartar cambios", apart from discarding an item', () => {
    setLanguage('es');
    expect(t('bs.editor.discard')).toBe('Descartar cambios');
    expect(t('bs.preview.discard.label')).toBe('Descartar cambios');
    expect(t('bi.drop.ok')).toBe('Descartar');
    setLanguage('en');
    expect(t('bs.editor.discard')).toBe('Discard changes');
    expect(t('bs.preview.discard.label')).toBe('Discard changes');
  });

  it('says what Otea writes into the repos without a forced turn of phrase', () => {
    setLanguage('es');
    expect(t('settings.gate')).toBe('control');
    // Otea writes no harness config any more (P4-R2-8, P7-R2-6).
    const files = { agents: 'AGENTS.md', hook: 'pre-push' };
    expect(t('settings.reposNote', files)).toBe(
      'Otea solo escribe en tus repositorios AGENTS.md, cuando un agente ejecuta otea connect, y el hook pre-push de git, si haces estricto el control. No escribe la configuración de ningún agente.',
    );
    setLanguage('en');
    expect(t('settings.reposNote', files)).toBe(
      "Otea writes only AGENTS.md, when an agent runs otea connect, and git's pre-push hook, if you make the gate hard, into your repos. It writes no agent's config.",
    );
  });
});

// TS-28: the offline copy mixed «tu equipo» and «tu PC». The computer is «tu equipo» (your computer)
// throughout.
describe('the computer, by one name', () => {
  it('never calls it the PC', () => {
    const words = (catalog: object) =>
      Object.values(catalog).flatMap((value) =>
        typeof value === 'string' ? [value] : Object.values(value as object),
      );
    expect(words(es).filter((text) => /\b(tu|el|del) PC\b/.test(text))).toEqual([]);
    expect(words(en).filter((text) => /\b(your|the) PC\b/.test(text))).toEqual([]);
  });
});

// Field study 4 (O): one name per thing for the person. The English desk never speaks Spanish
// (Asistente, Inbox, Your turn), the Spanish desk says «agente» for what works (not «trabajador»),
// «integrar» for landing (not «fusionar»), «subítem» (not «hijo»), «refinando» (not «puliendo»),
// and no lease or git word where a plain one does. «Te toca» is the page, and the Assistant view's panel is
// that same list, named after it. These are the words the product settled on: a change of one is
// a decision, made here.
describe('one name per thing, for the person', () => {
  const texts = (catalog: object) =>
    Object.entries(catalog).map(
      ([key, value]) =>
        [
          key,
          typeof value === 'string' ? value : Object.values(value as object).join(' '),
        ] as const,
    );
  const found = (catalog: object, pattern: RegExp) =>
    texts(catalog)
      .filter(([, text]) => pattern.test(text))
      .map(([key]) => key);

  it('never shows the English desk a Spanish name', () => {
    expect(found(en, /Hablar|Bandeja|Te toca|Te espera|Te esperan/)).toEqual([]);
  });

  // The conversation view is called Asistente / Assistant. «Hablar» and «Talk» were its old names:
  // no screen word, in either language, calls it that any more (the keys keep their old prefix).
  it('never calls the assistant view Hablar or Talk, in either language', () => {
    expect(found(en, /\b(Hablar|Talk)\b/)).toEqual([]);
    expect(found(es, /\b(Hablar|Talk)\b/)).toEqual([]);
    expect(en['hablar.nav']).toBe('Assistant');
    expect(es['hablar.nav']).toBe('Asistente');
    expect(en['hablar.display']).toBe(en['hablar.nav']);
    expect(es['hablar.display']).toBe(es['hablar.nav']);
  });

  it('says agent, integrar, subítem and refinando in Spanish, and no lease or relay jargon', () => {
    expect(found(es, /trabajador/i)).toEqual([]);
    expect(found(es, /fusionad|sin fusionar|se fusion/i)).toEqual([]);
    expect(found(es, /\bhijos?\b|\bpadre\b/i)).toEqual([]);
    expect(found(es, /puliend|relayad|reserva venc|venció|sin nadie|nadie escucha/i)).toEqual([]);
  });

  // The Spanish docs say the same words as the desk: the bans above, and «equipo» (the desk never
  // says «computadora»). A parent and a child of an item are «ítem principal» and «subítem».
  it('keeps the Spanish docs to the same words', () => {
    const docs = new URL('../../../docs/', import.meta.url);
    const pages = readdirSync(docs).filter((name) => name.endsWith('.es.md'));
    expect(pages.length).toBeGreaterThan(5);
    const banned = [
      /trabajador/i,
      /fusionad|sin fusionar|se fusion/i,
      /relayad|reserva venc|reserva que venc|venció|vencid|sin nadie|nadie escucha|puliend/i,
      /choque|computadora|reclamo|relevo/i,
    ];
    for (const name of pages) {
      const markdown = readFileSync(new URL(name, docs), 'utf8');
      for (const pattern of banned) expect(markdown.match(pattern)?.[0], name).toBeUndefined();
    }
    const relations = readFileSync(new URL('relations.es.md', docs), 'utf8');
    expect(relations.match(/\bhijos?\b|\bpadres?\b/i)?.[0]).toBeUndefined();
  });

  it('calls the pinned panel of Hablar by the name of the Te toca page', () => {
    setLanguage('es');
    expect(t('hablar.te.title')).toBe('Te toca ahora');
    expect(t('hablar.te.title').startsWith(t('toca.title'))).toBe(true);
    setLanguage('en');
    expect(t('hablar.te.title')).toBe('Your turn now');
    expect(t('hablar.te.title').startsWith(t('toca.title'))).toBe(true);
  });

  // R2 (field study 4, design): the list of what is the person's to do had three names: the page
  // and Hablar's panel said Te toca, the all-projects page and the board's section said Te espera
  // / Waiting for you. It is one list; every name for it is in the family of «Te toca» / «Your
  // turn», in the page, the board's section, the move's receipt and the rail.
  it('names the list of what is yours the same on every surface, in both languages', () => {
    const names = [
      'projects.display',
      'projects.waiting',
      'section.human',
      'move.leaves',
      'move.comes',
      'rail.waiting',
      'shell.allProjectsLine',
    ] as const;
    for (const [lang, family] of [
      ['es', /Te toca|te toca/],
      ['en', /Your turn|your turn/],
    ] as const) {
      setLanguage(lang);
      for (const key of names) {
        expect(t(key), `${lang} ${key}`).toMatch(family);
        expect(t(key), `${lang} ${key}`).not.toMatch(/te esperan?\b|waiting for you/i);
      }
    }
  });

  it('says what to do next after an error, in both languages', () => {
    for (const lang of ['es', 'en'] as const) {
      setLanguage(lang);
      for (const key of ['hablar.failed', 'hablar.kind.failed', 'bandeja.failed'] as const) {
        expect(t(key, { message: 'x' }), `${lang} ${key}`).toMatch(/Inténtalo de nuevo|Try again/);
      }
      expect(t('hablar.readOnly')).toMatch(/otea open/);
    }
  });
});
