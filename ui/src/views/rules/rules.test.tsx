// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SaidNow } from '../../../../src/app/rules.ts';
import type { ItemRules, LogComment, ReviewView, RulesView, RuleView } from '../../api.ts';
import { type App, AppTestProvider } from '../../app/context.tsx';
import type { Message } from '../../conversation.ts';
import { ago, NOW, officialType } from '../../derive/fixtures.ts';
import { setLanguage } from '../../i18n/i18n.ts';
import { ToastHost } from '../../kit/pop/toast.tsx';
import { testApp } from '../../shell/test-app.ts';
import { buttonNamed, type Mounted, mount, press, settle, typeInto } from '../../test-dom.tsx';
import type { CollectionView, ItemView } from '../../types.ts';
import { ItemSheet } from '../detail/ItemSheet.tsx';
import { forgetRuleDrafts } from './drafts.ts';
import { RulesReceived, receivedSummary } from './ItemRules.tsx';
import { RuleSaid, RulesRead } from './RuleSaid.tsx';
import { RulesPage } from './RulesPage.tsx';
import { writerWords } from './words.ts';

// «Reglas» as the person meets it: the two lists and the log, what they may change here and on the
// phone, and the rules an item's agent was given.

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
  project: [
    rule({
      ref: 'p1',
      text: 'Español neutro.',
      where: { kind: 'topics', topics: ['textos'] },
      added: { at: ago(5), by: { kind: 'assistant', name: 'quill' } },
      assistantWording: true,
    }),
    rule({ ref: 'p2', text: 'Prueba tres provincias.', where: { kind: 'boards', boards: [] } }),
  ],
  boards: [{ collection: 'Errores', name: 'Errores' }],
  limit: 20,
  batchAt: 10,
  said: [],
  made: [],
};

const comment: LogComment = {
  id: 1,
  ref: 'c1',
  item: 'ERR-214',
  title: 'Los lobos no cruzan el puente',
  step: 'Arreglar',
  round: 2,
  kind: 'send_back',
  at: ago(5),
  text: 'Prueba también el río.',
  outcome: 'task',
};

type Sent = { method: string; path: string; body: unknown };

function server(reads: Record<string, unknown>) {
  const sent: Sent[] = [];
  const read: string[] = [];
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = String(input instanceof Request ? input.url : input);
    const path = new URL(url, 'http://127.0.0.1').pathname;
    const method = (init.method ?? 'GET').toUpperCase();
    const json = (value: unknown, status = 200) =>
      new Response(JSON.stringify(value), {
        status,
        headers: { 'content-type': 'application/json' },
      });
    if (method === 'GET') {
      read.push(path);
      return path in reads ? json(reads[path]) : json({ error: { code: 'not_found' } }, 404);
    }
    const body = typeof init.body === 'string' ? (JSON.parse(init.body) as unknown) : init.body;
    sent.push({ method, path, body });
    return json({ undo: { act: 7 } });
  });
  return { sent, read };
}

let page: Mounted | undefined;

beforeEach(() => {
  setLanguage('es');
  window.localStorage.clear();
  forgetRuleDrafts();
});
afterEach(() => {
  page?.unmount();
  page = undefined;
  vi.unstubAllGlobals();
  setLanguage('en');
});

async function open(app: Partial<App> = {}) {
  const calls = server({
    '/api/rules': view,
    '/api/rules/log': { comments: [comment] },
  });
  page = mount(
    <AppTestProvider value={testApp({ now: NOW, ...app })}>
      <RulesPage />
      <ToastHost />
    </AppTestProvider>,
  );
  await settle();
  return { root: page.root, ...calls };
}

const lines = (root: HTMLElement) =>
  [...root.querySelectorAll('li')].map((li) => li.textContent ?? '');

