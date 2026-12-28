import { afterEach, describe, expect, it } from 'vitest';
import type { ProjectStarting } from '../../../../src/server/projects.ts';
import { agent, ago, item, moved, NOW } from '../../derive/fixtures.ts';
import { setLanguage } from '../../i18n/i18n.ts';
import type { PendingEntry } from '../../pending.ts';
import { renderIn, testApp } from '../../shell/test-app.ts';
import type { ProjectOverview, WaitingItem } from '../../types.ts';
import { AllTocaView } from './AllTocaView.tsx';
import { listed, quietNames, totalWaiting, turnOf } from './model.ts';

// Te toca of every project (B69): the sections, words and number of each project's own Te toca.

afterEach(() => setLanguage('en'));

const waiting = (
  id: string,
  waitsAs: NonNullable<WaitingItem['waitsAs']>,
  since: string,
  over: Partial<WaitingItem> = {},
): WaitingItem => ({
  ...item({
    id,
    title: `Title of ${id}`,
    turn: waitsAs === 'stuck' ? 'agent' : 'human',
    // As a board names them: a step handed in for review, or one of your own being done.
    state: waitsAs === 'review' ? 'do__review' : 'do',
  }),
  ...(waitsAs === 'question'
    ? { asks: { question: 1, by: 'quill', text: 'Which one?', at: since } }
    : {}),
  waitsAs,
  since,
  onBoard: true,
  moves: [],
  ...over,
});

const project = (id: string, over: Partial<ProjectOverview> = {}): ProjectOverview => ({
  id,
  name: id[0]?.toUpperCase() + id.slice(1),
  storage: 'common',
  current: false,
  paths: [],
  waiting: [],
  asking: [],
  withAgents: 0,
  open: 0,
  ...over,
});

const note: PendingEntry = {
  kind: 'note',
  ref: 'B-1',
  title: 'Which colour?',
  since: ago(10),
  by: 'refiner',
};

describe('the order and number of the projects', () => {
  const shop = project('shop', { waiting: [waiting('PED-1', 'review', ago(500))] });
  const game = project('game', {
    waiting: [waiting('PED-1', 'review', ago(5)), waiting('PED-2', 'question', ago(20))],
    asking: [note],
  });
  const blog = project('blog');
  const gone = project('gone', { unavailable: 'missing' });
  const turnsOf = (all: ProjectOverview[]) => all.map((each) => turnOf(each, NOW));
  const turns = turnsOf([shop, game, blog, gone]);

  it('counts what Te toca counts and orders its sections as it does', () => {
    expect(totalWaiting(turns)).toBe(4);
    expect(turnOf(game, NOW).sections.map((s) => [s.section, s.rows.length])).toEqual([
      ['preguntas', 2],
      ['revisiones', 1],
    ]);
    // The same id in two projects is two rows.
    const keys = turns.flatMap((t) => t.sections.flatMap((s) => s.rows.map((r) => r.key)));
    expect(new Set(keys).size).toBe(keys.length);
  });

  // With no `otea ask`, the project's Te toca still reads a handoff that ends in «?» as a question.
  it('puts a row in the section that project’s Te toca puts it', () => {
    const asked = waiting('PED-3', 'review', ago(5), {
      moves: [moved('PED-3', 'do__review', agent('quill'), { reason: '¿Lo publico?' })],
    } as Partial<WaitingItem>);
    const turn = turnOf(project('shop', { waiting: [asked] }), NOW);
    expect(turn.sections.map((each) => each.section)).toEqual(['preguntas']);
  });

  it('lists first the project that holds an agent up, keeps that order while you look', () => {
    const shown = listed(turns, []);
    expect(shown.map((t) => t.project.id)).toEqual(['game', 'shop', 'gone']);
    expect(quietNames(turns, shown)).toEqual(['Blog']);
    // The question answered, the game now waits less than the shop: it does not move under the eye.
    const after = [shop, project('game', { waiting: [waiting('PED-1', 'review', ago(5))] }), blog];
    expect(
      listed(
        turnsOf(after),
        shown.map((t) => t.project.id),
      ).map((t) => t.project.id),
    ).toEqual(['game', 'shop']);
  });
});

