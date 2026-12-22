// @vitest-environment happy-dom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setLanguage } from '../../../i18n/i18n.ts';
import type { QueuedCapture } from '../../../offline/capture-queue.ts';
import { type Mounted, mount, settle, typeInto } from '../../../test-dom.tsx';
import type { Evidence } from '../../../types.ts';
import { PhoneReview, type PhoneReviewProps } from './PhoneReview.tsx';

const queue = vi.hoisted(() => ({ captures: [] as unknown[] }));
vi.mock('../../../offline/queue-store.ts', () => ({
  queueAvailable: () => true,
  useQueue: () => ({ captures: queue.captures }),
  enqueue: async (capture: unknown) => {
    queue.captures = [...queue.captures, capture];
    return { ok: true };
  },
  flushQueue: async () => undefined,
  discard: async (id: string) => {
    queue.captures = queue.captures.filter((c) => (c as QueuedCapture).id !== id);
  },
}));

const file = (id: number, name: string, sha: string): Evidence => ({
  id,
  itemId: 'CAM-3',
  role: 'single',
  module: null,
  kind: 'log',
  filename: name,
  contentType: 'text/plain',
  size: 10,
  sha256: sha,
  caption: null,
  createdAt: '2026-01-01T00:00:00Z',
  actor: { kind: 'agent', name: 'brush' },
  channel: 'cli',
});

// Round 1 had two logs; round 2 changed both and added a third.
const files = [
  file(1, 'build.log', 'a'),
  file(2, 'e2e.log', 'b'),
  file(3, 'build.log', 'c'),
  file(4, 'e2e.log', 'd'),
  file(5, 'smoke.log', 'e'),
];
const roundOf = new Map([
  [1, 1],
  [2, 1],
  [3, 2],
  [4, 2],
  [5, 2],
]);

let page: Mounted | undefined;
let posted: { url: string; body: unknown }[] = [];
const approve = vi.fn();
const back = vi.fn(async () => null);

beforeEach(() => {
  setLanguage('es');
  posted = [];
  queue.captures = [];
  approve.mockClear();
  back.mockClear();
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (init?.method === 'POST') {
      posted.push({ url, body: JSON.parse(String(init.body)) });
      return new Response('{}');
    }
    const round = url.includes('round=2') ? [3, 4, 5] : [1, 2];
    return new Response(
      JSON.stringify({
        items: round.map((id) => ({
          evidence: id,
          sha256: files[id - 1]?.sha256,
          changed: true,
          mark: { seen: false, seenAt: null, verdict: null },
          facts: { state: 'ready' },
        })),
      }),
    );
  });
});
afterEach(() => {
  page?.unmount();
  page = undefined;
  vi.unstubAllGlobals();
  setLanguage('en');
});

async function open(over: Partial<PhoneReviewProps> = {}) {
  page = mount(
    <PhoneReview
      open
      onClose={() => undefined}
      files={files}
      roundOf={roundOf}
      at={2}
      canNote
      renderFile={(f) => <p data-file={f.id}>{f.filename}</p>}
      decide={{
        seen: 0,
        notices: ['El asistente: revisa el pie.'],
        approve: { label: 'Aprobar', onClick: approve },
        back: { label: 'Devolver', direct: true, onClick: back },
      }}
      {...over}
    />,
  );
  await settle();
}
const root = () => document.querySelector<HTMLElement>('.rvp') as HTMLElement;
const button = (text: string | RegExp) =>
  [...root().querySelectorAll<HTMLButtonElement>('button')].find((b) => {
    const said = b.getAttribute('aria-label') ?? b.textContent ?? '';
    return typeof text === 'string' ? said === text : text.test(said);
  });
const press = async (text: string | RegExp) => {
  await act(async () => button(text)?.click());
  await settle();
};
const shownFiles = () =>
  [...root().querySelectorAll('[data-file]')].map((p) => p.getAttribute('data-file'));
const NOTES = /^(Notas|\d+ notas?)$/;
const inSheet = (text: string) =>
  [...root().querySelectorAll<HTMLButtonElement>('.rvp-sheet button')].find(
    (b) => b.textContent === text,
  );