describe('the page of rules', () => {
  it('says of each rule where it applies and whose words it is, and of each comment what became of it', async () => {
    const { root } = await open();
    const [general, assistants, orphan, said] = lines(root);
    expect(general).toContain('Siempre');
    expect(general).toContain('La escribiste tú');
    expect(assistants).toContain('Cuando se trata de textos');
    expect(assistants).toContain('La escribió tu asistente');
    expect(orphan).toContain('ningún tablero');
    expect(said).toContain('Prueba también el río.');
    expect(said).toContain('ERR-214');
    expect(said).toContain('Solo para esa tarea');
  });

  it('deletes a rule from its menu and puts it back with the undo', async () => {
    const { root, sent } = await open();
    await press(root.querySelector('.rl-more'));
    await press(buttonNamed(document.body, 'Borrar'));
    // The menu closes first, then acts.
    await vi.waitFor(() =>
      expect(sent).toEqual([{ method: 'DELETE', path: '/api/rules/g1', body: {} }]),
    );
    await settle();
    await press(buttonNamed(document.body, 'Deshacer'));
    expect(sent[1]).toEqual({ method: 'POST', path: '/api/rules/undo', body: { act: 7 } });
  });

  it('shows an archived board of a rule as such, and lets it be taken out', async () => {
    const old = rule({
      ref: 'p1',
      text: 'Con capturas.',
      where: { kind: 'boards', boards: ['Viejo'] },
    });
    server({
      '/api/rules': {
        ...view,
        general: [],
        project: [old],
        boards: [...view.boards, { collection: 'Viejo', name: 'Viejo', archived: true }],
      },
      '/api/rules/log': { comments: [] },
    });
    page = mount(
      <AppTestProvider value={testApp({ now: NOW })}>
        <RulesPage />
        <ToastHost />
      </AppTestProvider>,
    );
    await settle();
    expect(lines(page.root)[0]).toContain('archivado');

    await press(page.root.querySelector('.rl-more') as HTMLElement);
    await press(buttonNamed(document.body, 'Editar') as HTMLElement);

    // The menu closes first, then acts.
    await vi.waitFor(() =>
      expect(
        [...document.querySelectorAll('.rl-boards button')].map((chip) => chip.textContent),
      ).toContain('Viejo (archivado)'),
    );
  });

  it('says in the page’s words that there are too many topics, and sends nothing', async () => {
    const { root, sent } = await open();
    await press(buttonNamed(root, 'Agregar una regla') as HTMLElement);
    await typeInto(root.querySelector('textarea.rl-input') as HTMLTextAreaElement, 'Una regla.');
    await press(buttonNamed(root, 'Según el tema') as HTMLElement);
    const topics = root.querySelector('.rl-topics textarea') as HTMLTextAreaElement;
    const save = () => root.querySelector('.rl-acts button[type="submit"]') as HTMLButtonElement;

    await typeInto(topics, Array.from({ length: 11 }, (_, n) => `t${n}`).join(', '));
    expect(root.textContent).toContain('Como máximo 10 temas');
    expect(save().disabled).toBe(true);

    await typeInto(topics, 'x'.repeat(41));
    expect(root.textContent).toContain('40 caracteres');
    expect(sent).toEqual([]);
  });

  it('only reads on a paired phone', async () => {
    const { root } = await open({
      phone: true,
      session: { canWrite: true, canConfigure: false, canManageDevices: false },
    });
    expect(lines(root)).toHaveLength(4);
    expect([...root.querySelectorAll('button, textarea, input')]).toEqual([]);
    expect(root.textContent).toContain('en el equipo');
  });
});

