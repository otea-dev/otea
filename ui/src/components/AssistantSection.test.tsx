// @vitest-environment happy-dom
import { act, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  AssistantLink,
  HarnessCheck,
  HarnessFound,
} from '../../../src/core/assistant-link.ts';
import { type App, AppTestProvider } from '../app/context.tsx';
import { NOW } from '../derive/fixtures.ts';
import { setLanguage } from '../i18n/i18n.ts';
import { testApp } from '../shell/test-app.ts';
import {
  buttonNamed,
  type Mounted,
  mount,
  press,
  settle,
  stubServer,
  typeInto,
} from '../test-dom.tsx';
import { AgentsMax } from './AgentsMax.tsx';
import { AssistantSection } from './AssistantSection.tsx';

// Configuración › Asistente: the switch between Otea starting the agent and the person doing it by
// hand, what the list offers, and whether the assistant may start agents (D-83cf99).

const FOUND: HarnessFound[] = [
  { id: 'claude', name: 'Claude Code', installed: true, version: '2.1.356' },
  { id: 'codex', name: 'Codex', installed: true, version: '0.172.0', untried: true },
  { id: 'agy', name: 'Antigravity', installed: false, site: 'https://example.invalid/agy' },
];
const checked = (steps: HarnessCheck['steps'] = [{ step: 'start', result: 'ok' }]) => ({
  check: { version: '0.172.0', at: new Date(NOW).toISOString(), kind: 'quick', steps },
});
const server = (check: unknown = checked()) => {
  const sent = stubServer((path) => {
    if (path.endsWith('/assistant/harnesses')) return { harnesses: FOUND };
    if (path.endsWith('/project/settings')) return { root: 'D:/work/reparto' };
    if (path.endsWith('/agent-prompt')) return { kind: 'assistant', prompt: 'Eres el asistente.' };
    return undefined;
  });
  const rest = globalThis.fetch;
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const answer = await rest(input, init);
    return String(input).endsWith('/link/check') ? new Response(JSON.stringify(check)) : answer;
  });
  return sent;
};

let page: Mounted | undefined;
beforeEach(() => setLanguage('es'));
afterEach(() => {
  page?.unmount();
  page = undefined;
  vi.unstubAllGlobals();
  setLanguage('en');
});

const direct: AssistantLink = {
  mode: 'direct',
  chosen: true,
  harness: 'claude',
  harnessName: 'Claude Code',
  version: '2.1.356',
  state: 'ready',
};

async function draw(o: { link?: AssistantLink; canWrite?: boolean; app?: Partial<App> } = {}) {
  const app = testApp({ now: NOW, assistantLink: o.link ?? direct, assistant: null, ...o.app });
  let changed = 0;
  page = mount(
    <AppTestProvider value={app}>
      <AssistantSection mayStart="ask" canWrite={o.canWrite ?? true} onChanged={() => changed++} />
    </AppTestProvider>,
  );
  await settle();
  return { root: page.root, changed: () => changed };
}

const radio = (root: HTMLElement, name: string) =>
  [...root.querySelectorAll<HTMLButtonElement>('[role=radio]')].find(
    (b) => b.querySelector('b')?.textContent === name || b.textContent === name,
  );
const posts = (sent: ReturnType<typeof server>) => sent.filter((s) => s.method === 'POST');

// The most at once as the page reads it, moved from outside.
function Max({ from, setter }: { from: number; setter: (set: (max: number) => void) => void }) {
  const [max, setMax] = useState(from);
  setter(setMax);
  return (
    <AppTestProvider value={testApp({ agentsLimit: { mode: 'yes', max } })}>
      <AgentsMax max={max} canChange />
    </AppTestProvider>
  );
}

// The connection as the page reads it, changed by another page.
function Served({ setter }: { setter: (set: (link: AssistantLink) => void) => void }) {
  const [link, setLink] = useState(direct);
  setter(setLink);
  return (
    <AppTestProvider value={testApp({ now: NOW, assistantLink: link, assistant: null })}>
      <AssistantSection mayStart="ask" canWrite onChanged={() => undefined} />
    </AppTestProvider>
  );
}

