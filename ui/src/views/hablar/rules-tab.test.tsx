// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RulesView, RuleView } from '../../api.ts';
import { type App, AppTestProvider } from '../../app/context.tsx';
import { ago, NOW } from '../../derive/fixtures.ts';
import { setLanguage } from '../../i18n/i18n.ts';
import { ToastHost } from '../../kit/pop/toast.tsx';
import { hashOf, routeFromHash } from '../../selection.ts';
import { testApp } from '../../shell/test-app.ts';
import { buttonNamed, type Mounted, mount, press, settle, typeInto } from '../../test-dom.tsx';
import { HablarView } from './HablarView.tsx';

// «Reglas» as a tab of the assistant's view: beside Temas in the side panel (a third tab before
// 1240 px and on the phone), one list at a time, opened by an address, and written like the page.

const rule = (o: Partial<RuleView> & Pick<RuleView, 'ref' | 'text'>): RuleView => ({
  id: Number(o.ref.slice(1)),
  list: 'project',
  where: { kind: 'always' },
  added: { at: ago(5), by: { kind: 'person', name: 'you' } },
  sources: [],
  assistantWording: false,
  ...o,
});

const view: RulesView = {
  general: [rule({ ref: 'g1', list: 'general', text: 'Muéstrame capturas.' })],
  project: [rule({ ref: 'p1', text: 'Español neutro.' })],
  boards: [],
  limit: 20,
  batchAt: 10,
  said: [],
  made: [],
};

function server() {
  const sent: { method: string; path: string; body: unknown }[] = [];
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = String(input instanceof Request ? input.url : input);
    const path = new URL(url, 'http://127.0.0.1').pathname;
    const method = (init.method ?? 'GET').toUpperCase();
    const json = (value: unknown, status = 200) =>
      new Response(JSON.stringify(value), {
        status,
        headers: { 'content-type': 'application/json' },
      });
    if (method !== 'GET') {
      const body = typeof init.body === 'string' ? JSON.parse(init.body) : init.body;
      sent.push({ method, path, body });
      return json({ undo: { act: 7 } });
    }
    if (path.endsWith('/conversation'))
      return json({
        messages: [],
        more: false,
        takeovers: [],
        noteOrders: [],
        assistant: null,
        waiting: { count: 0, since: null },
      });
    if (path.endsWith('/rules/review'))
      return json({ state: 'none', changed: false, open: [], files: [] });
    if (path.endsWith('/rules/log')) return json({ comments: [] });
    if (path.endsWith('/rules')) return json(view);
    return json({ error: { code: 'not_found' } }, 404);
  });
  return sent;
}

let page: Mounted | undefined;

beforeEach(() => {
  setLanguage('es');
  window.localStorage.clear();
});
afterEach(() => {
  page?.unmount();
  page = undefined;
  vi.unstubAllGlobals();
  setLanguage('en');
});

async function open(route: Parameters<typeof HablarView>[0] = {}, app: Partial<App> = {}) {
  const sent = server();
  page?.unmount();
  page = mount(
    <AppTestProvider
      value={testApp({ now: NOW, route: { view: 'hablar', ...route } as App['route'], ...app })}
    >
      <HablarView {...route} />
      <ToastHost />
    </AppTestProvider>,
  );
  await settle();
  return { root: page.root, sent };
}

const tabs = (root: HTMLElement, list: string) => [
  ...root.querySelectorAll<HTMLElement>(`${list} [role="tab"]`),
];
const selected = (root: HTMLElement, list: string) =>
  tabs(root, list)
    .filter((tab) => tab.getAttribute('aria-selected') === 'true')
    .map((tab) => tab.textContent);
const texts = (root: HTMLElement) =>
  [...root.querySelectorAll('.rl-panel .rl-text')].map((each) => each.textContent);

