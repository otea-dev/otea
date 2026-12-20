import { createElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { GUIDE_IDS, type GuideSeen, type GuideView } from '../../../src/core/guide.ts';
import { item } from '../derive/fixtures.ts';
import { setLanguage } from '../i18n/i18n.ts';
import { PreferencesView } from '../shell/PreferencesView.tsx';
import { renderIn, testApp } from '../shell/test-app.ts';
import { GuidePage } from './GuidePage.tsx';

afterEach(() => setLanguage('en'));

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
    const html = page();
    const order = GUIDE_IDS.map((id) => html.indexOf(`data-m="${id}"`));
    expect(order.every((at) => at >= 0)).toBe(true);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    // Two groups hold them today; the ones nothing is built for are not drawn.
    expect(html).toContain('Empezar');
    expect(html).toContain('Primeros pasos');
    expect(html).not.toContain('Más adelante');
    expect(html).not.toContain('Novedades');
    expect((html.match(/<article/g) ?? []).length).toBe(GUIDE_IDS.length);
  });

  it('reads each moment in the words its box says', () => {
    const html = page();
    expect(html).toContain('Empieza por tu asistente');
    expect(html).toContain('Tu primera revisión');
    expect(html).toContain('Aprueba, o devuelve con comentarios');
  });

  // The owner's change: no «Ya lo habías hecho». What was seen or is known carries the check in its
  // node, with its date on hover and for a screen reader.
  it('marks a moment seen, told or known, with the check in its node and its date, never in words', () => {
    const html = page({
      guide: guide([
        { id: 'board', at: '2026-12-03T10:00:00Z', how: 'told' },
        { id: 'review', at: '2026-12-04T10:00:00Z', how: 'known' },
      ]),
    });
    expect(html).not.toContain('Ya lo habías hecho');
    expect(html).not.toContain('You had already done it');
    for (const id of ['board', 'review']) {
      const article = html.slice(html.indexOf(`data-m="${id}"`)).split('</article>')[0] ?? '';
      expect(article).toContain('class="gs-node"');
      expect(article).toMatch(/title="Vista el /);
      expect(article).toMatch(/aria-label="Vista el /);
      expect(article).toContain('<svg');
    }
    const unseen = html.slice(html.indexOf('data-m="toca"')).split('</article>')[0] ?? '';
    expect(unseen).not.toContain('gs-node');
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
    const html = page({
      assistant: { name: 'quill', state: 'listening', since: null, pending: 0 } as never,
      ownBoards: true,
      collections: [{ name: 'Cambios' } as never],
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

  it('has the switch, «Que vuelvan a salir» once something was seen, and says how the guides stay', () => {
    const none = page();
    expect(none).toContain('role="switch"');
    expect(none).toContain('aria-checked="true"');
    expect(none).not.toContain('Que vuelvan a salir');
    const some = page({
      guide: guide([{ id: 'board', at: '2026-12-03T10:00:00Z', how: 'told' }], false),
    });
    expect(some).toContain('Que vuelvan a salir');
    expect(some).toContain('aria-checked="false"');
    expect(some).toContain('No sale ninguna sola. Aquí siguen todas');
  });

  it('is the same page on a phone, and in English', () => {
    const phone = page({ phone: true });
    expect((phone.match(/<article/g) ?? []).length).toBe(GUIDE_IDS.length);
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
