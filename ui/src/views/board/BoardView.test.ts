import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sequenceIds } from '../../../../src/core/board/ids.ts';
import { instantiate, requireTemplate } from '../../../../src/core/board/templates.ts';
import { type App, AppTestProvider } from '../../app/context.tsx';
import { agent, inMinutes, item, moved, NOW, officialType } from '../../derive/fixtures.ts';
import { setLanguage } from '../../i18n/i18n.ts';
import type { CollectionView, Item, ViewSpec } from '../../types.ts';
import { BoardView } from './BoardView.tsx';
import type { StudioBoard } from './studio-board.tsx';

// The board Studio shapes is read with a fetch the server render never makes; a test hands it in.
const studied = vi.hoisted(() => ({ board: null as StudioBoard | null }));
vi.mock('./studio-board.tsx', async (actual) => ({
  ...(await actual<typeof import('./studio-board.tsx')>()),
  useStudioBoard: () => studied.board,
}));

const bug = officialType('bug-triage');
const errores = (kind: ViewSpec['kind']): CollectionView => ({
  name: 'Errores',
  prefix: 'ERR',
  preset: 'bug-triage',
  icon: 'bug',
  types: [bug],
  view: { kind, groupBy: 'turn', columns: ['id', 'title', 'state', 'severity', 'who', 'age'] },
});

const seed: Item[] = [
  item({ id: 'ERR-1', title: 'La niebla parpadea', state: 'verify', fields: { severity: 'high' } }),
  item({
    id: 'ERR-2',
    title: 'El barro salpica',
    state: 'fixing',
    turn: 'agent',
    lease: { holder: 'mender', expiresAt: inMinutes(50) },
  }),
  item({
    id: 'ERR-3',
    title: 'Polen en el menú',
    state: 'rejected',
    turn: 'none',
    closes: 'discarded',
  }),
];

const render = (kind: ViewSpec['kind'], all: Item[] = seed, phone = false, canWrite = true) => {
  const col = errores(kind);
  const value = {
    all,
    now: NOW,
    feed: [moved('ERR-1', 'verify', agent('mender'))],
    collectionOf: (name: string) => (name === 'Errores' ? col : undefined),
    route: { view: 'board', board: 'Errores' },
    project: { id: 'p', name: 'Hollowmere', icon: null },
    phone,
    session: { canWrite, canConfigure: true, canManageDevices: true },
  } as unknown as App;
  const props = { value } as Parameters<typeof AppTestProvider>[0];
  return renderToStaticMarkup(
    createElement(AppTestProvider, props, createElement(BoardView, { board: 'Errores' })),
  );
};

beforeEach(() => setLanguage('es'));
afterEach(() => {
  setLanguage('en');
  studied.board = null;
});

