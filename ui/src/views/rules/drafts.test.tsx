// @vitest-environment happy-dom

import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RulesView, RuleView } from '../../api.ts';
import { type App, AppTestProvider } from '../../app/context.tsx';
import { ago, NOW } from '../../derive/fixtures.ts';
import { setLanguage } from '../../i18n/i18n.ts';
import { ToastHost } from '../../kit/pop/toast.tsx';
import { testApp } from '../../shell/test-app.ts';
import { buttonNamed, type Mounted, mount, press, settle, typeInto } from '../../test-dom.tsx';
import { RuleLines } from './RulesPage.tsx';

// What the person is writing in a rule's editor is never lost, doubled or sent over words they have
// not seen. Each test has a project of its own: the drafts are kept by project.

const rule = (ref: string, text: string): RuleView => ({
  id: Number(ref.slice(1)),
  ref,
  text,
  list: 'project',
  where: { kind: 'always' },
  added: { at: ago(5), by: { kind: 'person', name: 'you' } },
  sources: [],
  assistantWording: false,
});

type Sent = { method: string; path: string; body: Record<string, unknown> };

let project: RuleView[] = [];
let sent: Sent[] = [];
// Set: each write waits here until it is let through.
let held: (() => void)[] | undefined;
let page: Mounted | undefined;
let count = 0;
let id = '';

const view = (): RulesView => ({
  general: [],
  project,
  boards: [],
  limit: 20,
  batchAt: 10,
  said: [],
  made: [],
});

beforeEach(() => {
  setLanguage('es');
  window.localStorage.clear();
  project = [];
  sent = [];
  held = undefined;
  id = `drafts-${++count}`;
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const path = new URL(String(input), 'http://127.0.0.1').pathname;
    const method = init.method ?? 'GET';
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    sent.push({ method, path, body });
    if (held) await new Promise<void>((resolve) => held?.push(resolve));
    const ref = method === 'POST' ? `p${project.length + 1}` : (path.split('/').pop() as string);
    const written = rule(ref, String(body.text));
    project = [...project.filter((each) => each.ref !== ref), written];
    return new Response(JSON.stringify({ rule: written, undo: { list: 'project', act: 1 } }), {
      headers: { 'content-type': 'application/json' },
    });
  });
});

afterEach(() => {
  page?.unmount();
  page = undefined;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  setLanguage('en');
});

const tree = (app: Partial<App>) => (
  <AppTestProvider value={testApp({ now: NOW, project: { id, name: 'H', icon: null }, ...app })}>
    <RuleLines list="project" view={view()} log={[]} canEdit changed={() => undefined} />
    <ToastHost />
  </AppTestProvider>
);

async function show(app: Partial<App> = {}) {
  page?.unmount();
  page = mount(tree(app));
  await settle();
  return page.root;
}

// The same page told again, as after a live reread.
async function reread(app: Partial<App> = {}) {
  await act(async () => page?.render(tree(app)));
  await settle();
}

const boxes = () => [...(page?.root.querySelectorAll<HTMLTextAreaElement>('textarea') ?? [])];
const values = () => boxes().map((box) => box.value);
const named = (text: string) => buttonNamed(page?.root as HTMLElement, text);

async function enter(box: HTMLTextAreaElement | undefined) {
  await act(async () => {
    box?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  });
  await settle();
}

async function edit(text: string) {
  await press(
    [...(page?.root.querySelectorAll('.rl-more') ?? [])].find((each) =>
      each.getAttribute('aria-label')?.includes(text),
    ),
  );
  await press(buttonNamed(document.body, 'Editar'));
  // The menu closes first, then acts.
  await vi.waitFor(() => expect(values()).toContain(text));
}

async function letThrough() {
  const waiting = held ?? [];
  held = undefined;
  await act(async () => {
    for (const resolve of waiting) resolve();
  });
  await settle();
  await reread();
}

const stored = () => window.localStorage.getItem(`otea.rule.${id}.project`);

// Another tab of the same browser writes the drafts.
async function otherTab(value: string | null) {
  const key = `otea.rule.${id}.project`;
  const oldValue = stored();
  if (value === null) window.localStorage.removeItem(key);
  else window.localStorage.setItem(key, value);
  await act(async () => {
    window.dispatchEvent(new StorageEvent('storage', { key, oldValue, newValue: value }));
  });
}

