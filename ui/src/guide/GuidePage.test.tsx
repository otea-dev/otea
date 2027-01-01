import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  GUIDE_IDS,
  GUIDE_MOMENTS,
  type GuideSeen,
  type GuideView,
} from '../../../src/core/guide.ts';
import type { BoardSummary } from '../board-studio/api.ts';
import { ago, item, moved, NOW, you } from '../derive/fixtures.ts';
import { setLanguage } from '../i18n/i18n.ts';
import { resetReports, takeReports } from '../report/flow.ts';
import { PreferencesView } from '../shell/PreferencesView.tsx';
import { renderIn, testApp } from '../shell/test-app.ts';
import { GuidePage } from './GuidePage.tsx';

// The project's boards, as the page reads them (the store is the rail's too).
const store = vi.hoisted(() => ({ boards: [] as unknown[] }));
vi.mock('../board-studio/home/boards-store.ts', async (actual) => ({
  ...(await actual<typeof import('../board-studio/home/boards-store.ts')>()),
  useBoards: () => ({ status: 'ready', boards: store.boards }),
}));

const ownBoard = {
  id: 'b-cambios',
  name: 'Cambios',
  item: 'Cambio',
  icon: 'bug',
  builtin: false,
  status: 'live',
  liveVersion: 1,
  collection: 'Cambios',
  open: 0,
  requestItem: null,
} as unknown as BoardSummary;

afterEach(() => {
  setLanguage('en');
  store.boards = [];
  resetReports();
});

const guide = (seen: GuideSeen[] = [], on = true): GuideView => ({
  on,
  seen,
  lastToldAt: null,
  updated: false,
  now: '2026-12-20T10:00:00Z',
});

const page = (over: Parameters<typeof testApp>[0] = {}, lang: 'es' | 'en' = 'es') => {
  setLanguage(lang);
  return renderIn(testApp({ guide: guide(), ...over }), createElement(GuidePage));
};