describe('the review of the rules', () => {
  const review = (o: Partial<ReviewView>): ReviewView => ({
    reviewed: { at: ago(5), by: 'quill' },
    changed: true,
    asked: false,
    notDone: false,
    state: 'waiting',
    open: [],
    files: [],
    ...o,
  });
  const line = async (o: Partial<ReviewView>, app: Partial<App> = {}) => {
    server({
      '/api/rules': view,
      '/api/rules/log': { comments: [] },
      '/api/rules/review': review(o),
    });
    page = mount(
      <AppTestProvider value={testApp({ now: NOW, ...app })}>
        <RulesPage />
      </AppTestProvider>,
    );
    await settle();
    return page.root.querySelector('.rl-review')?.textContent ?? '';
  };

  it('says it changed and waits for an assistant when none is connected', async () => {
    const said = await line({});
    expect(said).toContain('Cambiaron desde entonces.');
    expect(said).toContain('cuando conectes un asistente');
  });

  it('says what it could not read and links what is left to answer', async () => {
    const said = await line({
      state: 'none',
      open: [
        {
          message: 7,
          sides: [
            { kind: 'rule', ref: 'g1', list: 'general', text: 'a' },
            { kind: 'file', path: 'AGENTS.md', text: 'b' },
          ],
        },
      ],
      files: [{ path: 'CLAUDE.md', problem: 'unreadable' }],
    });
    expect(said).toContain('No se pudo leer CLAUDE.md');
    expect(said).toContain('tu regla general contra AGENTS.md');
  });
});

describe('a rule that changed while it was being edited', () => {
  const edit = async (project: RuleView[], answer?: { status: number; body: unknown }) => {
    const state = { ...view, project };
    const sent: unknown[] = [];
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const path = new URL(String(input), 'http://127.0.0.1').pathname;
      const json = (body: unknown, status = 200) =>
        new Response(JSON.stringify(body), {
          status,
          headers: { 'content-type': 'application/json' },
        });
      if ((init.method ?? 'GET') !== 'GET') {
        sent.push(JSON.parse(String(init.body)));
        if (answer) return json(answer.body, answer.status);
        return json({ undo: { list: 'project', act: 1 } });
      }
      if (path.endsWith('/rules/review'))
        return json({ state: 'none', changed: false, open: [], files: [] });
      if (path.endsWith('/rules/log')) return json({ comments: [] });
      return json(state);
    });
    page?.unmount();
    page = mount(
      <AppTestProvider value={testApp({ now: NOW })}>
        <RulesPage />
        <ToastHost />
      </AppTestProvider>,
    );
    await settle();
    return { root: page.root, sent, state };
  };
  const old = rule({ ref: 'p1', text: 'Capturas.' });
  const start = async (root: HTMLElement) => {
    const line = [...root.querySelectorAll('.rl-rule')].find((each) =>
      each.textContent?.includes('Capturas.'),
    );
    await press(line?.querySelector('.rl-more'));
    await press(buttonNamed(document.body, 'Editar'));
    // The menu closes first, then acts.
    await vi.waitFor(() => expect(root.querySelector('.rl-edit')).not.toBeNull());
    await typeInto(root.querySelector('.rl-edit textarea'), 'Capturas en claro.');
  };

  beforeEach(() => window.localStorage.clear());

  it('sends the words it was opened on', async () => {
    const { root, sent } = await edit([old]);
    await start(root);
    await press(buttonNamed(root, 'Guardar'));
    expect(sent).toEqual([
      {
        text: 'Capturas en claro.',
        where: {},
        was: { text: 'Capturas.', where: { kind: 'always' } },
      },
    ]);
  });

  it('says so, showing the text there is now, and keeps what was typed', async () => {
    const first = await edit([old]);
    await start(first.root);
    const { root, sent } = await edit([{ ...old, text: 'Capturas en oscuro.' }]);
    expect(root.querySelector('.rl-edit')?.textContent).toContain('«Capturas en oscuro.»');
    expect(root.querySelector<HTMLTextAreaElement>('.rl-edit textarea')?.value).toBe(
      'Capturas en claro.',
    );
    await press(buttonNamed(root, 'Guardar igual'));
    expect(sent).toEqual([
      {
        text: 'Capturas en claro.',
        where: {},
        was: { text: 'Capturas en oscuro.', where: { kind: 'always' } },
      },
    ]);
  });

  it('reads the rules again when the server refuses, and keeps what was typed', async () => {
    const { root, sent, state } = await edit([old], {
      status: 400,
      body: { error: { code: 'invalid_fields', details: { kind: 'rule' }, message: 'changed' } },
    });
    await start(root);
    // Another writer was first: the page has not been told yet.
    state.project = [{ ...old, text: 'Capturas en oscuro.' }];
    await press(buttonNamed(root, 'Guardar'));
    expect(sent).toHaveLength(1);
    expect(root.querySelector('.rl-edit')?.textContent).toContain('«Capturas en oscuro.»');
    expect(root.querySelector<HTMLTextAreaElement>('.rl-edit textarea')?.value).toBe(
      'Capturas en claro.',
    );
    expect(buttonNamed(root, 'Guardar igual')).toBeDefined();
  });

  it('keeps the words of a rule removed meanwhile, to save as a new one', async () => {
    const first = await edit([old]);
    await start(first.root);
    const { root, sent } = await edit([]);
    expect(root.textContent).toContain('Esa regla ya no está');
    await press(buttonNamed(root, 'Guardar como nueva'));
    expect(sent).toEqual([{ list: 'project', text: 'Capturas en claro.', where: {} }]);
  });
});

