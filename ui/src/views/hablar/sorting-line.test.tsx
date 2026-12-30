// @vitest-environment happy-dom
import { act, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppTestProvider } from '../../app/context.tsx';
import type { ConversationView } from '../../conversation.ts';
import { ago, NOW } from '../../derive/fixtures.ts';
import { setLanguage } from '../../i18n/i18n.ts';
import { testApp } from '../../shell/test-app.ts';
import { type Mounted, mount, settle, typeInto } from '../../test-dom.tsx';
import type { TopicView } from '../../topics.ts';
import { HablarView } from './HablarView.tsx';

// The line over the list of topics that says the older conversation is being sorted: what the server
// read (`sorting`, beside the topics), said once, gone by itself when it is done, and in no count.

type Sorting = 'working' | 'waiting' | 'connect' | null;

const music: TopicView = {
  id: 't1',
  name: 'Música del bosque',
  nameBy: 'assistant',
  nameAt: ago(60),
  turns: 2,
  messages: 4,
  firstAt: ago(60 * 24 * 90),
  lastAt: ago(30),
  days: [{ day: '2026-11-11', messages: 4 }],
  items: [],
  standing: { key: 'said', at: ago(30), by: 'assistant', said: 'Propongo flauta' },
  group: 'other',
};

const LISTENING = { name: 'quill', state: 'listening', since: null, pending: 0 } as const;

// What the server answers now; a test changes it, then the page reads again on its next version.
const server = { sorting: null as Sorting, topics: [music] as TopicView[] };

function stub() {
  vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
    const url = new URL(String(input instanceof Request ? input.url : input), 'http://x');
    const json = (value: unknown) =>
      new Response(JSON.stringify(value), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    if (url.pathname.endsWith('/conversation/topics'))
      return json({
        topics: server.topics,
        totals: { topics: server.topics.length, turns: 0, messages: 0, noTopic: 0 },
        hits: [],
        loose: [],
        looseTotal: 0,
        sorting: server.sorting,
      });
    if (url.pathname.endsWith('/conversation')) {
      const view: ConversationView = {
        messages: [],
        more: false,
        takeovers: [],
        renewals: [],
        noteOrders: [],
        assistant: LISTENING,
        waiting: { count: 0, since: null },
      };
      return json(view);
    }
    if (url.pathname.endsWith('/bandeja')) return json({ entries: [] });
    return json({ error: { code: 'not_found' } });
  });
}

let bump: () => void = () => undefined;
function Desk() {
  const [version, setVersion] = useState(1);
  bump = () => setVersion((n) => n + 1);
  return (
    <AppTestProvider
      value={testApp({
        now: NOW,
        version,
        assistant: {
          ...LISTENING,
          waiting: { count: 0, since: null, messages: 0, notes: 0, reports: 0 },
        },
      })}
    >
      <HablarView />
    </AppTestProvider>
  );
}

let page: Mounted | undefined;
beforeEach(() => {
  setLanguage('es');
  server.sorting = null;
  server.topics = [music];
  stub();
});
afterEach(() => {
  page?.unmount();
  page = undefined;
  vi.unstubAllGlobals();
  setLanguage('en');
});

async function open() {
  page = mount(<Desk />);
  await settle();
  await settle();
  return page.root;
}
const lines = (root: ParentNode) =>
  [...root.querySelectorAll<HTMLElement>('.tm-sort [role=status]')].map((el) =>
    el.textContent?.replace(/\s+/g, ' ').trim(),
  );
const later = (ms: number) =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });

describe('the sorting line over the list of topics', () => {
  it('says what the server read in each state, once', async () => {
    for (const [sorting, words] of [
      ['working', 'Tu asistente está ordenando lo anterior'],
      ['waiting', 'Tu asistente va a ordenar lo anterior cuando no tenga nada pendiente'],
      ['connect', 'Conecta tu asistente y ordena lo anterior por temas'],
    ] as const) {
      server.sorting = sorting;
      const root = await open();
      expect(lines(root), sorting).toEqual([words]);
      page?.unmount();
    }
  });

  it('says it in English too', async () => {
    setLanguage('en');
    server.sorting = 'working';
    const root = await open();
    expect(lines(root)).toEqual(['Your assistant is sorting what came before']);
  });

  it('says nothing when there is nothing to sort or it will not be offered again', async () => {
    server.sorting = null;
    const root = await open();
    expect(root.querySelector('.tm-sort')).toBeNull();
    // The list itself is there.
    expect(root.textContent).toContain('Música del bosque');
  });

  it('changes its words and goes by itself on an open desk, with no reload', async () => {
    server.sorting = 'waiting';
    const root = await open();
    expect(lines(root)).toEqual([
      'Tu asistente va a ordenar lo anterior cuando no tenga nada pendiente',
    ]);
    const node = root.querySelector('.tm-sort [role=status]');

    // The assistant takes a batch: the same line says it works.
    server.sorting = 'working';
    await act(async () => bump());
    await later(1_700);
    await settle();
    expect(lines(root)).toEqual(['Tu asistente está ordenando lo anterior']);
    // It is the same element: a screen reader hears the change, not a new line.
    expect(root.querySelector('.tm-sort [role=status]')).toBe(node);

    // It is done: the line leaves, gently, and then is gone.
    server.sorting = null;
    await act(async () => bump());
    await later(1_700);
    await settle();
    await later(900);
    expect(root.querySelector('.tm-sort')).toBeNull();
  }, 15_000);

  it('counts for nothing: the tab says the topics, no mark of it anywhere, and a search is not interrupted by it', async () => {
    server.sorting = 'working';
    const root = await open();
    const tabs = [...root.querySelectorAll('.hb-tabs [role=tab]')].map((tab) =>
      tab.textContent?.trim(),
    );
    expect(tabs).toEqual(['Conversación', 'Temas · 1', 'Reglas']);
    // Not a badge, a count or an unread mark: the line is the only thing that says it.
    expect(root.querySelectorAll('.tm-sort').length).toBe(1);
    expect(root.querySelector('.tm-sort [class*=badge], .tm-sort [class*=unread]')).toBeNull();

    // While the person searches, the list is theirs: the line steps aside.
    const search = root.querySelector<HTMLInputElement>('.tm-search input');
    await typeInto(search, 'bosque');
    await later(1_200);
    await settle();
    expect(root.querySelector('.tm-sort')).toBeNull();
  });
});