describe('the guide’s page', () => {
  it('lists every moment that is built and no other, in the order they come, in their groups', () => {
    takeReports({ available: true, invited: true, name: 'Ana', from: 'browser' });
    const html = page();
    const order = GUIDE_IDS.map((id) => html.indexOf(`data-m="${id}"`));
    expect(order.every((at) => at >= 0)).toBe(true);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    for (const group of ['Empezar', 'Primeros pasos', 'Más adelante', 'Novedades'])
      expect(html).toContain(group);
    expect((html.match(/<article/g) ?? []).length).toBe(GUIDE_IDS.length);
  });

  // What a version brought is listed under «Novedades» with its version; one older than the last
  // three versions rests in its own group.
  it('lists the news of a version with its version', () => {
    const html = page();
    const fresh = html.slice(html.indexOf('data-m="rules"')).split('</article>')[0] ?? '';
    expect(fresh).toContain('Nuevo en 0.40.0');
    expect(html.indexOf('Novedades')).toBeLessThan(html.indexOf('data-m="rules"'));
    // 0.39.0 is the fourth version back.
    expect(html.indexOf('data-m="rounds"')).toBeLessThan(html.indexOf('Novedades'));
    expect(html.indexOf('data-m="progress"')).toBeLessThan(html.indexOf('Novedades'));
    expect(html.indexOf('data-m="lanes"')).toBeLessThan(html.indexOf('Novedades'));
    expect(html.indexOf('data-m="editor"')).toBeLessThan(html.indexOf('Novedades'));
    // Older ones rest too.
    expect(html.indexOf('data-m="direct"')).toBeLessThan(html.indexOf('Novedades'));
  });

  // The button is only an invited person's: neither is its guide, on any page.
  it('lists the reports’ moment only where there is an invitation', () => {
    for (const phone of [false, true]) {
      takeReports({ available: true, invited: false });
      expect(page({ phone })).not.toContain('data-m="report"');
      takeReports({ available: true, invited: true, name: 'Ana', from: 'browser' });
      const html = page({ phone });
      const report = html.slice(html.indexOf('data-m="report"')).split('</article>')[0] ?? '';
      expect(report).toContain('Mostrarme dónde');
    }
  });

  it('reads each moment in the words its box says', () => {
    const html = page();
    expect(html).toContain('Empieza por tu asistente');
    expect(html).toContain('Tu primera revisión');
    expect(html).toContain('Aprueba, o devuelve con notas');
  });

  // What was seen carries the check in its node, with its date on hover and for a screen reader; what
  // the person had already done before the guide looked carries it with no date, said as known (the
  // date of that look is nobody's seeing).
  it('marks a moment seen or known with the check in its node: a date for the first, none for the second', () => {
    const html = page({
      guide: guide([
        { id: 'board', at: '2026-12-03T10:00:00Z', how: 'told' },
        { id: 'review', at: '2026-12-04T10:00:00Z', how: 'known' },
      ]),
    });
    const of = (id: string) =>
      html.slice(html.indexOf(`data-m="${id}"`)).split('</article>')[0] ?? '';
    expect(of('board')).toContain('class="gs-node"');
    expect(of('board')).toMatch(/title="Vista el /);
    expect(of('board')).toMatch(/aria-label="Vista el /);
    expect(of('review')).toContain('class="gs-node"');
    expect(of('review')).toContain('title="Ya lo habías hecho"');
    expect(of('review')).toContain('aria-label="Ya lo habías hecho"');
    expect(of('review')).not.toMatch(/Vista el|dic/);
    expect(of('toca')).not.toContain('gs-node');
  });

  it('never counts and never gives a percentage', () => {
    const html = page({
      guide: guide(
        GUIDE_IDS.slice(0, 3).map((id) => ({
          id,
          at: '2026-12-03T10:00:00Z',
          how: 'told' as const,
        })),
      ),
    });
    const text = html.replace(/<[^>]+>/g, ' ');
    expect(text).not.toMatch(/%/);
    expect(text).not.toMatch(/\b\d+\s*(de|of|\/)\s*\d+\b/);
    expect(text).not.toMatch(/\b(\d+) (guías|moments|momentos|guides)\b/i);
  });

  it('offers «Mostrarme dónde» where the thing exists and says when it appears where it does not', () => {
    // A project with an assistant, a board of its own and an item waiting for review.
    store.boards = [ownBoard];
    const html = page({
      assistant: { name: 'quill', state: 'listening', since: null, pending: 0 } as never,
      ownBoards: true,
      now: NOW,
      all: [item({ id: 'CAM-1', turn: 'human', state: 'verify' })],
      pending: {
        count: 1,
        entries: [{ kind: 'review', ref: 'CAM-1', title: 'x', since: null }],
        blocks: [],
        queues: [],
        assistant: null,
      } as never,
    });
    const of = (id: string) =>
      html.slice(html.indexOf(`data-m="${id}"`)).split('</article>')[0] ?? '';
    expect(of('board')).toContain('Mostrarme dónde');
    expect(of('talk')).toContain('Mostrarme dónde');
    expect(of('review')).toContain('Mostrarme dónde');
    // The first task: no agent holds anything, so it says when it appears.
    expect(of('task')).toContain('Aparece cuando un agente tome una tarea tuya.');
    expect(of('task')).not.toContain('Mostrarme dónde');
    // No assistant is missing here, so the moment for «no assistant» has nowhere to show.
    expect(of('start')).toContain('Aparece en un proyecto que aún no tiene asistente.');
  });

  // «Mostrarme dónde» is offered only where the thing is there now: a trip to nothing is never made.
  it('offers the later moments only where their thing is, and says the day count it chose', () => {
    store.boards = [ownBoard];
    const nothing = page();
    const of = (html: string, id: string) =>
      html.slice(html.indexOf(`data-m="${id}"`)).split('</article>')[0] ?? '';
    for (const id of ['round2', 'quiet', 'waiting', 'nofit', 'tray'])
      expect(of(nothing, id), id).not.toContain('Mostrarme dónde');
    expect(of(nothing, 'waiting')).toContain(
      'Aparece cuando algo tuyo lleve 3 días o más esperando.',
    );
    expect(of(nothing, 'tray')).toContain('solo la app de escritorio en Windows y macOS');

    const html = page({
      now: NOW,
      ownBoards: true,
      // They sent CAM-1 back, and it came back.
      feed: [moved('CAM-1', 'fixing', you, { from: 'fixing__review', reason: 'the margins' })],
      all: [
        item({ id: 'CAM-1', turn: 'human', round: 2 }),
        item({
          id: 'CAM-2',
          turn: 'agent',
          expiredLease: { holder: 'a', expiresAt: ago(90) } as never,
        }),
        // Came to their turn four days ago.
        item({ id: 'CAM-3', turn: 'human', enteredAt: ago(60 * 24 * 4) }),
      ],
      pending: {
        count: 2,
        entries: [
          { kind: 'review', ref: 'CAM-1', title: 'x', since: ago(60) },
          { kind: 'review', ref: 'CAM-3', title: 'y', since: ago(60 * 24 * 4) },
        ],
        blocks: [],
        queues: [],
        assistant: null,
      } as never,
      session: { canWrite: true, canConfigure: true, canManageDevices: true } as never,
    });
    for (const id of [
      'round2',
      'quiet',
      'waiting',
      'editor-route',
      'editor-card',
      'editor-reads',
      'editor',
    ])
      expect(of(html, id), id).toContain('Mostrarme dónde');
    // The lanes moment is always somewhere to go: the conversation.
    expect(of(html, 'lanes')).toContain('Mostrarme dónde');
  });

  it('has the switch, «Mostrarlas de nuevo» once something was seen, and says how the guides stay', () => {
    const none = page();
    expect(none).toContain('role="switch"');
    expect(none).toContain('aria-checked="true"');
    expect(none).not.toContain('Mostrarlas de nuevo');
    const some = page({
      guide: guide([{ id: 'board', at: '2026-12-03T10:00:00Z', how: 'told' }], false),
    });
    expect(some).toContain('Mostrarlas de nuevo');
    expect(some).toContain('aria-checked="false"');
    expect(some).toContain('No sale ninguna sola. Aquí siguen todas');
  });

  it('is the same page on a phone, and in English', () => {
    const phone = page({ phone: true });
    // What a phone does not have is not listed there.
    // Nor is the reports' one, with no invitation.
    const forPhone = GUIDE_MOMENTS.filter((m) => !('desk' in m)).length - 1;
    expect((phone.match(/<article/g) ?? []).length).toBe(forPhone);
    expect(phone).not.toContain('data-m="tray"');
    expect(phone).toContain('Las guías que son solo del escritorio no se listan aquí');
    const en = page({}, 'en');
    expect(en).toContain('Your first review');
    expect(en).toContain('Start');
  });
});

describe('the way in from Preferencias', () => {
  const prefs = (phone = false) => {
    setLanguage('es');
    return renderIn(
      testApp({ guide: guide(), phone }),
      createElement(PreferencesView, { server: 'x' }),
    );
  };

  it('holds the switch and the way to the whole guide, after Revisiones', () => {
    const html = prefs();
    expect(html).toContain('Leer la guía completa…');
    expect(html).toContain('Guías en pantalla');
    expect(html.indexOf('Revisiones')).toBeLessThan(html.indexOf('Leer la guía completa…'));
  });

  it('says the key that opens it, on the computer', () => {
    const html = prefs();
    expect(html).toMatch(/<dt>\?<\/dt><dd>Abrir la guía<\/dd>/);
    expect(prefs(true)).not.toContain('Abrir la guía');
  });
});