describe('whose words a rule reads', () => {
  it('says they are the assistant’s when it replaced the words of a rule the person wrote', () => {
    const replaced = rule({
      ref: 'p1',
      text: 'Capturas solo del móvil.',
      assistantWording: true,
      assistantWords: true,
      changed: { at: ago(5), by: { kind: 'assistant', name: 'sol' } },
    });
    const words = writerWords(replaced, NOW).join(' · ');
    expect(words).toContain('El texto es de tu asistente desde hoy');
    expect(words).not.toContain('La cambiaste tú');
  });

  it.each([
    ['person', false],
    ['assistant', true],
  ] as const)(
    'never says the person made a change the assistant made (%s’s rule)',
    (kind, theirs) => {
      const moved = rule({
        ref: 'p1',
        text: 'Capturas.',
        added: { at: ago(5), by: { kind, name: 'x' } },
        assistantWording: theirs,
        changed: { at: ago(5), by: { kind: 'assistant', name: 'sol' } },
      });
      const words = writerWords(moved, NOW).join(' · ');
      expect(words).toContain('Tu asistente la cambió, hoy');
      expect(words).not.toMatch(/cambiaste/i);
    },
  );
});

describe('the rules an item’s agent was given', () => {
  const bug = officialType('bug-triage');
  const item: ItemView = {
    id: 'ERR-214',
    collection: 'Errores',
    type: bug.name,
    title: comment.title,
    fields: { severity: 'high', category: 'gameplay' },
    presetVersion: 3,
    state: 'fixing',
    turn: 'agent',
    createdAt: ago(900),
    updatedAt: ago(5),
    createdBy: { kind: 'agent', name: 'codex' },
    lease: null,
    events: [],
    transitions: [],
    relayable: [],
    missing: [],
    evidence: [],
    relations: [],
  };
  const received: ItemRules[] = [
    {
      agent: 'codex',
      step: 'fixing',
      round: 1,
      at: ago(5),
      given: [{ ref: 'g1', text: 'Muéstrame capturas.', assistant: false }],
      left: 2,
    },
  ];

  it('opens from a quiet line, with those left out counted, and reads them once', async () => {
    const calls = server({
      '/api/items/ERR-214/rules': { received },
      '/api/items/ERR-214/opened': { evidence: [] },
    });
    const errores = {
      name: 'Errores',
      prefix: 'ERR',
      preset: 'bug-triage',
      types: [bug],
    } as unknown as CollectionView;
    page = mount(
      <AppTestProvider value={testApp({ now: NOW, collections: [errores] })}>
        <ItemSheet
          item={item}
          full={false}
          nav={{ prev: false, next: false }}
          onNav={() => undefined}
          onFull={() => undefined}
          onClose={() => undefined}
        />
      </AppTestProvider>,
    );
    await settle();
    await settle();
    const line = [...page.root.querySelectorAll('button, summary')].find((each) =>
      each.textContent?.includes('Reglas que recibió'),
    );
    await press(line);
    expect(page.root.textContent).toContain('Muéstrame capturas.');
    expect(page.root.textContent).toContain('2 reglas no se le dieron');
    // Each rule opens the tab on its list, lit.
    expect(page.root.querySelector('.rl-received li a')?.getAttribute('href')).toBe(
      '#/hablar/rules/g1',
    );
    expect(calls.read.filter((path) => path === '/api/items/ERR-214/rules')).toHaveLength(1);
  });

  const fold = async (each: ItemRules) => {
    server({ '/api/rules': view });
    page = mount(
      <AppTestProvider value={testApp({ now: NOW })}>
        <RulesReceived received={[each]} stepName={(step) => step} />
      </AppTestProvider>,
    );
    await settle();
    return page.root.textContent ?? '';
  };
  const maybe = [
    { ref: 'p2', text: 'Precios con impuestos.', assistant: false, topics: ['clientes'] },
  ];

  it('shows apart, with its topic, a rule shown only in case the task touched it', async () => {
    const each = { ...(received[0] as ItemRules), maybe, left: 0 };
    expect(receivedSummary([each])).toBe('1 regla');
    const text = await fold(each);
    expect(text).toContain('Por si la tarea lo tocaba');
    const apart = page?.root.querySelector('.rl-maybe');
    expect(apart?.textContent).toContain('Precios con impuestos.');
    expect(apart?.textContent).toContain('clientes');
    expect(apart?.textContent).not.toContain('Muéstrame capturas.');
  });

  it('does not say none touched the task when some were shown in case', async () => {
    const text = await fold({ ...(received[0] as ItemRules), given: [], maybe, left: 0 });
    expect(text).not.toContain('Ninguna tocaba');
  });
});