describe('the view', () => {
  const render = (projects: ProjectOverview[], over: Parameters<typeof testApp>[0] = {}) =>
    renderIn(
      testApp({ projects, route: { view: 'projects' }, now: NOW, ...over }),
      <AllTocaView />,
    );

  it('opens the first project with Te toca’s words and folds the others to their counts', () => {
    setLanguage('es');
    const html = render([
      project('shop', {
        waiting: [waiting('PED-7', 'review', ago(30)), waiting('PED-8', 'step', ago(90))],
      }),
      project('game', {
        waiting: [
          waiting('PED-1', 'question', ago(3), {
            asks: { question: 1, by: 'quill', text: '¿Verde o azul?', at: ago(3) },
          }),
        ],
      }),
      project('blog', { withAgents: 1, open: 1 }),
    ]);
    expect(html).toContain('Te toca, en todos los proyectos');
    expect(html).toContain('3 cosas en 2 proyectos.');
    // The game holds an agent up: it is first, and open, with its question in the row.
    expect(html).toContain('Preguntas para ti');
    expect(html).toContain('¿Verde o azul?');
    expect(html).toContain('pregunta <b>quill</b>');
    expect(html).toContain('class="all-ask"');
    // The shop is folded: how many of each and since when the oldest waits, no rows.
    expect(html).toContain('1 para revisar · 1 paso tuyo · lo más antiguo, hace 2 h');
    expect(html).not.toContain('Title of PED-7');
    expect(html).toContain('Sin nada que te toque: Blog.');
  });

  it('says a stuck one is stuck and a project that cannot be read, never as nothing', () => {
    setLanguage('es');
    const html = render([
      project('shop', {
        waiting: [
          waiting('PED-7', 'stuck', ago(30), {
            expiredLease: { holder: 'quill', expiresAt: ago(30), gone: true },
          }),
        ],
      }),
      project('gone', { unavailable: 'damaged' }),
    ]);
    expect(html).toContain('Retomar o reasignar');
    expect(html).toContain('no lo tiene nadie');
    expect(html).toContain(
      'Gone: no se pudieron leer sus ítems. El archivo de sus datos está dañado.',
    );
    expect(html).toContain('No se pudo leer Gone.');
    expect(html).not.toContain('Sin nada que te toque');
  });

  it('names the item an assistant’s question is about, here and in another project', () => {
    setLanguage('es');
    const about = (id: string, aboutTitle: string) => ({
      kind: 'assistant' as const,
      ref: '23',
      about: id,
      aboutTitle,
      title: 'Shall I?',
      text: 'Shall I?',
      since: ago(30),
    });
    // Each alone, so it is the one that stands open.
    const away = render([project('game', { asking: [about('CAM-3', 'Turtle')] })]);
    const here = render([project('shop', { current: true, asking: [about('PED-9', 'Lantern')] })]);
    expect(away).toContain('>CAM-3<');
    expect(away).toContain('› Turtle');
    expect(here).toContain('>PED-9<');
    expect(here).toContain('› Lantern');
  });

  it('says who takes a board with no agent as that project’s Te toca says it', () => {
    setLanguage('es');
    const board: PendingEntry = {
      kind: 'worker',
      ref: 'Levels',
      title: 'Levels',
      since: ago(4),
      items: ['PEN-1'],
    };
    const agents = { mode: 'yes' as const, max: null };
    const mine = render([
      project('game', { asking: [board], starting: { assistant: null, agents } }),
    ]);
    expect(mine).toContain('Abre una sesión<small>es tu turno</small>');
    const theirs = render([
      project('game', {
        asking: [board],
        starting: {
          assistant: { agent: 'sol', state: 'listening', since: ago(1) },
          link: { mode: 'manual' },
          agents,
        } as unknown as ProjectStarting,
      }),
    ]);
    expect(theirs).toContain('Tu asistente lo atiende');
    expect(theirs).toContain('no tienes que pegar nada');
    expect(theirs).not.toContain('<small>es tu turno</small>');
  });

  it('says how many notices of agents you did not start a project holds, in no number', () => {
    setLanguage('es');
    const html = render([project('game'), project('blog', { strangers: 2 })]);
    expect(html).toContain('href="/p/blog/#/"');
    expect(html).toContain('Blog: 2 avisos de agentes que no lanzaste');
    expect(html).toContain('Nada te toca en ningún proyecto.');
  });

  it('lists what is no item with its project’s words, never another project’s command', () => {
    setLanguage('es');
    const html = render([
      project('game', {
        asking: [
          {
            kind: 'permission',
            ref: '4',
            title: 'rm -rf build',
            since: ago(2),
            text: 'rm -rf build',
          },
          // Its line from the server is the one `otea pending` prints for an agent.
          {
            kind: 'worker',
            ref: 'Levels',
            title: 'Levels',
            since: ago(4),
            items: ['PEN-1'],
            text: 'no worker is connected: paste the worker text (otea prompt --role worker)',
          },
          {
            kind: 'assistant',
            ref: '23',
            about: 'CAM-3',
            title: 'Shall I?',
            since: ago(30),
            by: 'claude-a',
            text: 'Shall I hand them on?\n\nYour answers were saved.',
            aboutClosed: 'done',
          },
        ],
      }),
    ]);
    expect(html).toContain('Tu asistente te pide permiso');
    expect(html).not.toContain('rm -rf');
    expect(html).toContain('Levels: 1 ítem espera y no hay');
    expect(html).not.toContain('otea prompt');
    expect(html.indexOf('Shall I hand them on?')).toBeLessThan(
      html.indexOf('Your answers were saved'),
    );
    expect(html).toContain('CAM-3 ya está hecho');
  });
});
