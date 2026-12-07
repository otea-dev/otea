// @vitest-environment happy-dom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setLanguage } from '../../i18n/i18n.ts';
import { type Mounted, mount } from '../../test-dom.tsx';
import type { Evidence } from '../../types.ts';
import { JsonFileView } from './FileViews.tsx';

// Round rc13 (D-627c8c): the evidence text of a review read «cargando…» for as long as the page lived
// when the server was slow to answer. A text that does not come in time says so and offers to ask
// again, as a picture does.

const file = (id: number): Evidence => ({
  id,
  itemId: 'CAM-3',
  role: 'single',
  module: null,
  kind: 'file',
  filename: 'datos.json',
  contentType: 'application/json',
  size: 12,
  sha256: 'b'.repeat(64),
  caption: null,
  createdAt: '2026-12-01T10:00:00Z',
  actor: { kind: 'agent', name: 'brush' },
  channel: 'cli',
});

let page: Mounted | undefined;
beforeEach(() => {
  setLanguage('es');
  vi.useFakeTimers();
});
afterEach(() => {
  page?.unmount();
  page = undefined;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  setLanguage('en');
});

const later = async (ms: number) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};

describe('a text that is slow to come', () => {
  it('stops saying it loads, and a retry brings it when the server answers', async () => {
    let asked = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(() => {
        asked += 1;
        // The first answer never comes; the second is prompt.
        return asked === 1
          ? new Promise<Response>(() => undefined)
          : Promise.resolve(new Response('{"hola": 1}'));
      }),
    );
    page = mount(<JsonFileView evidence={file(901)} />);
    await later(100);
    expect(page.root.textContent).toMatch(/cargando/i);

    await later(60_000);
    expect(page.root.textContent).not.toMatch(/cargando/i);
    expect(page.root.textContent).toMatch(/no se pudo cargar/i);
    const retry = [...page.root.querySelectorAll('button')].find((b) =>
      /reintentar/i.test(b.textContent ?? ''),
    );
    expect(retry).toBeDefined();

    await act(async () => retry?.click());
    await later(100);
    expect(asked).toBe(2);
    expect(page.root.textContent).toContain('hola');
  });
});
