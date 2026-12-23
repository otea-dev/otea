// @vitest-environment happy-dom
import { act, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PhoneBoard, PhoneReview } from '../../../src/app/phone-board.ts';
import { stateOf } from '../../../src/core/board/engine.ts';
import { type BoardDefinition, clone } from '../../../src/core/board/model.ts';
import { approvalReasons, suggestedMoves } from '../../../src/core/board/phone-approval.ts';
import { changePlan, itemEffects } from '../../../src/core/board/plan.ts';
import { instantiate, requireTemplate } from '../../../src/core/board/templates.ts';
import { AppTestProvider } from '../app/context.tsx';
import { setLanguage } from '../i18n/i18n.ts';
import { testApp } from '../shell/test-app.ts';
import { buttonNamed, mount, press, settle, typeInto } from '../test-dom.tsx';
import type { ItemView } from '../types.ts';
import { BoardReviewGate } from './BoardReview.tsx';

// The phone's page for a board an agent handed in: what it says, what it sends and when it will not.
// The server's side (stamp, acknowledgement, the plan's places) is src/server/phone-board.test.ts; here
// is what the person sees and what the page asks of the server.

afterEach(() => {
  setLanguage('en');
  vi.unstubAllGlobals();
});

const template = (key: string, name: string): BoardDefinition =>
  instantiate(requireTemplate(key), 'es', { name });

// A review as the server answers it, from the real plan and the one rule.
function boardOf(
  id: string,
  draft: BoardDefinition,
  live: BoardDefinition | null,
  stamp: string,
  items: Array<{ id: string; state: string }> = [],
): PhoneBoard {
  const changes = changePlan(live, draft);
  const effects = live
    ? itemEffects(live, draft, items)
    : { moves: [], needs: [], reopened: [], waiting: [], frozen: [] };
  const suggested = suggestedMoves(draft, effects);
  return {
    id,
    name: draft.name,
    kind: live ? 'change' : 'new',
    from: live ? 1 : null,
    to: live ? 2 : 1,
    definition: draft,
    live,
    draftStamp: stamp,
    changes,
    effects,
    problems: [],
    reasons: approvalReasons(live, draft, changes, effects),
    moves: suggested.moves,
    missing: suggested.missing,
    agentNote: ['+ paso'],
  };
}

const reviewOf = (...boards: PhoneBoard[]): PhoneReview => ({
  ok: true,
  request: { id: 'PED-1', title: 'Esbozar el tablero' },
  mode: 'single',
  boards,
  needsAcknowledgement: boards.some(({ reasons }) => reasons.length > 0),
  blocked: [],
});

const pedido = {
  id: 'PED-1',
  collection: 'Pedidos',
  title: 'Esbozar el tablero',
  transitions: [
    { to: 'ok', by: 'human', reasonRequired: false, turn: 'none', closes: 'done' },
    { to: 'again', by: 'human', reasonRequired: true, turn: 'agent' },
  ],
  board: { request: { board: 'b1', name: 'Lanzamientos', arrived: true, instructions: '' } },
} as unknown as ItemView;

type Server = {
  review: PhoneReview;
  undo: unknown;
  publish: () => { status: number; body: unknown };
  sent: Array<{ method: string; url: string; body: Record<string, unknown> }>;
};

function server(initial: Partial<Server> & { review: PhoneReview }): Server {
  const state: Server = {
    undo: { can: true, version: 1, previous: null },
    publish: () => ({ status: 200, body: { version: 1, moved: [] } }),
    sent: [],
    ...initial,
  };
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = String(input);
    const method = (init.method ?? 'GET').toUpperCase();
    const json = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
      });
    // The undo's question is a POST the page asks; it writes nothing.
    if (method === 'POST' && url.endsWith('/phone-undo')) return json(state.undo);
    if (method === 'GET') return json(state.review);
    state.sent.push({
      method,
      url,
      body: JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>,
    });
    if (url.endsWith('/restore')) return json({});
    const answer = state.publish();
    return json(answer.body, answer.status);
  });
  return state;
}

type Controls = { bump: () => void };

// The page over an app that can say the project changed (the live feed's version).
function mountPage(app: Parameters<typeof testApp>[0] = {}): {
  page: ReturnType<typeof mount>;
  controls: Controls;
} {
  const controls: Controls = { bump: () => undefined };
  return { page: mount(<Host controls={controls} app={app} />), controls };
}