describe('the addresses of the rules tab', () => {
  it('reads and writes the tab, a list and a rule, over the conversation, a topic or a turn', () => {
    for (const [hash, route] of [
      ['#/hablar/rules', { view: 'hablar', rules: {} }],
      ['#/hablar/rules/general', { view: 'hablar', rules: { list: 'general' } }],
      ['#/hablar/rules/p3', { view: 'hablar', rules: { list: 'project', rule: 'p3' } }],
      [
        '#/hablar/t12/rules/g2',
        { view: 'hablar', topic: 't12', rules: { list: 'general', rule: 'g2' } },
      ],
      ['#/hablar/42/rules', { view: 'hablar', turn: 42, rules: {} }],
      ['#/rules/log', { view: 'rules', log: true }],
    ] as const) {
      expect(routeFromHash(hash)).toEqual(route);
      expect(hashOf(route)).toBe(hash);
    }
  });
});

describe('the rules tab of the assistant view', () => {
  it('stands beside Temas, which is the default, and keeps the choice on the device', async () => {
    const first = await open();
    expect(tabs(first.root, '.hb-sidetabs').map((tab) => tab.textContent)).toEqual([
      'Temas',
      'Reglas',
    ]);
    expect(selected(first.root, '.hb-sidetabs')).toEqual(['Temas']);
    await press(tabs(first.root, '.hb-sidetabs')[1]);
    await settle();
    expect(texts(first.root)).toEqual(['Español neutro.']);
    const again = await open();
    expect(selected(again.root, '.hb-sidetabs')).toEqual(['Reglas']);
  });

  it('is a third tab of the narrow page and the phone, with no count on it', async () => {
    const { root } = await open();
    const names = tabs(root, '.hb-tabs').map((tab) => tab.textContent);
    expect(names).toEqual(['Conversación', 'Temas · 0', 'Reglas']);
    await press(tabs(root, '.hb-tabs')[2]);
    await settle();
    expect(selected(root, '.hb-tabs')).toEqual(['Reglas']);
    expect(texts(root)).toEqual(['Español neutro.']);
  });

  it('keeps a note about the project on the conversation alone below 1240 px', async () => {
    const offer = {
      phoneOffer: { paired: false, taken: true, notices: false },
      agents: [
        {
          name: 'codex',
          harness: null,
          holding: [],
          lastSeen: new Date(NOW).toISOString(),
          live: true,
        },
      ],
      guide: {
        on: false,
        seen: [],
        lastToldAt: null,
        updated: false,
        now: new Date(NOW).toISOString(),
      },
    } as Partial<App>;
    const told = await open({}, offer);
    expect(told.root.querySelector('.phonenote')).not.toBeNull();
    await press(tabs(told.root, '.hb-tabs')[2]);
    expect(told.root.querySelector('.phonenote')).toBeNull();
    await press(tabs(told.root, '.hb-tabs')[0]);
    expect(told.root.querySelector('.phonenote')).not.toBeNull();
  });

  it('shows one list at a time and adds to the one in view', async () => {
    const { root, sent } = await open({ rules: {} });
    expect(texts(root)).toEqual(['Español neutro.']);
    await press(buttonNamed(root, 'Generales'));
    expect(texts(root)).toEqual(['Muéstrame capturas.']);
    await press(buttonNamed(root, 'Agregar una regla'));
    await typeInto(root.querySelector('.rl-panel textarea'), 'Breve.');
    await press(buttonNamed(root, 'Guardar'));
    await settle();
    expect(sent.map(({ path, body }) => [path, body])).toEqual([
      ['/api/rules', { list: 'general', text: 'Breve.', where: {} }],
    ]);
  });

  it('opens from an address on the list that holds the rule, lit, and links the log', async () => {
    const { root } = await open({ rules: { list: 'general', rule: 'g1' } });
    expect(selected(root, '.hb-tabs')).toEqual(['Reglas']);
    expect(selected(root, '.hb-sidetabs')).toEqual(['Reglas']);
    expect(root.querySelector('.rl-panel [data-lit] .rl-text')?.textContent).toBe(
      'Muéstrame capturas.',
    );
    expect(root.querySelector('.rl-panel a[href="#/rules/log"]')?.textContent).toContain(
      'Bitácora',
    );
    // A link is no choice of the person's: the next visit opens on Temas.
    const after = await open();
    expect(selected(after.root, '.hb-sidetabs')).toEqual(['Temas']);
  });

  it('is read on the phone, and says where the rules are changed', async () => {
    const { root } = await open({ rules: {} }, { phone: true });
    expect(root.querySelector('.rl-panel .rl-more')).toBeNull();
    expect(buttonNamed(root, 'Agregar una regla')).toBeFalsy();
    expect(root.querySelector('.rl-panel')?.textContent).toContain('usa Otea en el equipo');
  });

  it.each([
    ['the list', 'Generales', 'Este proyecto'],
    ['the tab', 'Temas', 'Reglas'],
  ])(
    'keeps a half-written rule over a change of %s, until it is saved or cancelled',
    async (_, away, back) => {
      const { root } = await open({ rules: {} });
      await press(buttonNamed(root, 'Agregar una regla'));
      await typeInto(root.querySelector('.rl-panel textarea'), 'A medias');
      const go = async (name: string) =>
        press(
          [
            ...root.querySelectorAll<HTMLElement>('.hb-sidetabs [role="tab"], .rl-scope button'),
          ].find((each) => each.textContent === name),
        );
      await go(away);
      await go(back);
      await settle();
      const field = () => root.querySelector<HTMLTextAreaElement>('.rl-panel textarea');
      expect(field()?.value).toBe('A medias');
      await press(buttonNamed(root, 'Cancelar'));
      await go(away);
      await go(back);
      await settle();
      expect(field()).toBeNull();
    },
  );

  it('keeps a half-written change to a rule over another visit', async () => {
    const first = await open({ rules: {} });
    await press(first.root.querySelector('.rl-panel .rl-more'));
    await press(buttonNamed(document.body, 'Editar'));
    // The menu closes first, then acts.
    await vi.waitFor(() => expect(first.root.querySelector('.rl-edit')).not.toBeNull());
    await typeInto(first.root.querySelector('.rl-panel textarea'), 'A medias');
    const again = await open({ rules: {} });
    expect(again.root.querySelector<HTMLTextAreaElement>('.rl-panel textarea')?.value).toBe(
      'A medias',
    );
  });

  it('stays on the rules when the thread is used over an address that asked for them', async () => {
    const at = { rules: { list: 'project' as const, rule: 'p1' } };
    const { root } = await open(at);
    page?.render(
      <AppTestProvider value={testApp({ now: NOW, route: { view: 'hablar' } })}>
        <HablarView />
        <ToastHost />
      </AppTestProvider>,
    );
    await settle();
    expect(selected(root, '.hb-sidetabs')).toEqual(['Reglas']);
    expect(selected(root, '.hb-tabs')).toEqual(['Conversación']);
  });

  it('goes back to the conversation after the list already chosen was pressed', async () => {
    const { root } = await open({ rules: { list: 'project' } });
    await press(buttonNamed(root, 'Este proyecto'));
    page?.render(
      <AppTestProvider value={testApp({ now: NOW, route: { view: 'hablar' } })}>
        <HablarView />
        <ToastHost />
      </AppTestProvider>,
    );
    await settle();
    expect(selected(root, '.hb-tabs')).toEqual(['Conversación']);
  });

  it('keeps a note that asks in sight with the rules chosen and a topic open', async () => {
    const pending = { entries: [{ kind: 'note' }] } as unknown as App['pending'];
    const { root } = await open({ topic: 't3', rules: {} }, { pending });
    expect(root.querySelector('.hb-side .tm-notesline')?.textContent).toContain('1');
    expect(root.querySelector('.hb-side .tm-ask')).not.toBeNull();
  });

  it('follows a link to a rule that moved to the other list, and says when one is gone', async () => {
    view.moved = { p9: 'g1' };
    await open({ rules: { list: 'project', rule: 'p9' } });
    expect(window.location.hash).toBe('#/hablar/rules/g1');
    delete view.moved;

    const gone = await open({ rules: { list: 'project', rule: 'p9' } });
    expect(gone.root.querySelector('.rl-panel')?.textContent).toContain('Esa regla ya no está');
  });
});
