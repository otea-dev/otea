import { createElement, Fragment, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import { viewKeyOf } from '../../App.tsx';
import type { FeedEvent } from '../../activity.ts';
import { AppTestProvider } from '../../app/context.tsx';
import {
  agent,
  ago,
  inMinutes,
  item,
  moved,
  NOW,
  officialType,
  you,
} from '../../derive/fixtures.ts';
import { tocaSection } from '../../derive/toca.ts';
import { setLanguage } from '../../i18n/i18n.ts';
import type { LaneBlock } from '../../lanes/LaneList.tsx';
import { entryRoute } from '../../pending.ts';
import { roundOf } from '../../rounds.ts';
import { testApp } from '../../shell/test-app.ts';
import type { Item } from '../../types.ts';
import { rowCall, tocaBlocks } from './TocaView.tsx';

afterEach(() => setLanguage('en'));

const bug = officialType('bug-triage');
const collectionOf = () => ({
  name: 'Errores',
  prefix: 'ERR',
  preset: 'bug-triage',
  types: [{ ...bug, name: 'item' }],
  view: { kind: 'list' as const, groupBy: 'state', columns: [] },
  icon: null,
});

const app = (
  all: Item[] = [
    item({ id: 'A' }),
    item({ id: 'B', turn: 'none', state: 'fixed', updatedAt: ago(5) }),
  ],
  feed: FeedEvent[] = [],
) => ({ all, now: NOW, feed, collectionOf, route: { view: 'toca' as const, item: 'A' } });

const markup = (n: ReactNode) => renderToStaticMarkup(createElement(Fragment, null, n));
const rows = (blocks: LaneBlock[]) => blocks.filter((b) => b.kind === 'row');
const html = (b: LaneBlock | undefined) => (b && b.kind === 'row' ? markup(b.content) : '');

describe('Te toca', () => {
  // The row said «paste the agent's text» and its tap led to the conversation, which had no text.
  it('has the worker’s text on the row of a board nobody works, and leads to that board', () => {
    setLanguage('es');
    const worker = {
      kind: 'worker' as const,
      ref: 'Cambios',
      title: 'Cambios',
      since: ago(3),
      items: ['CAM-1'],
    };
    const blocks = tocaBlocks(
      { ...app([]), pending: { count: 1, entries: [worker], blocks: [] } as never },
      false,
    );
    const row = rows(blocks).find((b) => b.key === 'worker:Cambios');
    const inApp = row?.kind === 'row' ? row.content : null;
    expect(
      renderToStaticMarkup(
        createElement(
          AppTestProvider as (p: { value: unknown }) => ReactNode,
          { value: testApp() },
          inApp,
        ),
      ),
    ).toContain('>Copiar el texto del agente</button>');
    expect(entryRoute(worker)).toEqual({ view: 'board', board: 'Cambios' });
    // Where the assistant starts them, the row asks for no paste: no button, no «es tu turno».
    const theirs = renderToStaticMarkup(
      createElement(
        AppTestProvider as (p: { value: unknown }) => ReactNode,
        {
          value: testApp({
            assistant: { name: 'quill', state: 'listening', since: null, pending: 0 } as never,
          }),
        },
        inApp,
      ),
    );
    expect(theirs).not.toContain('Copiar el texto del agente');
    expect(theirs).not.toContain('es tu turno');
  });

  it('lists every section in order, each with its count, an empty line when it has nothing', () => {
    setLanguage('es');
    const blocks = tocaBlocks(app(), false);
    const secs = blocks
      .filter((b) => b.kind === 'sec')
      .map((b) => [b.title, b.kind === 'sec' && b.count, b.kind === 'sec' && b.gloss]);
    expect(secs).toEqual([
      ['Atasco', 0, undefined],
      ['Preguntas para ti', 0, undefined],
      ['Revisiones', 1, undefined],
      ['Tus propios pasos', 0, undefined],
      ['En camino', 0, 'con los agentes por ahora'],
      ['Cerrados', 1, 'hechos y descartados'],
    ]);
    expect(blocks.find((b) => b.key === 'empty:atasco')).toMatchObject({
      content: 'Nada atascado.',
    });
  });

  it('puts each row on its lane, selected when open, closed work on the trunk', () => {
    expect(
      rows(tocaBlocks(app(), false)).map(
        (r) => r.kind === 'row' && [r.key, r.lane, r.look, r.sec, !!r.selected],
      ),
    ).toEqual([
      ['A', 'you', 'yours', 'revisiones', true],
      ['B', 'none', 'done', 'cerrados', false],
    ]);
  });

  it('shows only Atasco in Atasco', () => {
    expect(tocaBlocks(app(), true).map((b) => b.key)).toEqual(['sec:atasco', 'empty:atasco']);
  });

  it('sorts the oldest waiting first, Cerrados newest first, at most twelve of the last week', () => {
    const closed = Array.from({ length: 14 }, (_, i) =>
      item({ id: `C${i}`, turn: 'none', state: 'fixed', updatedAt: ago(10 + i) }),
    );
    const all = [
      item({ id: 'new', updatedAt: ago(5) }),
      item({ id: 'old', updatedAt: ago(90) }),
      item({ id: 'week', turn: 'none', state: 'fixed', updatedAt: ago(60 * 24 * 8) }),
      ...closed,
    ];
    const keys = rows(tocaBlocks(app(all), false)).map((r) => r.key);
    expect(keys.slice(0, 2)).toEqual(['old', 'new']);
    expect(keys.slice(2)).toEqual(closed.slice(0, 12).map((c) => c.id));
  });

  // s-real D-bcb4e2: the section said «12» with fourteen closed this week; it lists twelve and counts all.
  it('counts every item closed this week in Cerrados, though it lists twelve', () => {
    const closed = Array.from({ length: 14 }, (_, i) =>
      item({ id: `C${i}`, turn: 'none', state: 'fixed', updatedAt: ago(10 + i) }),
    );
    const sec = tocaBlocks(app(closed), false).find((b) => b.key === 'sec:cerrados');
    expect(sec?.kind === 'sec' && sec.count).toBe(14);
    expect(rows(tocaBlocks(app(closed), false))).toHaveLength(12);
  });

  // The empty sections took the top of the desk and pushed the person's first item half way down:
  // they join in one quiet line, after the ones with rows.
  it('draws no empty section of the person’s own on the desk: one quiet line names them', () => {
    setLanguage('es');
    const blocks = tocaBlocks(app(), false);
    const keys = blocks.map((b) => b.key);
    expect(
      keys.filter((k) => /^(sec|empty):(atasco|preguntas|revisiones|propios)$/.test(k)),
    ).toEqual(['sec:revisiones']);
    const quiet = blocks.find((b) => b.key === 'quiet');
    expect(quiet?.kind === 'empty' && quiet.content).toBe(
      'Sin atascos, preguntas para ti ni pasos tuyos.',
    );
    expect(keys.indexOf('quiet')).toBeGreaterThan(keys.indexOf('A'));
    expect(keys.indexOf('quiet')).toBeLessThan(keys.indexOf('sec:encamino'));
  });

  it('offers Triaje on Revisiones when it holds more than one', () => {
    const two = app([item({ id: 'A' }), item({ id: 'B' })]);
    const sec = tocaBlocks(two, false).find((b) => b.key === 'sec:revisiones');
    expect(sec && sec.kind === 'sec' && markup(sec.action)).toContain('class="sact"');
    const one = tocaBlocks(app(), false).find((b) => b.key === 'sec:revisiones');
    expect(one && one.kind === 'sec' && one.action).toBeFalsy();
  });

  it('draws a row: title, id and where it is, the call to act and its small line, the age', () => {
    setLanguage('es');
    const feed = [moved('A', 'verify', agent('Mender'), { reason: 'Reforcé los anclajes.' })];
    const out = html(
      rows(tocaBlocks(app([item({ id: 'A', title: 'El puente' })], feed), false))[0],
    );
    expect(out).toContain('<span class="tt" data-s="A:t">El puente</span>');
    expect(out).toContain('data-title=""');
    expect(out).toContain(
      '<span class="id" data-s="A:id">A</span><span class="bd"><span class="bdc">Errores</span><span class="bds">› A verificar</span></span>',
    );
    expect(out).toContain(
      '<div class="a" data-leaf="">Revisar<small>entrega <b>Mender</b></small></div>',
    );
    expect(out).toContain('<div class="age" data-leaf="" data-s="A:when">30 min</div>');
  });

  it('names the profile each agent acted with beside it, the one it declares now while it works', () => {
    setLanguage('es');
    const opus = { harness: 'claude-code', model: 'opus', effort: 'high', family: 'opus' };
    const sonnet = { harness: 'claude-code', model: 'sonnet', effort: 'medium', family: 'sonnet' };
    const handed = { ...moved('A', 'verify', agent('Mender')), profile: opus };
    const working = item({
      id: 'W',
      turn: 'agent',
      state: 'fixing',
      lease: { holder: 'Kiln', expiresAt: inMinutes(14) },
    });
    const agents = [
      { name: 'Mender', harness: null, holding: [], lastSeen: ago(1), live: true, profile: sonnet },
      {
        name: 'Kiln',
        harness: null,
        holding: ['W'],
        lastSeen: ago(1),
        live: true,
        profile: sonnet,
      },
    ];
    const blocks = tocaBlocks({ ...app([item({ id: 'A' }), working], [handed]), agents }, false);
    expect(html(blocks.find((b) => b.key === 'A'))).toContain(
      '<small>entrega <b>Mender</b> <span class="pw">· <span class="prof">opus <i>·</i> high</span></span></small>',
    );
    expect(html(blocks.find((b) => b.key === 'W'))).toContain(
      '<small>lo hace <b>Kiln</b> <span class="pw">· <span class="prof">sonnet <i>·</i> medium</span></span></small>',
    );
  });

  it('says who went quiet on a stuck row, in warn, and its lease expired', () => {
    setLanguage('es');
    const stuck = item({
      id: 'S',
      turn: 'agent',
      state: 'fixing',
      expiredLease: { holder: 'Kiln', expiresAt: ago(12), session: 'open' },
    });
    const out = html(rows(tocaBlocks(app([stuck]), true))[0]);
    // What is known and no more: how long, and its session (which says nothing of whether it works).
    expect(out).toContain(
      '<span class="mpt"><span class="sep">·</span><span class="warn">hace 12 min · sesión abierta</span></span>',
    );
    expect(out).toContain(
      '<div class="a warn" data-leaf="">Retomar o reasignar<small>lo tiene <b>Kiln</b></small></div>',
    );
    expect(out).toContain('class="age warn"');
  });
});

// rc16 D-dafbcc: two questions on items of one name were told apart only by opening each.
describe('a question in Preguntas para ti', () => {
  it('says what is asked in its row', () => {
    setLanguage('es');
    const q = item({
      id: 'Q',
      title: 'Revisar los timeouts',
      state: 'reported',
      asks: { question: 1, by: 'Scout', text: '¿Fijo los cuatro timeouts?', at: ago(3) },
    } as Partial<Item> & { id: string });
    const row = rows(tocaBlocks(app([q]), false)).find((r) => r.sec === 'preguntas');
    expect(html(row)).toContain('<span>¿Fijo los cuatro timeouts?</span>');
  });
});

describe('a row’s call to act', () => {
  const ctx = (feed: FeedEvent[] = []) => ({ now: NOW, feed, types: () => bug });
  it('reads it from the section and who has the item', () => {
    setLanguage('es');
    const q = item({ id: 'Q', state: 'reported' });
    const qFeed = [moved('Q', 'reported', agent('Scout'), { reason: '¿La 0.9?' })];
    expect(rowCall(q, 'preguntas', ctx(qFeed))).toEqual({
      act: 'Responder',
      sub: { key: 'toca.sub.asks', agent: 'Scout' },
    });
    const own = item({ id: 'O', state: 'reported', createdBy: you });
    expect(rowCall(own, 'propios', ctx()).sub).toEqual({ key: 'toca.sub.thenAgent' });
    // On a board, whoever acted last is not who takes the next step.
    const handed = [moved('O', 'reported', agent('kiln'), { reason: 'Completo.' })];
    expect(rowCall(own, 'propios', { ...ctx(handed), onBoard: () => true }).sub).toEqual({
      key: 'toca.sub.thenAgent',
    });
    // P4-R3-6: the person's own to-do leads to Hecho, not to an agent: it closes after.
    const closes = { ...ctx(), onBoard: () => true, leadsTo: () => 'fixed' };
    expect(rowCall(own, 'propios', closes).sub).toEqual({ key: 'toca.sub.thenClose' });
    const working = item({
      id: 'W',
      turn: 'agent',
      state: 'fixing',
      lease: { holder: 'Mender', expiresAt: inMinutes(40) },
    });
    expect(rowCall(working, 'encamino', ctx())).toEqual({
      act: 'Después lo revisas tú',
      sub: { key: 'toca.sub.does', agent: 'Mender' },
    });
    // P6-R3-4: its question was answered, and it made no call and runs no wait since.
    const unread = [
      { ...moved('W', 'fixing', agent('Mender')), type: 'question_asked', data: { question: 1 } },
      { ...moved('W', 'fixing', you), type: 'question_answered', data: { question: 1 } },
    ];
    const quiet = [
      {
        name: 'Mender',
        harness: null,
        holding: ['W'],
        lastSeen: ago(1),
        live: true,
        listening: true,
        waiting: false,
        actedAt: ago(30),
      },
    ];
    // The desk never judges that on its own, with a window of its own: the server decides when
    // an answer nobody read frees the item (src/app/answer-unread.ts), and until it does the holder
    // may be at work on a long step it read the answer for, so the row says it is on it.
    expect(rowCall(working, 'encamino', { ...ctx(unread), agents: quiet }).sub).toEqual({
      key: 'toca.sub.does',
      agent: 'Mender',
    });
    const queued = item({ id: 'U', turn: 'agent', state: 'accepted' });
    expect(rowCall(queued, 'encamino', ctx()).sub).toEqual({ key: 'toca.sub.waitsAgent' });
    const done = item({ id: 'D', turn: 'none', state: 'fixed', closes: 'done' });
    const dFeed = [moved('D', 'verify', agent('Kiln'), { minutes: 40 })];
    expect(rowCall(done, 'cerrados', ctx(dFeed))).toEqual({
      act: 'Hecho',
      sub: { key: 'toca.sub.didIt', agent: 'Kiln' },
    });
    // P4-R3-3: on a board, a step of yours you closed yourself: you did it, not the agent before.
    const mine = [
      moved('D', 'own', agent('Kiln'), { from: 'fixing', reason: 'Es tuyo.', minutes: 40 }),
      moved('D', 'fixed', you, { from: 'own', minutes: 5 }),
    ];
    expect(rowCall(done, 'cerrados', { ...ctx(mine), onBoard: () => true }).sub).toEqual({
      key: 'toca.sub.closedByYou',
    });
    // Done with its branch not merged yet reads apart from a merged one (P3C-R2-6).
    const unmerged = { ...done, merge: 'waiting' as const };
    expect(rowCall(unmerged, 'cerrados', ctx(dFeed)).act).toBe('Aprobado, falta integrar');
    const dropped = item({ id: 'R', turn: 'none', state: 'rejected', closes: 'discarded' });
    const rFeed = [moved('R', 'rejected', you, { reason: 'No.' })];
    expect(rowCall(dropped, 'cerrados', ctx(rFeed))).toEqual({
      act: 'Descartado',
      sub: { key: 'toca.sub.closedByYou' },
    });
    const otea = { kind: 'otea' as const, name: 'otea' };
    expect(rowCall(dropped, 'cerrados', ctx([moved('R', 'rejected', otea)])).sub).toEqual({
      key: 'toca.sub.closedBy',
      agent: 'Otea',
    });
    // P1-F1: closed by an agent's relay of what the person said: never «cerrado por ti».
    const relayedDrop = [moved('R', 'rejected', you, { reason: 'No.', via: 'orch' })];
    expect(rowCall(dropped, 'cerrados', ctx(relayedDrop)).sub).toEqual({
      key: 'toca.sub.closedRelayed',
      agent: 'orch',
    });
    const relayedDone = [moved('D', 'fixed', you, { from: 'verify', minutes: 5, via: 'orch' })];
    expect(rowCall(done, 'cerrados', { ...ctx(relayedDone), onBoard: () => true }).sub).toEqual({
      key: 'toca.sub.closedRelayed',
      agent: 'orch',
    });
  });

  // P7-R3-1: «espera a un agente» on an item the only agent had set aside for later. D-7e9322
  // (real-n2): nor «Then you review it» under «On the way, with agents for now»: set aside is with
  // nobody, in a place of its own that promises no review.
  it('puts what an agent set aside for later in Set aside, with nobody, no review promised', () => {
    setLanguage('es');
    const aside = item({
      id: 'U',
      turn: 'agent',
      state: 'accepted',
      setAside: { by: 'claude-haiku', at: ago(5) },
    });
    expect(tocaSection(aside, ctx())).toBe('apartados');
    expect(rowCall(aside, 'apartados', ctx())).toEqual({
      act: 'Nadie lo tiene',
      sub: { key: 'toca.sub.setAside', agent: 'claude-haiku' },
    });
    const idle = { name: 'claude-haiku', harness: null, holding: [], lastSeen: ago(30) };
    const agents = [{ ...idle, live: true, waiting: false }];
    const blocks = tocaBlocks({ ...app([aside]), agents }, false);
    const titles = blocks.flatMap((b) => (b.kind === 'sec' ? [b.title] : []));
    expect(titles).toContain('Apartados');
    // The row is in Apartados, and «En camino» has none of it.
    expect(rows(blocks).map((r) => r.kind === 'row' && [r.key, r.sec])).toEqual([
      ['U', 'apartados'],
    ]);
    const out = html(rows(blocks)[0]);
    expect(out).toContain('<small><b>claude-haiku</b> lo dejó para más adelante');
    expect(out).not.toContain('data-unheard');
    expect(out).not.toContain('espera a un agente');
    expect(out).not.toContain('Después lo revisas tú');
    // The phone hides the call to act: the row's own line says it, calmly.
    const phone = { encamino: true, onFold: () => undefined };
    const onPhone = html(rows(tocaBlocks({ ...app([aside]), agents }, false, { phone }))[0]);
    expect(onPhone).toContain(
      '<span class="mpt" data-aside=""><span class="sep">·</span><span class="calm">apartado por claude-haiku</span></span>',
    );
    expect(out).not.toContain('data-aside');
  });

  // B19: the row's mark names who the server says has a question's answer, never another agent at
  // work, and never an asker it is not kept for.
  it('names on a row only who is known to have the answer of its question', () => {
    setLanguage('es');
    const queued = item({ id: 'Q', turn: 'agent', state: 'accepted' });
    const agent = (name: string, status: 'connected' | 'working') => ({
      name,
      harness: null,
      holding: status === 'working' ? ['Z'] : [],
      lastSeen: ago(1),
      live: status === 'connected',
      waiting: false,
      status,
    });
    const row = (it: Item, ...agents: ReturnType<typeof agent>[]) =>
      html(rows(tocaBlocks({ ...app([it]), agents }, false))[0]);

    const kept = row(
      { ...queued, answerFor: 'codex' },
      agent('claude', 'working'),
      agent('bea', 'connected'),
      agent('codex', 'connected'),
    );
    expect(kept).toContain('codex');
    expect(kept).not.toContain('claude');
    expect(kept).not.toContain('bea');

    const open = { ...queued, answerOpen: { asked: 'codex' } };
    expect(row(open, agent('codex', 'connected'))).not.toContain('codex');
  });

  // D-2e8543 (real-n2): what the person asked someone else shows apart, with who and since when.
  it('lists what you marked as waiting on someone else under Waiting on others, not as yours', () => {
    const asked = item({
      id: 'W',
      turn: 'human',
      state: 'verify',
      waitingOn: { who: 'Mara', at: ago(90) },
    });
    expect(tocaSection(asked, ctx())).toBe('otros');
    const blocks = tocaBlocks(
      app([asked, item({ id: 'Y', turn: 'human', state: 'verify' })]),
      false,
    );
    const secs = blocks.flatMap((b) => (b.kind === 'sec' ? [[b.title, b.count] as const] : []));
    // Reviews counts only Y; the marked one is in its own section, and counts apart.
    expect(secs).toContainEqual(['Reviews', 1]);
    expect(secs).toContainEqual(['Waiting on others', 1]);
    const row = rows(blocks).find((r) => r.kind === 'row' && r.key === 'W');
    expect(row).toMatchObject({ sec: 'otros', look: 'waiting' });
    const out = html(row);
    expect(out).toContain('Waiting on Mara');
    expect(out).toContain('data-take-back');
    // The age is since it was marked.
    expect(out).toContain('>2 h<');
  });

  it('says on the way what comes next: your review, more agent work, the close, or a blocker', () => {
    setLanguage('es');
    // fixing → verify, yours: it comes back for your review.
    expect(rowCall(item({ id: 'F', turn: 'agent', state: 'fixing' }), 'encamino', ctx()).act).toBe(
      'Después lo revisas tú',
    );
    // accepted → fixing, another agent step: not yet back to you.
    expect(
      rowCall(item({ id: 'U', turn: 'agent', state: 'accepted' }), 'encamino', ctx()).act,
    ).toBe('Sigue con los agentes');
    // An agent step that closes the item when done.
    const closing = {
      ...bug,
      states: [
        { name: 'land', turn: 'agent' as const },
        { name: 'fixed', turn: 'none' as const, closes: 'done' as const },
      ],
      initial: 'land',
      transitions: [{ from: 'land', to: 'fixed', by: 'agent' as const, reasonRequired: false }],
    };
    expect(
      rowCall(item({ id: 'L', turn: 'agent', state: 'land' }), 'encamino', {
        ...ctx(),
        types: () => closing,
      }).act,
    ).toBe('Se cierra al terminar');
    // On a board, a step of yours next (not a review): your turn, not your review.
    const yours = {
      ...bug,
      states: [
        { name: 'sfill', turn: 'agent' as const },
        { name: 'striage', turn: 'human' as const },
        { name: 'striage__review', turn: 'human' as const },
      ],
      initial: 'sfill',
      transitions: [{ from: 'sfill', to: 'striage', by: 'agent' as const, reasonRequired: false }],
    };
    const onBoard = { ...ctx(), types: () => yours, onBoard: () => true };
    expect(rowCall(item({ id: 'E', turn: 'agent', state: 'sfill' }), 'encamino', onBoard).act).toBe(
      'Después te toca a ti',
    );
    // Held back by an open item: waits for it, whatever comes next.
    const blocker = item({ id: 'ENT-1', turn: 'agent', state: 'fixing' });
    const held = item({
      id: 'T',
      turn: 'agent',
      state: 'fixing',
      relations: [{ kind: 'blocked_by', id: 'ENT-1' }],
    });
    const find = (id: string) => (id === 'ENT-1' ? blocker : undefined);
    expect(rowCall(held, 'encamino', { ...ctx(), find }).act).toBe('Espera a ENT-1');
    const ended = { ...blocker, turn: 'none' as const, state: 'fixed', closes: 'done' as const };
    expect(rowCall(held, 'encamino', { ...ctx(), find: () => ended }).act).toBe(
      'Después lo revisas tú',
    );
    setLanguage('en');
    expect(
      rowCall(item({ id: 'U', turn: 'agent', state: 'accepted' }), 'encamino', ctx()).act,
    ).toBe('Goes on with agents');
    expect(rowCall(held, 'encamino', { ...ctx(), find }).act).toBe('Waits for ENT-1');
  });

  it('counts the rounds an item has been through', () => {
    const feed = [
      moved('A', 'verify', agent('Mender'), { minutes: 50 }),
      moved('A', 'fixing', you, { minutes: 40, from: 'verify', reason: 'Falta.' }),
      moved('A', 'verify', agent('Mender'), { minutes: 30 }),
    ];
    expect(roundOf(item({ id: 'A' }), feed)).toBe(2);
    expect(roundOf(item({ id: 'A', turn: 'agent', state: 'fixing' }), feed.slice(0, 2))).toBe(2);
    // Nothing sent back yet: the first round, as on every other surface (the one reading).
    expect(roundOf(item({ id: 'A' }), [])).toBe(1);
    // On a board the engine's round wins over what the feed reads.
    expect(roundOf({ ...item({ id: 'A' }), round: 1 }, feed)).toBe(1);
  });
});

describe('the view host', () => {
  it('keys a view by what it shows, the pairing dialog over Te toca', () => {
    expect(viewKeyOf({ view: 'toca', item: 'A' })).toBe('toca');
    expect(viewKeyOf({ view: 'lan' })).toBe('toca');
    expect(viewKeyOf({ view: 'board', board: 'Errores' })).toBe('board:Errores');
    expect(viewKeyOf({ view: 'studio', page: { kind: 'boards' } })).toBe('studio');
    expect(viewKeyOf({ view: 'studio', page: { kind: 'board', board: 'b1' } })).toBe('studio:b1');
  });
});