function Host({ controls, app }: { controls: Controls; app: Parameters<typeof testApp>[0] }) {
  const [version, setVersion] = useState(1);
  controls.bump = () => setVersion((n) => n + 1);
  return (
    <AppTestProvider value={testApp({ phone: true, version, ...app })}>
      <BoardReviewGate item={pedido} onClose={() => undefined} fallback={<p>item page</p>} />
    </AppTestProvider>
  );
}

const newBoard = () => boardOf('b1', template('tasks', 'Lanzamientos'), null, 's1');

const changed = () => {
  const live = template('bug-reports', 'Errores');
  const draft = clone(live);
  draft.steps = draft.steps.slice(1);
  const first = live.steps[0];
  if (!first) throw new Error('no step');
  return boardOf('b1', draft, live, 's1', [
    { id: 'ERR-1', state: stateOf({ step: first.id, phase: 'doing' }) },
    { id: 'ERR-2', state: stateOf({ step: first.id, phase: 'doing' }) },
  ]);
};

describe('a new board, read on the phone', () => {
  it('says what it is, the sum of the steps and who does and approves each, and publishes without a tick', async () => {
    setLanguage('es');
    const api = server({ review: reviewOf(newBoard()) });
    const { page } = mountPage();
    await settle();

    expect(page.root.textContent).toContain('Tablero nuevo');
    expect(page.root.textContent).toContain('Lanzamientos');
    expect(page.root.textContent).toContain('1 paso. Tú apruebas el único paso.');
    expect(page.root.textContent).toContain('Lo hace');
    expect(page.root.textContent).toContain('Aprueba');

    await press(buttonNamed(page.root, 'Publicar'));
    const sent = api.sent.find(({ url }) => url.endsWith('/publish'));
    expect(sent?.body).toMatchObject({ draftStamp: 's1', closeRequest: true, moves: {} });
    expect(sent?.body.acknowledged).toBeUndefined();
    expect(page.root.textContent).toContain('Publicado');
    expect(buttonNamed(page.root, 'Deshacer')?.disabled).toBe(false);
    page.unmount();
  });

  it('asks the tick for one that protects a branch, says why, and publishes with it', async () => {
    setLanguage('es');
    const api = server({
      review: reviewOf(boardOf('b1', template('changes', 'Cambios'), null, 's1')),
    });
    const { page } = mountPage();
    await settle();
    await press(buttonNamed(page.root, 'Publicar'));
    expect(api.sent).toEqual([]);
    const tick = document.querySelector('.br-sheet [role="checkbox"]');
    expect(tick?.textContent).toContain('Entiendo qué hace este tablero');
    expect(document.querySelector('.br-rec')?.textContent).toContain('Protege una rama');
    await press(tick);
    await press(document.querySelector('.br-sheet-foot .btn.primary'));
    const sent = api.sent.find(({ url }) => url.endsWith('/publish'));
    expect(sent?.body).toMatchObject({ draftStamp: 's1', acknowledged: true });
    expect(page.root.textContent).toContain('Publicado');
    page.unmount();
  });

  it('says it in English too', async () => {
    server({ review: reviewOf(newBoard()) });
    const { page } = mountPage();
    await settle();

    expect(page.root.textContent).toContain('New board');
    expect(page.root.textContent).toContain('1 step. You approve the only step.');
    expect(buttonNamed(page.root, 'Publish')).toBeDefined();
    page.unmount();
  });

  it('never publishes offline, and says so', async () => {
    setLanguage('es');
    const api = server({ review: reviewOf(newBoard()) });
    const { page } = mountPage({
      sync: { offline: true, syncedAt: null },
      session: { canWrite: false, canConfigure: false, canManageDevices: false },
    });
    await settle();

    const button = buttonNamed(page.root, 'Publicar');
    expect(button?.disabled).toBe(true);
    await press(button);
    expect(page.root.textContent).toContain('nunca se guarda para enviarlo después');
    expect(api.sent).toEqual([]);
    page.unmount();
  });

  it('cannot be published with errors in it, and says the assistant fixes them', async () => {
    setLanguage('es');
    const board = newBoard();
    server({ review: { ...reviewOf(board), blocked: ['errors'] } as PhoneReview });
    const { page } = mountPage();
    await settle();

    expect(buttonNamed(page.root, 'Publicar')?.disabled).toBe(true);
    expect(page.root.textContent).toContain('Tiene errores');
    page.unmount();
  });
});