describe('how the assistant connects, in Configuración', () => {
  it('posts nothing by being looked at', async () => {
    const sent = server();
    const { root } = await draw();
    expect(posts(sent)).toEqual([]);
    expect(radio(root, 'Directa')?.getAttribute('aria-checked')).toBe('true');
    expect(radio(root, 'Claude Code')?.getAttribute('aria-checked')).toBe('true');
    expect(root.textContent).toContain('sin probar con una cuenta');
    expect(root.textContent).toContain('no instalado');
  });

  describe('another agent', () => {
    const connected = (root: HTMLElement) => root.querySelector('[data-now]')?.textContent;

    it('is opened to see that it answers, and changes nothing until it is saved', async () => {
      const sent = server();
      const { root } = await draw();
      await press(radio(root, 'Codex'));
      await settle();
      expect(posts(sent).map((s) => s.body)).toEqual([{ harness: 'codex', kind: 'quick' }]);
      expect(radio(root, 'Codex')?.getAttribute('aria-checked')).toBe('true');
      expect(connected(root)).toContain('Claude Code');
      expect(connected(root)).toContain('el de ahora');
      expect(root.textContent).toContain('Codex conecta.');
      expect(root.textContent).toContain('Sigues con Claude Code hasta que guardes.');
      await press(buttonNamed(root, 'Guardar'));
      expect(posts(sent).at(-1)?.body).toEqual({ mode: 'direct', harness: 'codex' });
      expect(posts(sent)).toHaveLength(2);
    });

    it('says before it is saved what the project makes it run', async () => {
      const codex = FOUND.find((each) => each.id === 'codex') as HarnessFound;
      codex.brings = ['.codex/hooks.json'];
      try {
        server();
        const { root } = await draw();
        expect(root.querySelector('.link-caution')).toBeNull();
        await press(radio(root, 'Codex'));
        await settle();
        expect(root.querySelector('.link-caution')?.textContent).toContain('.codex/hooks.json');
      } finally {
        delete codex.brings;
      }
    });

    it('cannot be saved while it is being tried, nor when it does not answer, and says why', async () => {
      server();
      const read = globalThis.fetch;
      let answer: (response: Response) => void = () => undefined;
      vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) =>
        init?.method === 'POST'
          ? new Promise<Response>((done) => {
              answer = done;
            })
          : read(input, init),
      );
      const { root } = await draw();
      await press(radio(root, 'Codex'));
      expect(root.textContent).toContain('Comprobando que Codex conecta…');
      expect(buttonNamed(root, 'Guardar')?.disabled).toBe(true);
      answer(
        new Response(
          JSON.stringify({ error: { code: 'harness_failed', message: 'signed-out: log in' } }),
          { status: 409, headers: { 'content-type': 'application/json' } },
        ),
      );
      await settle();
      expect(root.textContent).toContain('Codex no tiene la sesión iniciada');
      expect(root.textContent).toContain('Sigues con Claude Code');
      expect(buttonNamed(root, 'Guardar')).toBeUndefined();
      expect(buttonNamed(root, 'Probar de nuevo')).toBeDefined();
    });

    it('says what did not work of one that answers, before it is saved', async () => {
      server(
        checked([
          { step: 'start', result: 'ok' },
          { step: 'model', result: 'broken' },
        ]),
      );
      const { root } = await draw();
      await press(radio(root, 'Codex'));
      await settle();
      expect(root.textContent).toContain('una cosa no funciona: no cambia de modelo');
      // Only what costs nothing was tried.
      expect(root.textContent).not.toContain('Todo lo demás funciona');
      expect(buttonNamed(root, 'Guardar')?.disabled).toBe(false);
    });

    it('is left with Cancelar or by going back to the one connected', async () => {
      const sent = server();
      const { root } = await draw();
      const leave = [() => buttonNamed(root, 'Cancelar'), () => radio(root, 'Claude Code')];
      for (const by of leave) {
        await press(radio(root, 'Codex'));
        await settle();
        await press(by());
        expect(radio(root, 'Claude Code')?.getAttribute('aria-checked')).toBe('true');
        expect(root.textContent).not.toContain('hasta que guardes');
      }
      expect(posts(sent).every((s) => s.url.endsWith('/link/check'))).toBe(true);
    });

    it('answers for the last one picked, whatever comes back late', async () => {
      server();
      const read = globalThis.fetch;
      const answers: ((response: Response) => void)[] = [];
      vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) =>
        init?.method === 'POST'
          ? new Promise<Response>((done) => answers.push(done))
          : read(input, init),
      );
      const { root } = await draw();
      await press(radio(root, 'Codex'));
      await press(buttonNamed(root, 'Cancelar'));
      answers[0]?.(new Response(JSON.stringify(checked()), { status: 200 }));
      await settle();
      expect(root.textContent).not.toContain('Codex conecta.');
      expect(buttonNamed(root, 'Guardar')).toBeUndefined();
      // By hand picked meanwhile is what stays picked.
      await press(radio(root, 'Codex'));
      await press(radio(root, 'A mano'));
      answers[1]?.(new Response(JSON.stringify(checked()), { status: 200 }));
      await settle();
      expect(radio(root, 'A mano')?.getAttribute('aria-checked')).toBe('true');
    });

    it('is not picked again by itself once another page saved it and went back', async () => {
      server();
      let serve: (link: AssistantLink) => void = () => undefined;
      page = mount(<Served setter={(set) => (serve = set)} />);
      const { root } = page;
      await settle();
      await press(radio(root, 'Codex'));
      await settle();
      await act(async () => serve({ ...direct, harness: 'codex', harnessName: 'Codex' }));
      expect(root.textContent).not.toContain('hasta que guardes');
      await act(async () => serve({ ...direct }));
      expect(radio(root, 'Claude Code')?.getAttribute('aria-checked')).toBe('true');
      expect(buttonNamed(root, 'Guardar')).toBeUndefined();
    });

    it('keeps the pick, and says so, when saving it fails', async () => {
      server();
      const read = globalThis.fetch;
      vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) =>
        init?.method === 'POST' && !String(input).includes('/check')
          ? new Response('{}', { status: 500 })
          : read(input, init),
      );
      const { root } = await draw();
      await press(radio(root, 'Codex'));
      await settle();
      await press(buttonNamed(root, 'Guardar'));
      await settle();
      expect(root.querySelector('[role=alert]')).not.toBeNull();
      expect(connected(root)).toContain('Claude Code');
      expect(buttonNamed(root, 'Guardar')?.disabled).toBe(false);
      // That it failed is said of that one alone.
      await press(radio(root, 'A mano'));
      expect(root.querySelector('[role=alert]')).toBeNull();
    });

    it('is tried with the command as it is written, and again once it is corrected', async () => {
      const sent = server();
      const { root } = await draw();
      await press(radio(root, 'Otro agente'));
      expect(posts(sent)).toEqual([]);
      const field = root.querySelector<HTMLInputElement>('.link-command input');
      if (!field) throw new Error('no field');
      await typeInto(field, 'goose acp');
      await press(buttonNamed(root, 'Comprobar'));
      await settle();
      expect(posts(sent).at(-1)?.body).toEqual({
        harness: 'custom',
        kind: 'quick',
        command: 'goose acp',
      });
      expect(root.textContent).toContain('goose acp conecta.');
      // Said before it is saved: what its command opens may ask nothing.
      expect(root.querySelector('.link-caution')?.textContent).toContain('sin preguntarte');
      await typeInto(field, 'goose acp --x');
      expect(buttonNamed(root, 'Guardar')).toBeUndefined();
      await press(buttonNamed(root, 'Comprobar'));
      await settle();
      await press(buttonNamed(root, 'Guardar'));
      expect(posts(sent).at(-1)?.body).toEqual({
        mode: 'direct',
        harness: 'custom',
        command: 'goose acp --x',
      });
    });
  });

  it('switches by hand once it is saved, and back to the agent chosen before', async () => {
    const sent = server();
    const { root } = await draw();
    await press(radio(root, 'A mano'));
    expect(posts(sent)).toEqual([]);
    // The steps would have the person paste a text the post would refuse.
    expect(root.querySelector('.cs-steps')).toBeNull();
    expect(root.textContent).toContain('Sigues con Claude Code hasta que guardes.');
    await press(buttonNamed(root, 'Guardar'));
    expect(posts(sent).at(-1)?.body).toEqual({ mode: 'manual' });
    page?.unmount();

    const back = await draw({ link: { mode: 'manual', chosen: true, harness: 'claude' } });
    // By hand, the three steps are right there.
    expect(back.root.querySelector('.cs-steps')).not.toBeNull();
    await press(radio(back.root, 'Directa'));
    await settle();
    expect(posts(sent).at(-1)?.body).toEqual({ harness: 'claude', kind: 'quick' });
    expect(back.root.textContent).toContain('Sigues a mano hasta que guardes.');
    await press(buttonNamed(back.root, 'Guardar'));
    expect(posts(sent).at(-1)?.body).toEqual({ mode: 'direct', harness: 'claude' });
  });

  it('shows the list and starts nothing when no agent was ever chosen', async () => {
    const sent = server();
    const { root } = await draw({ link: { mode: 'manual', chosen: false } });
    await press(radio(root, 'Directa'));
    expect(posts(sent)).toEqual([]);
    expect(root.textContent).toContain('Elige tu agente.');
    expect(buttonNamed(root, 'Guardar')).toBeUndefined();
  });

  it('reads and changes nothing without the signed-in desk', async () => {
    const sent = server();
    const { root } = await draw({ canWrite: false });
    for (const b of root.querySelectorAll<HTMLButtonElement>('[role=radio]'))
      expect(b.disabled).toBe(true);
    expect(radio(root, 'Claude Code')).toBeDefined();
    expect(buttonNamed(root, 'Probar')).toBeUndefined();
    expect(sent).toEqual([]);
  });

  it('says what a try costs before it runs one, and runs the whole check', async () => {
    const sent = server();
    const { root } = await draw();
    expect(root.textContent).toContain('puede gastar un poco de tu plan');
    await press(buttonNamed(root, 'Probar'));
    expect(posts(sent).at(-1)?.body).toEqual({ harness: 'claude', kind: 'full' });
  });

  it('says it is trying while the check runs, and holds nothing else', async () => {
    server();
    const read = globalThis.fetch;
    vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) =>
      init?.method === 'POST' ? new Promise<Response>(() => {}) : read(input, init),
    );
    const { root } = await draw();
    await press(buttonNamed(root, 'Probar'));
    expect(buttonNamed(root, 'Probando…')?.disabled).toBe(true);
    expect(radio(root, 'A mano')?.disabled).toBe(false);
  });

  it('says a check that could not run by the sentence of its kind', async () => {
    server();
    const read = globalThis.fetch;
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) =>
      init?.method === 'POST'
        ? new Response(
            JSON.stringify({ error: { code: 'harness_failed', message: 'signed-out: log in' } }),
            { status: 409, headers: { 'content-type': 'application/json' } },
          )
        : read(input, init),
    );
    const { root } = await draw();
    await press(buttonNamed(root, 'Probar'));
    const said = root.querySelector('[role=alert]')?.textContent;
    expect(said).toContain('Claude Code no tiene la sesión iniciada');
    expect(said).not.toContain('log in');
  });

  it('says before it is saved that the agents it launched close with it', async () => {
    server();
    const { root } = await draw({ link: { ...direct, workers: 2 } });
    for (const name of ['A mano', 'Codex']) {
      await press(radio(root, name));
      await settle();
      expect(root.textContent).toContain('Guardar cierra los 2 agentes que lanzó Claude Code.');
      await press(buttonNamed(root, 'Cancelar'));
      expect(root.textContent).not.toContain('Guardar cierra');
    }
  });

  it('changes nothing of a connection another Otea holds, and says so', async () => {
    const sent = server();
    const { root } = await draw({ link: { ...direct, elsewhere: true } });
    expect(root.textContent).toContain('Tu asistente está abierto en otra ventana de Otea');
    for (const name of ['Directa', 'A mano', 'Claude Code'])
      expect(radio(root, name)?.disabled).toBe(true);
    expect(buttonNamed(root, 'Probar')).toBeUndefined();
    expect(posts(sent)).toEqual([]);
  });
});