describe('a board', () => {
  // Pilot 1 (a1): with an item open beside the list the words of these controls are not drawn (the
  // list is narrow), and each was a button with a name of nothing. The name never depends on them.
  it('names each view tab and each tool, whether or not its words are drawn', () => {
    const html = render('list');
    const buttons = [...html.matchAll(/<button\b[^>]*>/g)].map(([tag]) => tag);
    const named = (word: string) =>
      buttons.find(
        (tag) => tag.includes(`aria-label="${word}`) || tag.includes(`aria-label="${word}"`),
      );
    for (const word of ['Pasos', 'Lista', 'Tabla']) {
      expect(named(word), word).toMatch(/role="tab"/);
    }
    expect(named('Filtrar'), 'filter').toMatch(/aria-haspopup="menu"/);
    expect(named('Agrupar'), 'group').toMatch(/aria-haspopup="menu"/);
    expect(named('Nuevo ítem'), 'new').toBeDefined();
  });

  it('heads with its kicker, its name, the preset dek and the steps strip', () => {
    const html = render('list');
    expect(html).toContain('<b>Tablero</b>');
    expect(html).toContain('Hollowmere');
    expect(html).toContain('<h1 class="display" data-leaf="">Errores</h1>');
    expect(html).toContain('Los errores, del primer aviso al arreglo.');
    expect(html).toMatch(/class="steps".*Reportado.*Aceptado.*En arreglo.*A verificar.*Hecho/);
    expect(html).toMatch(/<span class="you">A verificar <span class="n sn">/);
  });

  it('offers Pasos, Lista and Tabla, the count and Nuevo ítem', () => {
    const html = render('list');
    expect(html.match(/role="tab"/g)).toHaveLength(3);
    expect(html).toContain('Pasos');
    expect(html).toContain('3 ítems');
    expect(html).toContain('Nuevo ítem');
  });

  it('lists Lista grouped by step, each row on its lane with its id, step and who', () => {
    const html = render('list');
    expect(html).toContain('data-list="board"');
    // ERR-3 was discarded: it is listed as that, never under «Hecho» (D-db4167).
    expect(html).toMatch(
      /<h2[^>]*>En arreglo<\/h2>.*ERR-2.*<h2[^>]*>A verificar<\/h2>.*ERR-1.*<h2[^>]*>Descartado<\/h2>.*ERR-3/,
    );
    expect(html).not.toMatch(/<h2[^>]*>Hecho<\/h2>/);
    expect(html).toMatch(/data-k="ERR-1" data-h="you" data-look="yours"/);
    expect(html).toContain('<span class="stp you">A verificar</span>');
    expect(html).toContain('class="svb s3"');
  });

  it('lays Pasos out in columns with cards, the closed work in Hecho', () => {
    const html = render('board');
    expect(html).toContain('class="cols"');
    expect(html).toMatch(/<h3>En arreglo<\/h3>.*data-k="ERR-2"/);
    expect(html).toMatch(/<h3>Hecho<\/h3>.*data-k="ERR-3".*<i>descartado<\/i>/);
    expect(html).toContain('data-s="ERR-1:edge"');
  });

  // P7 run 2: a set-aside item read «en cola» on its Pasos card, though Lista, Te toca and its page
  // say who set it aside. Every view of the board reads the same setAside the server sends.
  it('says on a Pasos card who set an item aside, never that it is queued', () => {
    const queued = item({
      id: 'ERR-5',
      title: 'La lluvia no moja',
      state: 'fixing',
      turn: 'agent',
    });
    const aside: typeof queued = {
      ...queued,
      setAside: { by: 'mender', at: new Date(NOW).toISOString() },
    };
    const pasos = render('board', [aside]);
    expect(pasos).toMatch(/data-k="ERR-5".*apartado por mender/);
    expect(pasos).not.toContain('en cola');
    expect(render('list', [aside])).toContain('apartado por mender');
    // Not set aside, it waits in the queue as before.
    expect(render('board', [queued])).toContain('en cola');
  });

  it('draws Tabla with its sticky head: the lanes, tick-all, sortable heads with carets', () => {
    const html = render('grid');
    expect(html).toContain('class="tabla');
    expect(html).toContain('class="thead"');
    expect(html).toMatch(/class="lab"[^>]*>ítem<\/button>/);
    expect(html).toMatch(/class="lab"[^>]*>paso<\/button><button[^>]*class="car"/);
    expect(html).toContain('data-list="table"');
    expect(html).toMatch(/class="row trow[^"]*" data-k="ERR-1"/);
  });

  it('nests the children on its step under their parent, its progress coloured by whose turn each is', () => {
    const parent = item({
      id: 'ERR-9',
      title: 'El puente de cuerda',
      state: 'accepted',
      turn: 'agent',
      children: { total: 2, open: 2, done: 0, discarded: 0 },
    });
    const kid = (id: string, o: Partial<Item>) =>
      item({ id, relations: [{ kind: 'parent', id: 'ERR-9' }], ...o });
    const html = render('list', [
      parent,
      kid('ERR-10', { state: 'verify' }),
      kid('ERR-11', { state: 'accepted', turn: 'agent' }),
    ]);
    // The child waiting for you on another step still colours the parent's progress.
    expect(html).toContain('<span class="prog"><i class="you"></i><i class="ag"></i></span>');
    // Each part after the id keeps its dot with it, so a wrapped line never ends on one.
    expect(html).toContain('<span class="mpt"><span class="sep">·</span><span class="prog">');
    expect(html).toContain(
      '<span class="mpt"><span class="sep">·</span><span class="stp you">A verificar</span></span>',
    );
    expect(html).toContain('2 de 2 partes sin terminar');
    expect(html).toMatch(/data-k="ERR-9".*class="row child" data-k="ERR-11"/);
    // The child on another step sits in that step's group, not under its parent.
    expect(html).toMatch(/data-k="sec:verify".*class="row" data-k="ERR-10"/);
    expect(html).toContain('aria-expanded="true"');
  });

  it('shows the empty board with Nuevo ítem en Errores and Conectar un agente', () => {
    const html = render('list', []);
    expect(html).toContain('Todavía no hay ítems en Errores.');
    expect(html).toContain('Nuevo ítem en Errores');
    expect(html).toContain('Conectar un agente');
  });
});