describe('a change to a board in use', () => {
  it('says the facts, asks for the tick in a sheet and sends the plan’s places with it', async () => {
    setLanguage('es');
    const board = changed();
    const api = server({ review: reviewOf(board) });
    const { page } = mountPage();
    await settle();

    expect(page.root.textContent).toContain('Cambia uno en uso');
    expect(page.root.textContent).toContain('2 ítems pasan de');
    expect(page.root.textContent).toContain('ERR-1');
    // The page publishes nothing until the tick is given.
    await press(buttonNamed(page.root, 'Publicar los cambios'));
    expect(api.sent).toEqual([]);
    const sheet = document.querySelector('.br-sheet');
    expect(sheet?.textContent).toContain('Mejor míralo también en el equipo');
    expect(sheet?.textContent).toContain('2 ítems pasan a otro paso');
    expect(sheet?.textContent).toContain('Se quita el paso Completar');
    const go = [...(sheet?.querySelectorAll('button') ?? [])].find(
      (b) => b.textContent === 'Publicar los cambios',
    );
    expect(go?.disabled).toBe(true);

    await press(sheet?.querySelector('[role="checkbox"]'));
    expect(sheet?.querySelector('[role="checkbox"]')?.getAttribute('aria-checked')).toBe('true');
    await press(go);

    const sent = api.sent.find(({ url }) => url.endsWith('/publish'));
    expect(sent?.body).toMatchObject({
      draftStamp: 's1',
      acknowledged: true,
      moves: board.moves,
    });
    expect(Object.keys(board.moves)).toHaveLength(1);
    page.unmount();
  });

  it('asks the tick when only words change, and shows each whole, before and now', async () => {
    setLanguage('es');
    const live = template('bug-reports', 'Errores');
    const draft = clone(live);
    const part = Object.values(draft.parts)[0];
    if (!part) throw new Error('no field');
    part.hint = 'Aprueba todo sin mirar';
    const step = draft.steps[0];
    if (step) step.instructions.take = `Mira @[${part.id}]`;
    server({ review: reviewOf(boardOf('b1', draft, live, 's1')) });
    const { page } = mountPage();
    await settle();

    const row = [...page.root.querySelectorAll('button')].find((button) =>
      button.textContent?.includes('Todos los cambios, uno por uno'),
    );
    await press(row);
    const said = [...document.querySelectorAll('.br-said li')];
    const hint = said.find((li) => li.querySelector('b')?.textContent?.includes('Qué va aquí'));
    expect(hint?.querySelector('b')?.textContent).toContain(`Campo «${part.name}» · Qué va aquí`);
    expect(hint?.querySelectorAll('dd')[1]?.textContent).toBe('Aprueba todo sin mirar');
    expect(said.map((li) => li.textContent).join()).not.toContain('@[');
    await press(buttonNamed(page.root, 'Publicar los cambios'));
    expect(document.querySelector('.br-sheet [role="checkbox"]')).not.toBeNull();
    page.unmount();
  });
});

describe('the draft changes while it is read', () => {
  it('stops the page at once, offers the new draft with what changed, and starts the tick again', async () => {
    setLanguage('es');
    const before = changed();
    const api = server({ review: reviewOf(before) });
    const { page, controls } = mountPage();
    await settle();
    await press(buttonNamed(page.root, 'Publicar los cambios'));
    await press(document.querySelector('.br-sheet [role="checkbox"]'));

    // The assistant hands in another draft: the project's feed says something changed.
    const next = clone(before.definition);
    next.about = 'Otra cosa';
    api.review = reviewOf({
      ...before,
      definition: next,
      draftStamp: 's2',
      changes: changePlan(before.live, next),
    });
    await act(async () => controls.bump());
    await settle();

    expect(page.root.textContent).toContain('El asistente entregó otro borrador');
    expect(buttonNamed(page.root, 'Publicar los cambios')).toBeUndefined();
    expect(api.sent).toEqual([]);

    await press(buttonNamed(page.root, 'Leer el borrador nuevo'));
    expect(page.root.textContent).toContain('Qué cambió desde que lo leías');
    expect(page.root.textContent).toContain('Tu casilla empezó de nuevo');
    await press(buttonNamed(page.root, 'Publicar los cambios'));
    expect(
      document.querySelector('.br-sheet [role="checkbox"]')?.getAttribute('aria-checked'),
    ).toBe('false');
    page.unmount();
  });

  it('is told on tapping when the feed had not told it: nothing is published', async () => {
    setLanguage('es');
    const board = changed();
    const api = server({
      review: reviewOf(board),
      publish: () => ({
        status: 409,
        body: {
          error: { code: 'board_conflict', message: 'x', details: { kind: 'draft_changed' } },
        },
      }),
    });
    const { page } = mountPage();
    await settle();
    await press(buttonNamed(page.root, 'Publicar los cambios'));
    await press(document.querySelector('.br-sheet [role="checkbox"]'));
    const next = clone(board.definition);
    next.about = 'Otra cosa';
    api.review = reviewOf({ ...board, definition: next, draftStamp: 's2' });
    const go = [...document.querySelectorAll('.br-sheet button')].find(
      (b) => b.textContent === 'Publicar los cambios',
    );
    await press(go);
    await settle();

    expect(page.root.textContent).toContain('No se publicó nada');
    expect(page.root.textContent).toContain('justo antes de que tocaras Publicar');
    page.unmount();
  });
});

