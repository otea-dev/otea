// @vitest-environment happy-dom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AssistantAccounts, AssistantLink } from '../../../src/core/assistant-link.ts';
import { type App, AppTestProvider } from '../app/context.tsx';
import { NOW } from '../derive/fixtures.ts';
import { setLanguage } from '../i18n/i18n.ts';
import { NavSheet } from '../phone/NavSheet.tsx';
import { navSheet } from '../phone/nav.ts';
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
import { AssistantSection } from './AssistantSection.tsx';

// Configuración › Asistente: the accounts of Claude Code on this computer, and which one this
// project's assistant uses (docs/specs/2026-12-31-harness-accounts.md, M4).

const ago = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();
const later = (minutes: number) => new Date(NOW + minutes * 60_000).toISOString();

const DIRECT: AssistantLink = {
  mode: 'direct',
  chosen: true,
  harness: 'claude',
  harnessName: 'Claude Code',
  state: 'ready',
};

const two: AssistantAccounts = {
  chosen: 'default',
  available: true,
  running: 'default',
  atWork: { agents: 0 },
  accounts: [
    {
      name: 'default',
      stage: 'ready',
      signedIn: true,
      plan: 'max',
      email: 'me@example.com',
      usage: {
        at: ago(20),
        windows: [{ minutes: 300, percent: 37, resetsAt: later(100) }],
      },
    },
    { name: 'work', stage: 'ready', signedIn: true },
  ],
};
const none: AssistantAccounts = {
  chosen: 'default',
  available: true,
  accounts: [{ name: 'default', stage: 'ready', signedIn: true }],
};

let page: Mounted | undefined;
beforeEach(() => setLanguage('es'));
afterEach(() => {
  page?.unmount();
  page = undefined;
  vi.unstubAllGlobals();
  setLanguage('en');
});

async function draw(
  accounts: AssistantAccounts,
  o: { link?: AssistantLink; canWrite?: boolean; app?: Partial<App> } = {},
) {
  const asked: string[] = [];
  const sent = stubServer((path) => {
    asked.push(path);
    if (path.split('?')[0]?.endsWith('/assistant/account')) return accounts;
    if (path.endsWith('/assistant/harnesses')) return { harnesses: [] };
    return undefined;
  });
  const app = testApp({ now: NOW, assistantLink: o.link ?? DIRECT, assistant: null, ...o.app });
  page = mount(
    <AppTestProvider value={app}>
      <AssistantSection mayStart="ask" canWrite={o.canWrite ?? true} onChanged={() => {}} />
    </AppTestProvider>,
  );
  await settle();
  const root = page.root;
  const row = (name: string) => {
    const found = root.querySelector<HTMLElement>(`[data-account="${name}"]`);
    if (!found) throw new Error(`no row ${name}`);
    return found;
  };
  const press_ = async (within: HTMLElement, name: string) => {
    await press(buttonNamed(within, name));
    await settle();
  };
  const posts = () => sent.filter((each) => each.method === 'POST');
  return { root, row, press: press_, posts, asked };
}