// The person may have Otea begin a new session after an hour without use; it resumes unless they do.
describe('the new session after an hour without use', () => {
  const toggle = (root: HTMLElement) =>
    root.querySelector<HTMLButtonElement>('[role=switch][data-renew]');

  it('is off until the person switches it on, and back', async () => {
    const sent = server();
    const { root } = await draw();
    expect(toggle(root)?.getAttribute('aria-checked')).toBe('false');
    expect(toggle(root)?.textContent).toContain('Sesión nueva tras una hora sin uso');
    await press(toggle(root));
    expect(posts(sent).map((s) => s.body)).toEqual([{ renew: true }]);
    page?.unmount();

    const on = await draw({ link: { ...direct, renew: true } });
    expect(toggle(on.root)?.getAttribute('aria-checked')).toBe('true');
    await press(toggle(on.root));
    expect(posts(sent).at(-1)?.body).toEqual({ renew: false });
  });

  it('is not offered by hand, and is not pressed without the signed-in desk', async () => {
    server();
    const hand = await draw({ link: { mode: 'manual', chosen: true } });
    expect(toggle(hand.root)).toBeNull();
    page?.unmount();

    const { root } = await draw({ canWrite: false });
    expect(toggle(root)?.disabled).toBe(true);
  });
});

describe('the agents the assistant starts', () => {
  it('saves a tap on yes, ask me or no, and has the page read the settings again', async () => {
    const sent = server();
    const { root, changed } = await draw();
    expect(radio(root, 'Pregúntame')?.getAttribute('aria-checked')).toBe('true');
    await press(radio(root, 'No'));
    expect(posts(sent).at(-1)).toMatchObject({ body: { mode: 'no' } });
    expect(posts(sent).at(-1)?.url).toContain('/project/assistant-agents');
    expect(changed()).toBe(1);
    expect(root.textContent).toContain('No lanza ninguno');
  });

  it('says what the server says once it moved, however it comes back to what it was', async () => {
    server();
    let to: (max: number) => void = () => undefined;
    page = mount(<Max from={3} setter={(set) => (to = set)} />);
    await press(page.root.querySelector('[aria-label="Uno más"]'));
    await settle();
    expect(page.root.textContent).toContain('Hasta 4 a la vez');
    // The page reads the 4, and another page puts the 3 back.
    await act(async () => to(4));
    await act(async () => to(3));
    expect(page.root.textContent).toContain('Hasta 3 a la vez');
  });

  it('changes the most at once only from the signed-in desk, and keeps a maximum that applies in reach', async () => {
    const sent = server();
    const agentsLimit = { mode: 'ask' as const, max: 3 };
    const { root } = await draw({ app: { agentsLimit } });
    await press(root.querySelector('[aria-label="Uno más"]'));
    expect(posts(sent).at(-1)?.body).toEqual({ max: 4 });
    // The maximum holds back a claim whoever starts agents: it can still be changed with «No».
    await press(radio(root, 'No'));
    expect(root.querySelector('.link-max')).not.toBeNull();
    page?.unmount();

    // With no maximum there is nothing to say when the assistant starts none.
    const none = await draw({ app: { agentsLimit: { mode: 'ask', max: null } } });
    await press(radio(none.root, 'No'));
    expect(none.root.querySelector('.link-max')).toBeNull();
    page?.unmount();

    const read = await draw({ canWrite: false, app: { agentsLimit } });
    expect(read.root.querySelector('.link-max')?.textContent).toBe('Hasta 3 a la vez');
    expect(read.root.querySelector('.link-max button')).toBeNull();
  });
});