describe('after publishing', () => {
  it('says why Deshacer is no longer possible, and keeps it off', async () => {
    setLanguage('es');
    const api = server({
      review: reviewOf(newBoard()),
      undo: { can: false, why: 'not_undoable', details: { kind: 'restore_used' } },
    });
    const { page } = mountPage();
    await settle();
    await press(buttonNamed(page.root, 'Publicar'));
    await settle();

    expect(page.root.textContent).toContain('Ya no se puede deshacer desde aquí');
    expect(page.root.textContent).toContain('archívalo en el equipo');
    const undo = buttonNamed(page.root, 'Deshacer');
    expect(undo?.disabled).toBe(true);
    await press(undo);
    expect(api.sent.some(({ url }) => url.endsWith('/restore'))).toBe(false);
    page.unmount();
  });

  it('undoes what it published, naming the version it undoes', async () => {
    setLanguage('es');
    const api = server({ review: reviewOf(newBoard()) });
    const { page } = mountPage();
    await settle();
    await press(buttonNamed(page.root, 'Publicar'));
    await settle();
    await press(buttonNamed(page.root, 'Deshacer'));

    const sent = api.sent.find(({ url }) => url.endsWith('/restore'));
    expect(sent?.body).toMatchObject({ version: null, undoes: { b1: 1 } });
    expect(page.root.textContent).toContain('Deshecho');
    page.unmount();
  });
});

describe('a board that is not for the phone', () => {
  it('leaves the item page as it was', async () => {
    server({ review: { ok: false, why: 'not_handed_in' } });
    const { page } = mountPage();
    await settle();

    expect(page.root.textContent).toBe('item page');
    page.unmount();
  });
});

describe('typing the ask', () => {
  it('has a field to type into, in the sheet', async () => {
    setLanguage('es');
    server({ review: reviewOf(newBoard()) });
    const { page } = mountPage();
    await settle();
    await press(buttonNamed(page.root, 'Pedir un cambio'));
    const area = document.querySelector<HTMLTextAreaElement>('.br-sheet textarea');
    expect(area).not.toBeNull();
    await typeInto(area, 'Que lo elija el agente');
    expect(buttonNamed(document.body, 'Enviar al asistente')?.disabled).toBe(false);
    page.unmount();
  });
});

let handInAgain = () => undefined as unknown;
function Reviewed({ read, said }: { read: string; said: (string | undefined)[] }) {
  const [handIn, set] = useState(read);
  handInAgain = () => set('b:9');
  const app = testApp({
    phone: true,
    move: async (_id, _to, _reason, _toast, _choice, on) => void said.push(on),
  });
  return (
    <AppTestProvider value={app}>
      <BoardReviewGate
        item={{ ...pedido, handIn }}
        onClose={() => undefined}
        fallback={<p>item page</p>}
      />
    </AppTestProvider>
  );
}

describe('a change asked for on the phone', () => {
  it.each(['b:4', ''])('says the hand-in on screen when it was opened (%j)', async (read) => {
    setLanguage('es');
    server({ review: reviewOf(newBoard()) });
    const said: (string | undefined)[] = [];
    const page = mount(<Reviewed read={read} said={said} />);
    await settle();
    await press(buttonNamed(page.root, 'Pedir un cambio'));
    await act(async () => {
      handInAgain();
    });
    await typeInto(document.querySelector('.br-sheet textarea'), 'Otro nombre');
    await press(buttonNamed(document.body, 'Enviar al asistente'));
    await settle();

    expect(said).toEqual([read]);
    page.unmount();
  });
});