describe('a board Studio shapes', () => {
  const shaped = (): StudioBoard => ({
    id: 'b1',
    version: 1,
    changed: false,
    live: instantiate(
      requireTemplate('bugs'),
      'es',
      { name: 'Errores', item: 'Bug' },
      sequenceIds(),
    ),
  });

  it('offers one way to create, an action and not a step name: Crear bug in its head, no Nuevo ítem in the toolbar', () => {
    studied.board = shaped();
    const html = render('list');
    expect(html).toContain('Crear bug');
    expect(html).not.toContain('Crear · Bug');
    expect(html).not.toContain('Nuevo ítem');
    expect(html).not.toContain('newb');
  });

  it('keeps Nuevo ítem out for whoever may not write, as the head does', () => {
    studied.board = shaped();
    const html = render('list', seed, false, false);
    expect(html).not.toContain('Crear bug');
    expect(html).not.toContain('newb');
  });
});

describe('a board on the phone (mobile mock 4)', () => {
  it('is read in Lista only: no view switch, no Agrupar or Filtrar, nothing to create', () => {
    for (const kind of ['list', 'board', 'grid'] as const) {
      const html = render(kind, seed, true);
      expect(html, kind).not.toContain('role="tab"');
      expect(html, kind).not.toContain('class="tools"');
      expect(html, kind).not.toContain('class="cols"');
      expect(html, kind).not.toContain('class="tabla');
      expect(html, kind).not.toContain('Nuevo ítem');
      expect(html, kind).toContain('data-list="board"');
    }
  });

  it('filters by step with chips: Todos first and pressed, then each step with its count', () => {
    const html = render('list', seed, true);
    expect(html).toMatch(
      /<fieldset class="stepchips"[^>]*aria-label="Paso"[^>]*>.*Todos <b>3<\/b>.*Reportado <b>0<\/b>.*En arreglo <b>1<\/b>.*A verificar <b>1<\/b>.*Hecho <b>1<\/b>/,
    );
    expect(html).toMatch(/<button type="button" aria-pressed="true">Todos/);
    expect(html.match(/aria-pressed="true"/g)).toHaveLength(1);
  });

  it('says at its foot where a board is edited', () => {
    expect(render('list', seed, true)).toContain(
      'En el teléfono los tableros se leen. Pasos, campos y vistas se editan en el equipo.',
    );
    setLanguage('en');
    expect(render('list', seed, true)).toContain(
      'On the phone, boards are read. Steps, fields and views are edited on the computer.',
    );
    expect(render('list', seed, false)).not.toContain('boards are read');
  });

  it('drops Crear and Editar tablero from a Studio board’s head', () => {
    studied.board = {
      id: 'b1',
      version: 1,
      changed: true,
      live: instantiate(
        requireTemplate('bugs'),
        'es',
        { name: 'Errores', item: 'Bug' },
        sequenceIds(),
      ),
    };
    const html = render('list', seed, true);
    expect(html).not.toContain('Crear bug');
    expect(html).not.toContain('Editar tablero');
    expect(html).not.toContain('bv-acts');
  });
});

describe('a board that is not there', () => {
  const missing = (collectionsReady: boolean) => {
    const value = {
      all: seed,
      now: NOW,
      feed: [],
      collectionsReady,
      collectionOf: () => undefined,
      route: { view: 'board', board: 'NoExiste' },
      project: { id: 'p', name: 'Hollowmere', icon: null },
      phone: false,
    } as unknown as App;
    const props = { value } as Parameters<typeof AppTestProvider>[0];
    return renderToStaticMarkup(
      createElement(AppTestProvider, props, createElement(BoardView, { board: 'NoExiste' })),
    );
  };

  it('says which board was not found and offers the way back to Te toca', () => {
    const html = missing(true);
    expect(html).toContain('<b>Tablero</b>');
    expect(html).toContain('<h1 class="display" data-leaf="">Tablero no encontrado</h1>');
    expect(html).toContain('No hay ningún tablero llamado «NoExiste» en este proyecto.');
    expect(html).toMatch(/<button[^>]*>Ir a Te toca<\/button>/);
  });

  it('speaks English', () => {
    setLanguage('en');
    const html = missing(true);
    expect(html).toContain('Board not found');
    expect(html).toContain('There is no board called “NoExiste” in this project.');
    expect(html).toContain('Go to Your turn');
  });

  it('says nothing while the boards are still loading', () => {
    expect(missing(false)).toBe('<div class="board"></div>');
  });
});