describe('what the thread says became of a saved rule', () => {
  it('links the tab of the assistant view with the rule lit, over where the person is', async () => {
    server({
      '/api/rules': {
        ...view,
        said: [
          {
            message: 5,
            kind: 'added',
            text: 'x',
            outcome: 'project',
            rule: 'p1',
            now: { state: 'moved', list: 'general', ref: 'g1' },
          },
        ],
      },
    });
    page = mount(
      <AppTestProvider value={testApp({ now: NOW, route: { view: 'hablar', topic: 't3' } })}>
        <RulesRead need clash={false}>
          <RuleSaid message={{ id: 5, asks: 'rule_added' } as Message} />
        </RulesRead>
      </AppTestProvider>,
    );
    await settle();
    expect(page.root.querySelector('a')?.getAttribute('href')).toBe('#/hablar/t3/rules/g1');
  });

  const line = async (now: SaidNow, more: { replaced?: true } = {}) => {
    server({
      '/api/rules': {
        ...view,
        said: [
          { message: 5, kind: 'added', text: 'x', outcome: 'project', rule: 'p1', now, ...more },
        ],
        made: [],
      },
    });
    page = mount(
      <AppTestProvider value={testApp({ now: NOW })}>
        <RulesRead need clash={false}>
          <RuleSaid message={{ id: 5, asks: 'rule_added' } as Message} />
        </RulesRead>
      </AppTestProvider>,
    );
    await settle();
    return page.root.textContent ?? '';
  };

  it('says the rule reads as before once a change to it was undone', async () => {
    const text = await line({ state: 'undone' }, { replaced: true });
    expect(text).toContain('Deshecho: la regla vuelve a ser la de antes.');
    expect(text).not.toContain('ya no está');
  });

  it.each([
    [{ state: 'moved', list: 'general', ref: 'g1' }, 'Ahora está en todos tus proyectos.'],
    [{ state: 'removed' }, 'La quitaste de tus reglas.'],
    [{ state: 'edited', list: 'project', ref: 'p1' }, 'Cambió después.'],
    [{ state: 'undone' }, 'Deshecha: ya no está en tus reglas.'],
  ] as const)('says %o', async (now, words) => {
    expect(await line(now)).toContain(words);
  });
});