async function leaveNote(words: string) {
  await press(NOTES);
  await act(async () => inSheet('Anotar el archivo')?.click());
  await typeInto(root().querySelector('textarea'), words);
  await press('Guardar nota');
}

describe('the review on a phone', () => {
  it('shows one file at a time and walks with the thumb', async () => {
    await open();
    expect(shownFiles()).toEqual(['3']);
    expect(root().querySelector('.rvp-at')?.textContent).toBe('1 de 3');
    await press('Siguiente');
    expect(shownFiles()).toEqual(['4']);
  });

  it('counts the files left, and keeps what was judged on the server', async () => {
    await open();
    await press('Está bien');
    expect(root().querySelector('.rvp-pill')?.textContent).toContain('quedan 2 de 3 archivos');
    expect(posted).toContainEqual({
      url: '/api/items/CAM-3/review-marks',
      body: { evidence: 3, seen: true, verdict: 'ok', round: 2 },
    });
  });

  it('says the advice beside Aprobar, and what was not looked at before a second press', async () => {
    await open();
    expect(root().querySelector('.rvp-says')?.textContent).toContain('El asistente');
    await press('Aprobar');
    expect(approve).not.toHaveBeenCalled();
    expect(root().querySelector('.rvp-says')?.textContent).toContain('No revisaste');
    expect(button('Aprobar igual')?.disabled).toBe(false);
    await press('Aprobar igual');
    expect(approve).toHaveBeenCalledTimes(1);
  });

  it('keeps a note written with no connection in the phone’s queue, and says so', async () => {
    await open({ offline: true });
    expect(button('Aprobar')?.disabled).toBe(true);
    expect(button(/^Devolver/)?.disabled).toBe(true);
    await leaveNote('El pie queda tapado');
    expect(queue.captures).toMatchObject([
      { review: { item: 'CAM-3', text: 'El pie queda tapado', anchor: { evidence: 3 } } },
    ]);
    expect(posted.filter((p) => p.url.endsWith('/notes'))).toEqual([]);
    expect(root().textContent).toContain('en cola');
  });

  it('does not send back while a note still waits in the queue', async () => {
    await open({ offline: true });
    await leaveNote('Falta la cola');
    page?.unmount();
    await open({ offline: false });
    // The same note, still waiting.
    await press(/^Devolver/);
    expect(back).not.toHaveBeenCalled();
    expect(root().querySelector('.rvp-says')?.textContent).toContain('1 nota en cola');
  });

  it('sends a note at once with the computer there, and sends back with it', async () => {
    await open();
    await leaveNote('Falta la cola');
    expect(posted.filter((p) => p.url.endsWith('/items/CAM-3/notes'))).toHaveLength(1);
    await press(/^Devolver/);
    expect(back).toHaveBeenCalledWith(1);
  });

  it('says on the card when a queued note was refused, without opening the notes', async () => {
    queue.captures = [
      { id: 'cap-old', review: { item: 'CAM-3', text: 'vieja' }, refused: 'the item is closed' },
    ];
    await open();
    expect(root().querySelector('.rvp-says')?.textContent).toContain('1 nota no se envió');
  });

  it('says it when no note can be left from here, instead of doing nothing', async () => {
    await open({ canNote: false });
    await press(NOTES);
    expect(inSheet('Anotar el archivo')).toBeUndefined();
    await press('Cerrar');
    await press('Hay que cambiarlo');
    expect(root().querySelector('textarea')).toBeNull();
    expect(root().querySelector('.rvp-says')?.textContent).toContain(
      'Desde aquí no se pueden dejar notas',
    );
  });

  it('keeps the note box above the keyboard', async () => {
    const listeners = new Set<() => void>();
    const viewport = {
      height: 800,
      offsetTop: 0,
      addEventListener: (_: string, fn: () => void) => void listeners.add(fn),
      removeEventListener: (_: string, fn: () => void) => void listeners.delete(fn),
    };
    vi.stubGlobal('visualViewport', viewport);
    vi.stubGlobal('innerHeight', 800);
    await open();
    await act(async () => {
      viewport.height = 460;
      for (const fn of listeners) fn();
    });
    expect(root().style.getPropertyValue('--kb')).toBe('340px');
    expect(root().dataset.keyboard).toBe('true');
  });
});
