// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type App, AppTestProvider } from '../../app/context.tsx';
import { ago, item, NOW } from '../../derive/fixtures.ts';
import { setLanguage } from '../../i18n/i18n.ts';
import { testApp } from '../../shell/test-app.ts';
import { TocaView } from './TocaView.tsx';

// A tap meant for one item never opens another. Approving (or an agent's live update) takes a row
// out of Te toca or brings one in, and the rows under it move: a tap aimed at the old layout would
// land on the item that took the place (a send-back for CHA-11 went to CHA-9 in a field study).
// A row that has just moved under the pointer does not answer a tap until it has been still a
// moment; a row that did not move answers at once, and the keys act on the focused row itself.

const GUARD = 800;
let opened: string[];
let unmount: () => void;
let draw: (all: ReturnType<typeof item>[]) => void;

beforeEach(() => {
  vi.useFakeTimers({
    toFake: ['setTimeout', 'clearTimeout', 'performance', 'requestAnimationFrame'],
  });
  vi.stubGlobal(
    'fetch',
    async () =>
      new Response('{}', { status: 404, headers: { 'content-type': 'application/json' } }),
  );
  opened = [];
  const host = document.createElement('div');
  document.body.append(host);
  const react = createRoot(host);
  draw = (all) => {
    const app: App = testApp({
      now: NOW,
      all,
      openItem: (id: string) => void opened.push(id),
    });
    act(() => {
      react.render(
        <AppTestProvider value={app}>
          <TocaView />
        </AppTestProvider>,
      );
    });
  };
  unmount = () => {
    act(() => react.unmount());
    host.remove();
  };
  // The lists draw once the page has been up a while.
  draw([
    item({ id: 'CHA-9', title: 'Nine', turn: 'human', updatedAt: ago(30) }),
    item({ id: 'CHA-10', title: 'Ten', turn: 'human', updatedAt: ago(20) }),
    item({ id: 'CHA-11', title: 'Eleven', turn: 'human', updatedAt: ago(10) }),
  ]);
});

afterEach(() => {
  unmount();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  setLanguage('en');
});

const row = (id: string) => document.querySelector<HTMLElement>(`.row[data-k="${id}"]`);
const tap = (id: string) => {
  const el = row(id);
  if (!el) throw new Error(`no row ${id}`);
  // A pointer's click carries its count; the keys' and a screen reader's carry none.
  act(() => void el.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 })));
};
const wait = (ms: number) => act(() => void vi.advanceTimersByTime(ms));

describe('Te toca, rows that move under the pointer', () => {
  it('a tap on a row that took the place of another one waits until it has been still', () => {
    wait(2000);
    const rows = [...document.querySelectorAll<HTMLElement>('.row')].map((r) => r.dataset.k);
    expect(rows).toHaveLength(3);
    const [first, second] = rows as [string, string, string];
    // The first row is approved elsewhere: it leaves and the two under it move up.
    draw(
      [
        item({ id: 'CHA-9', title: 'Nine', turn: 'human', updatedAt: ago(30) }),
        item({ id: 'CHA-10', title: 'Ten', turn: 'human', updatedAt: ago(20) }),
        item({ id: 'CHA-11', title: 'Eleven', turn: 'human', updatedAt: ago(10) }),
      ].filter((it) => it.id !== first),
    );
    tap(second);
    expect(opened).toEqual([]);
    wait(GUARD);
    tap(second);
    expect(opened).toEqual([second]);
  });

  it('a row that did not move answers at once, and so does the key on a focused one', () => {
    wait(2000);
    const rows = [...document.querySelectorAll<HTMLElement>('.row')].map((r) => r.dataset.k);
    const last = rows[rows.length - 1] as string;
    const firstId = rows[0] as string;
    // The last row leaves: nothing above it moves.
    draw(
      [
        item({ id: 'CHA-9', title: 'Nine', turn: 'human', updatedAt: ago(30) }),
        item({ id: 'CHA-10', title: 'Ten', turn: 'human', updatedAt: ago(20) }),
        item({ id: 'CHA-11', title: 'Eleven', turn: 'human', updatedAt: ago(10) }),
      ].filter((it) => it.id !== last),
    );
    tap(firstId);
    expect(opened).toEqual([firstId]);
  });

  it('a key on a focused row that moved still acts on that row', () => {
    wait(2000);
    const rows = [...document.querySelectorAll<HTMLElement>('.row')].map((r) => r.dataset.k);
    const [first, second] = rows as [string, string, string];
    draw(
      [
        item({ id: 'CHA-9', title: 'Nine', turn: 'human', updatedAt: ago(30) }),
        item({ id: 'CHA-10', title: 'Ten', turn: 'human', updatedAt: ago(20) }),
        item({ id: 'CHA-11', title: 'Eleven', turn: 'human', updatedAt: ago(10) }),
      ].filter((it) => it.id !== first),
    );
    const el = row(second);
    act(
      () => void el?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })),
    );
    expect(opened).toEqual([second]);
  });
});