describe('the accounts of Claude Code', () => {
  it('shows one quiet way to add one while none is added, and nothing else', async () => {
    const { root } = await draw(none);

    expect(buttonNamed(root, 'Agregar otra cuenta de Claude Code')).toBeDefined();
    expect(root.querySelector('[data-account]')).toBeNull();
    expect(root.textContent).not.toContain('Cuentas de Claude Code');
  });

  it('says of each who is signed in, its quota and when it was read, or that it is not known', async () => {
    const { row } = await draw({
      ...two,
      accounts: [
        two.accounts[0] as AssistantAccounts['accounts'][number],
        { name: 'work', stage: 'ready', signedIn: false },
      ],
    });

    expect(row('default').textContent).toContain('me@example.com');
    expect(row('default').textContent).toContain('37 %');
    expect(row('default').textContent).toContain('hace 20 min');
    expect(row('work').textContent).toContain('Sin sesión iniciada');
    expect(row('work').textContent).toContain('Cuota todavía no conocida');
  });

  it('says a quota window that has renewed as renewed, never its old figure', async () => {
    const { row } = await draw({
      ...two,
      accounts: [
        {
          name: 'default',
          stage: 'ready',
          usage: { at: ago(400), windows: [{ minutes: 300, percent: 90, resetsAt: ago(5) }] },
        },
        { name: 'work', stage: 'ready' },
      ],
    });

    expect(row('default').textContent).not.toContain('90');
    expect(row('default').textContent).toContain('5 horas: renovada desde la última lectura');
    expect(row('default').textContent).toContain('Inicio de sesión no conocido');
  });

  it('says why a refused account will not start', async () => {
    const { row } = await draw({
      ...two,
      accounts: [
        two.accounts[0] as AssistantAccounts['accounts'][number],
        {
          name: 'work',
          stage: 'ready',
          refused: 'ANTHROPIC_API_KEY is set in D:/x/settings.json',
        },
      ],
    });

    expect(row('work').textContent).toContain('ANTHROPIC_API_KEY is set in D:/x/settings.json');
    // The list reads the account's files before their sync, so they may be stale: the choice is
    // still offered, and the server judges again once it has synced.
    expect(buttonNamed(row('work'), 'Usar')).toBeDefined();
  });

  it('changes only after saying a new session begins', async () => {
    const { root, row, press: tap, posts } = await draw(two);

    await tap(row('work'), 'Usar');
    expect(posts()).toEqual([]);
    expect(root.textContent).toContain('sesión nueva');
    await tap(root, 'Cambiar de cuenta');

    expect(posts().map(({ url, body }) => [url.split('/api')[1], body])).toEqual([
      ['/assistant/account', { account: 'work' }],
    ]);
  });

  it.each<[string, AssistantAccounts['atWork'], string, string, number | 'all']>([
    ['a number', { agents: 2 }, '2 tareas en curso', 'Terminarlas y cambiar ya', 2],
    ['up to', { agents: 3, upTo: true }, 'hasta 3 tareas en curso', 'Terminarlas y cambiar ya', 3],
    [
      'at least',
      { agents: 1, atLeast: true },
      'al menos 1 tarea en curso',
      'Terminarlas todas, sean las que sean',
      'all',
    ],
  ])(
    'with tasks in progress says how many (%s), never as agents, and offers to wait or end them',
    async (_w, work, said, end, sent) => {
      const atWork = work as NonNullable<AssistantAccounts['atWork']>;
      const first = await draw({ ...two, atWork });
      await first.press(first.row('work'), 'Usar');
      expect(first.root.textContent).toContain(said);
      expect(first.root.textContent).toContain('pueden ser agentes, ayudantes o comandos');
      await first.press(first.root, 'Cambiar cuando terminen');
      expect(first.posts()[0]?.body).toEqual({ account: 'work' });
      page?.unmount();

      const second = await draw({ ...two, atWork });
      await second.press(second.row('work'), 'Usar');
      await second.press(second.root, end);
      expect(second.posts()[0]?.body).toEqual({ account: 'work', endAgents: sent });
    },
  );

  it('shows a change that waits, for what, and lets the person stay', async () => {
    const {
      root,
      press: tap,
      posts,
    } = await draw({
      ...two,
      chosen: 'work',
      waiting: { agents: 2, for: 'tasks' },
      atWork: { agents: 2 },
    });

    expect(root.textContent).toContain('Esperando para cambiar a work');
    expect(root.textContent).toContain('2 tareas en curso dentro del asistente');
    await tap(root, 'Seguir con default');
    expect(posts()[0]?.body).toEqual({ account: 'default' });
  });

  it('says a chosen account that cannot be used, and why', async () => {
    const { running: _gone, ...resting } = two;
    const { row } = await draw(
      { ...resting, chosen: 'work', problem: 'The account "work" is being removed' },
      { link: { ...DIRECT, state: 'failed' } },
    );

    expect(row('work').textContent).toContain('no se puede usar');
    expect(row('work').textContent).toContain('is being removed');
  });

  it('offers no choice when Otea does not open Claude Code itself', async () => {
    const { row } = await draw(two, { link: { mode: 'manual', chosen: true } });

    expect(buttonNamed(row('work'), 'Usar')).toBeUndefined();
    expect(row('default').textContent).not.toContain('el asistente');
  });

  it('adds one by its name and then gives the sign-in command to copy', async () => {
    const { root, press: tap, posts } = await draw(none);

    await tap(root, 'Agregar otra cuenta de Claude Code');
    expect(root.textContent).toContain('Los ajustes, las skills y los servidores MCP');
    expect(root.textContent).toContain('los conectores de claude.ai no se copian');
    const input = root.querySelector('input') as HTMLInputElement;
    expect(document.activeElement).toBe(input);
    await typeInto(input, 'work');
    await tap(root, 'Agregar');

    expect(posts()[0]?.body).toEqual({ name: 'work' });
    expect(root.textContent).toContain('otea accounts sign-in work');
  });

  it('removes one only after saying what goes, and refuses the one in use with its reason', async () => {
    const { root, row, press: tap, posts } = await draw(two);

    await tap(row('work'), 'Quitar');
    expect(posts()).toEqual([]);
    expect(root.textContent).toContain('su inicio de sesión');
    await tap(root, 'Quitar work');
    expect(posts()[0]?.body).toEqual({ name: 'work' });
    page?.unmount();

    const used = await draw({ ...two, chosen: 'work', running: 'work' });
    await used.press(used.row('work'), 'Quitar');
    expect(used.row('work').textContent).toContain('elige otra cuenta');
    expect(used.posts()).toEqual([]);
  });

  it('on a phone says which account runs and changes nothing', async () => {
    const { root, asked } = await draw(two, {
      canWrite: false,
      link: {
        ...DIRECT,
        account: {
          name: 'default',
          next: 'work',
          running: true,
          agents: 2,
          upTo: true,
          for: 'tasks',
        },
      },
    });

    expect(root.textContent).toContain('trabaja con la cuenta «default»');
    expect(root.textContent).toContain('Cambiará a «work»');
    expect(root.textContent).toContain('hasta 2 tareas en curso dentro del asistente');
    expect(root.querySelector('[data-account]')).toBeNull();
    expect(asked.some((path) => path.endsWith('/assistant/account'))).toBe(false);
  });

  it('says in the phone Panel which account runs, over its quota, with nothing to press', async () => {
    stubServer(() => undefined);
    const app = testApp({
      now: NOW,
      phone: true,
      assistantLink: { ...DIRECT, account: { name: 'work', running: true } },
    });
    page = mount(
      <AppTestProvider value={app}>
        <NavSheet />
      </AppTestProvider>,
    );
    navSheet.open();
    await settle();

    const line = document.querySelector('.nsheet .acct-phone');
    expect(line?.textContent).toContain('trabaja con la cuenta «work»');
    expect(line?.querySelector('button, a, input')).toBeNull();
    navSheet.close();
  });

  it('never says an account that did not start is the one in use', async () => {
    const { root } = await draw(two, {
      canWrite: false,
      link: { ...DIRECT, state: 'failed', account: { name: 'work' } },
    });

    expect(root.textContent).toContain('Cuenta elegida para el asistente: «work»');
    expect(root.textContent).not.toContain('usa la cuenta');
  });

  it('never says on a phone that an account runs while it is only chosen or starting', async () => {
    const chosen = await draw(two, {
      canWrite: false,
      link: { ...DIRECT, state: 'resting', account: { name: 'work' } },
    });
    expect(chosen.root.textContent).toContain('El asistente usará la cuenta «work»');
    expect(chosen.root.textContent).not.toContain('trabaja con');
    page?.unmount();

    const starting = await draw(two, {
      canWrite: false,
      link: { ...DIRECT, state: 'starting', account: { name: 'work' } },
    });
    expect(starting.root.textContent).toContain('arrancando con la cuenta «work»');
  });

  it.each<[string, NonNullable<AssistantAccounts['waiting']>, string]>([
    [
      'accepted during a turn',
      { agents: 2, for: 'turn', accepted: true },
      'Aceptado: cambia cuando termine esta respuesta.',
    ],
    ['a request', { agents: 0, for: 'request' }, 'Responde primero lo que te pide.'],
    [
      'an accepted request',
      { agents: 0, for: 'request', accepted: true },
      'Aceptado. Responde primero lo que te pide.',
    ],
    ['a sign-in', { agents: 0, for: 'sign-in' }, 'Cambia cuando inicies sesión en «work».'],
  ])('says what a change waits for: %s', async (_w, waiting, said) => {
    const { root } = await draw({ ...two, chosen: 'work', waiting });

    expect(root.textContent).toContain(said);
    // Said once it is accepted, ending is offered no more.
    if (waiting.accepted) expect(root.textContent).not.toContain('y cambiar ya');
  });

  it('opens the sign-in for an account nobody is signed in to, and changes nothing', async () => {
    const {
      root,
      row,
      press: tap,
      posts,
    } = await draw({
      ...two,
      accounts: [
        two.accounts[0] as AssistantAccounts['accounts'][number],
        { name: 'work', stage: 'ready', signedIn: false },
      ],
    });

    await tap(row('work'), 'Usar');

    expect(posts()).toEqual([]);
    expect(root.textContent).toContain('otea accounts sign-in work');
    expect(root.textContent).not.toContain('sesión nueva');
  });

  it('says each window that has renewed since it was read, beside the ones that have not', async () => {
    const { row } = await draw({
      ...two,
      accounts: [
        {
          name: 'default',
          stage: 'ready',
          usage: {
            at: ago(400),
            windows: [
              { minutes: 10_080, percent: 58, resetsAt: later(5000) },
              { minutes: 300, percent: 91, resetsAt: ago(10) },
            ],
          },
        },
        { name: 'work', stage: 'ready' },
      ],
    });

    expect(row('default').textContent).toContain('58 % usado');
    expect(row('default').textContent).toContain('5 horas: renovada desde la última lectura');
    expect(row('default').textContent).not.toContain('91');
  });

  it('asks quickly for a sign-in only while the page is seen, and not for ever', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    vi.setSystemTime(NOW);
    let hidden = false;
    vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() =>
      hidden ? 'hidden' : 'visible',
    );
    try {
      const { row, press: tap } = await draw(two);
      const urls: string[] = [];
      const server = globalThis.fetch;
      vi.stubGlobal('fetch', (input: RequestInfo, init?: RequestInit) => {
        urls.push(String(input));
        return server(input, init);
      });
      const fast = () => urls.filter((url) => url.endsWith('?signing=work')).length;
      const pass = async (ms: number, step = 5_000) => {
        for (let at = 0; at < ms; at += step) {
          vi.advanceTimersByTime(step);
          await settle();
        }
      };
      // "Sign in again": it is signed in, and the box never closes by itself.
      await tap(row('work'), 'Volver a iniciar sesión');
      await pass(10_000);
      const seen = fast();
      expect(seen).toBeGreaterThanOrEqual(2);

      hidden = true;
      await pass(20_000);
      expect(fast()).toBe(seen);

      hidden = false;
      await pass(5 * 60_000, 60_000);
      const stopped = fast();
      await pass(30_000);
      expect(fast()).toBe(stopped);
    } finally {
      vi.useRealTimers();
      vi.restoreAllMocks();
    }
  });

  it('takes the focus into what it opens, and gives it back on Escape', async () => {
    const { root, row, press: tap } = await draw(two);
    const announced = root.querySelector('[role="status"].acct-said');
    expect(announced?.textContent).toBe('');

    const opener = buttonNamed(row('work'), 'Quitar') as HTMLButtonElement;
    opener.focus();
    await tap(row('work'), 'Quitar');
    const panel = row('work').querySelector('.acct-ask') as HTMLElement;
    expect(panel.contains(document.activeElement)).toBe(true);
    // The same region, there before its words.
    expect(root.querySelector('[role="status"].acct-said')).toBe(announced);
    expect(announced?.textContent).toContain('su inicio de sesión');

    await act(async () => {
      panel.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    await settle();

    expect(row('work').querySelector('.acct-ask')).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it('offers no account to add on macOS, and says why', async () => {
    const { root } = await draw({ ...two, macos: true });

    expect(buttonNamed(root, 'Agregar otra cuenta de Claude Code')).toBeUndefined();
    expect(root.textContent).toContain('todavía no se probó en macOS');
  });

  it('takes your own account whatever its sign-in reads, and opens no sign-in for it', async () => {
    const {
      root,
      row,
      press: tap,
    } = await draw({
      ...two,
      chosen: 'work',
      running: 'work',
      accounts: [
        { name: 'default', stage: 'ready', signedIn: false },
        two.accounts[1] as AssistantAccounts['accounts'][number],
      ],
    });

    await tap(row('default'), 'Usar');

    expect(root.textContent).toContain('sesión nueva');
    expect(root.textContent).not.toContain('otea accounts sign-in default');
  });

  it('says your own account starts again when only its folder differs, never a change to itself', async () => {
    const waiting = { agents: 0, for: 'turn', again: true } as const;
    const { running: _none, ...held } = two;
    const desk = await draw({ ...held, waiting });
    expect(desk.root.textContent).toContain('Empieza de nuevo en la carpeta que comparten');
    expect(desk.root.textContent).not.toContain('cambiar a default');
    expect(desk.root.textContent).not.toContain('pasará a ella');
    page?.unmount();

    const phone = await draw(two, {
      canWrite: false,
      link: { ...DIRECT, account: { name: 'default', ...waiting } },
    });
    expect(phone.root.textContent).toContain('Empieza de nuevo en la carpeta que comparten');
    expect(phone.root.textContent).not.toContain('Cambiará a');
    expect(phone.root.textContent).not.toContain('trabaja con');
  });

  it('promises a sign-in will show only where Otea checks it', async () => {
    const checked = await draw(two);
    await checked.press(checked.row('work'), 'Volver a iniciar sesión');
    expect(checked.root.textContent).toContain('Aquí aparecerá como iniciada');
    page?.unmount();

    const unchecked = await draw(
      { ...two, accounts: two.accounts.map(({ name, stage }) => ({ name, stage })) },
      { link: { ...DIRECT, harness: 'codex', harnessName: 'Codex' } },
    );
    await unchecked.press(unchecked.row('work'), 'Iniciar sesión');
    expect(unchecked.root.textContent).not.toContain('Aquí aparecerá');
    expect(unchecked.root.textContent).toContain('Otea no comprueba aquí');
  });

  it('leaves the focus on the row after a change, and on the next one after a removal', async () => {
    const changed = await draw(two);
    await changed.press(changed.row('work'), 'Usar');
    await changed.press(changed.root, 'Cambiar de cuenta');
    expect(document.activeElement).toBe(changed.row('work').querySelector('.acct-name'));
    page?.unmount();

    const third = { name: 'spare', stage: 'ready', signedIn: true } as const;
    const removed = await draw({ ...two, accounts: [...two.accounts, third] });
    await removed.press(removed.row('work'), 'Quitar');
    await removed.press(removed.row('work'), 'Quitar work');
    expect(document.activeElement).toBe(removed.row('spare').querySelector('.acct-name'));
    page?.unmount();

    const last = await draw(two);
    await last.press(last.row('work'), 'Quitar');
    await last.press(last.row('work'), 'Quitar work');
    expect(document.activeElement).toBe(
      buttonNamed(last.root, 'Agregar otra cuenta de Claude Code'),
    );
  });
});