describe('a rule being written', () => {
  it.each(['full', 'blocked'])(
    'stays on screen when storage is %s and another editor is typed in',
    async (how) => {
      project = [rule('p1', 'Vieja.')];
      await show();
      await press(named('Agregar una regla'));
      await typeInto(boxes()[0], 'Antes.');
      // Full: it reads, and refuses every write. Blocked: it cannot even be reached.
      const real = window.localStorage;
      const full = {
        getItem: (key: string) => real.getItem(key),
        removeItem: (key: string) => real.removeItem(key),
        setItem: () => {
          throw new Error('quota');
        },
      } as unknown as Storage;
      vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => {
        if (how === 'blocked') throw new Error('blocked');
        return full;
      });
      await typeInto(boxes()[0], 'Nueva regla.');
      await edit('Vieja.');
      await typeInto(boxes()[0], 'Vieja corregida.');
      expect(values()).toEqual(['Vieja corregida.', 'Nueva regla.']);
    },
  );

  it('shows the kept draft when the project is known only after the rules', async () => {
    window.localStorage.setItem(
      `otea.rule.${id}.project`,
      JSON.stringify({
        add: { text: 'Guardada.', kind: 'always', chosen: [], topics: '' },
        edit: {},
      }),
    );
    await show({ project: undefined as never });
    expect(Object.keys(window.localStorage)).toEqual([`otea.rule.${id}.project`]);
    await reread();
    expect(values()).toEqual(['Guardada.']);
  });

  it('keeps both the kept words and those typed before the project was known', async () => {
    window.localStorage.setItem(
      `otea.rule.${id}.project`,
      JSON.stringify({
        add: { text: 'Guardada.', kind: 'always', chosen: [], topics: '' },
        edit: {},
      }),
    );
    await show({ project: undefined as never });
    await press(named('Agregar una regla'));
    await typeInto(boxes()[0], 'Tecleada.');
    expect(Object.keys(window.localStorage)).toEqual([`otea.rule.${id}.project`]);
    await reread();
    expect(values()).toEqual(['Guardada. Tecleada.']);
    expect(stored()).toContain('Guardada. Tecleada.');
  });

  it('cannot be sent twice by leaving and coming back while it is being saved', async () => {
    held = [];
    await show();
    await press(named('Agregar una regla'));
    await typeInto(boxes()[0], 'Una.');
    await press(named('Guardar'));
    await show();
    expect(named('Guardar')?.disabled).toBe(true);
    await enter(boxes()[0]);
    await letThrough();
    expect(sent).toHaveLength(1);
    expect(values()).toEqual([]);
  });

  it('keeps the words typed after Guardar, and saves them over the rule it added', async () => {
    held = [];
    await show();
    await press(named('Agregar una regla'));
    await typeInto(boxes()[0], 'Una.');
    await press(named('Guardar'));
    await typeInto(boxes()[0], 'Una y otra.');
    await letThrough();
    expect(values()).toEqual(['Una y otra.']);
    await press(named('Guardar'));
    expect(sent.map(({ method, path }) => `${method} ${path}`)).toEqual([
      'POST /api/rules',
      'PUT /api/rules/p1',
    ]);
    expect(sent[1]?.body.was).toEqual({ text: 'Una.', where: { kind: 'always' } });
  });

  it('keeps the words typed after Guardar in a change, left and come back to', async () => {
    project = [rule('p1', 'Vieja.')];
    held = [];
    await show();
    await edit('Vieja.');
    await typeInto(boxes()[0], 'Nueva.');
    await press(named('Guardar'));
    await show();
    expect(named('Guardar')?.disabled).toBe(true);
    await typeInto(boxes()[0], 'Nueva del todo.');
    await letThrough();
    expect(values()).toEqual(['Nueva del todo.']);
    expect(page?.root.textContent).not.toContain('Mientras la editabas');
    await press(named('Guardar'));
    expect(sent[1]?.body.was).toEqual({ text: 'Nueva.', where: { kind: 'always' } });
  });

  it('is closed here when another tab saves or cancels it', async () => {
    await show();
    await press(named('Agregar una regla'));
    await typeInto(boxes()[0], 'Una.');
    await otherTab(null);
    expect(values()).toEqual([]);
    expect(stored()).toBeNull();
  });

  it('follows the other tab, but keeps the words it did not save', async () => {
    await show();
    await press(named('Agregar una regla'));
    await typeInto(boxes()[0], 'Una.');
    const add = (text: string) =>
      JSON.stringify({ add: { text, kind: 'always', chosen: [], topics: '' }, edit: {} });
    await otherTab(add('Una en la otra.'));
    expect(values()).toEqual(['Una en la otra.']);
    await typeInto(boxes()[0], 'Solo de esta.');
    // The other tab never saw those words: it writes its own and saves it.
    window.localStorage.setItem(`otea.rule.${id}.project`, add('De la otra.'));
    await otherTab(null);
    expect(values()).toEqual(['Solo de esta.']);
  });

  it('is saved over a newer version only by pressing «Guardar igual» for it', async () => {
    project = [rule('p1', 'Vieja.')];
    await show();
    await edit('Vieja.');
    await typeInto(boxes()[0], 'Mía.');
    const before = named('Guardar');
    project = [rule('p1', 'De otro.')];
    await reread({ version: 2 });
    await enter(boxes()[0]);
    expect(sent).toEqual([]);
    // A press on its way to «Guardar» does not land on «Guardar igual».
    await act(async () => before?.click());
    expect(sent).toEqual([]);
    await press(named('Guardar igual'));
    expect(sent[0]?.body.was).toEqual({ text: 'De otro.', where: { kind: 'always' } });
  });
});
