// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AssistantLink, HarnessFound } from '../../../src/core/assistant-link.ts';
import { type App, AppTestProvider } from '../app/context.tsx';
import { NOW } from '../derive/fixtures.ts';
import { setLanguage } from '../i18n/i18n.ts';
import { testApp } from '../shell/test-app.ts';
import { buttonNamed, type Mounted, mount, press, settle, stubServer } from '../test-dom.tsx';
import { ConnectSteps } from './ConnectSteps.tsx';

// The first time: Otea offers to start the agent itself, and nothing runs before the tap.

let found: HarnessFound[];
const server = () =>
  stubServer((path) => {
    if (path.endsWith('/assistant/harnesses')) return { harnesses: found };
    if (path.endsWith('/project/settings')) return { root: 'D:/work/reparto' };
    if (path.endsWith('/agent-prompt')) return { kind: 'assistant', prompt: 'Eres el asistente.' };
    return undefined;
  });

let page: Mounted | undefined;
beforeEach(() => {
  setLanguage('es');
  found = [
    { id: 'codex', name: 'Codex', installed: false, site: 'https://example.invalid/codex' },
    { id: 'claude', name: 'Claude Code', installed: true, version: '2.1.356' },
    { id: 'opencode', name: 'OpenCode', installed: true },
  ];
});
afterEach(() => {
  page?.unmount();
  page = undefined;
  vi.unstubAllGlobals();
  setLanguage('en');
});

const unchosen: AssistantLink = { mode: 'direct', chosen: false };
const phoneApp = {
  phone: true,
  session: { canWrite: true, canConfigure: false, canManageDevices: false },
};

async function draw(link: AssistantLink | undefined, app: Partial<App> = {}, mode = 'first') {
  page = mount(
    <AppTestProvider value={testApp({ now: NOW, assistantLink: link, assistant: null, ...app })}>
      <ConnectSteps mode={mode as 'first' | 'away'} />
    </AppTestProvider>,
  );
  await settle();
  return page.root;
}

describe('connecting the assistant for the first time', () => {
  it('offers the installed agents and starts nothing before the tap', async () => {
    const sent = server();
    const root = await draw(unchosen);
    expect(sent).toEqual([]);
    expect(root.querySelector('.cs-steps')).toBeNull();
    await press(buttonNamed(root, 'Conectar Claude Code'));
    expect(sent.map((s) => s.body)).toEqual([{ mode: 'direct', harness: 'claude' }]);
  });

  it('says before the tap what the project makes it run, and whose permissions it follows', async () => {
    found = found.map((each) => ({
      ...each,
      ...(each.id === 'claude' ? { brings: ['.claude/settings.json', '.mcp.json'] } : {}),
      ...(each.id === 'opencode' ? { ownPermissions: true } : {}),
      ...(each.id === 'codex' ? { installed: true, writesHome: true } : {}),
    }));
    server();
    const root = await draw(unchosen);
    const said = () => root.querySelector('.link-caution')?.textContent ?? '';
    await press(root.querySelector('[data-harness="claude"]'));
    expect(said()).toContain('.claude/settings.json, .mcp.json');
    expect(said()).toContain('confías');
    await press(root.querySelector('[data-harness="opencode"]'));
    expect(said()).toContain('OpenCode sigue los permisos de su propia configuración');
    expect(said()).not.toContain('.mcp.json');
    await press(root.querySelector('[data-harness="codex"]'));
    expect(said()).toContain('Codex puede escribir en la carpeta de Otea');
  });

  it('connects an agent of its own only once its command is written', async () => {
    const sent = server();
    const root = await draw(unchosen);
    await press(root.querySelector('[data-harness="custom"]'));
    expect(buttonNamed(root, 'Conectar tu agente')?.disabled).toBe(true);
    expect(root.querySelector('.link-caution')?.textContent).toContain('sin preguntarte');
    expect(sent).toEqual([]);
  });

  it('goes by hand on request, and back', async () => {
    const sent = server();
    const root = await draw(unchosen);
    await press(buttonNamed(root, 'Prefiero conectarlo a mano'));
    expect(sent.map((s) => s.body)).toEqual([{ mode: 'manual' }]);
    expect(root.querySelector('.cs-steps')).not.toBeNull();
    await press(buttonNamed(root, 'Mejor que lo abra Otea'));
    expect(buttonNamed(root, 'Conectar Claude Code')).toBeDefined();
  });

  it('says when none is installed, where to get one and how to do it by hand', async () => {
    server();
    found = [{ id: 'codex', name: 'Codex', installed: false, site: 'https://example.invalid/c' }];
    const root = await draw(unchosen);
    expect(root.textContent).toContain('No hay ninguno de estos agentes instalado');
    expect(root.querySelector('a[href="https://example.invalid/c"]')).not.toBeNull();
    expect(root.querySelector<HTMLButtonElement>('.link-go .btn.primary')?.disabled).toBe(true);
    expect(buttonNamed(root, 'Prefiero conectarlo a mano')).toBeDefined();
  });

  it('goes on saying that it connects once the press was taken, until the page reads it', async () => {
    server();
    const root = await draw(unchosen);
    await press(buttonNamed(root, 'Conectar Claude Code'));
    await settle();
    expect(buttonNamed(root, 'Conectando…')?.disabled).toBe(true);

    page?.unmount();
    vi.stubGlobal('fetch', async (url: RequestInfo | URL) =>
      String(url).endsWith('/harnesses')
        ? new Response(JSON.stringify({ harnesses: found }))
        : new Response('{}', { status: 500 }),
    );
    const refused = await draw(unchosen);
    await press(buttonNamed(refused, 'Conectar Claude Code'));
    await settle();
    expect(buttonNamed(refused, 'Conectar Claude Code')?.disabled).toBe(false);
  });

  it('says that it is starting, and why it could not', async () => {
    server();
    const starting = await draw({ ...unchosen, harness: 'claude', state: 'starting' });
    expect(buttonNamed(starting, 'Conectando…')?.disabled).toBe(true);
    page?.unmount();
    const failed = await draw({
      ...unchosen,
      harness: 'claude',
      harnessName: 'Claude Code',
      state: 'failed',
      failure: { kind: 'signed-out', at: new Date(NOW).toISOString() },
    });
    expect(failed.querySelector('[role=alert]')?.textContent).toContain(
      'Claude Code no tiene la sesión iniciada',
    );
    expect(buttonNamed(failed, 'Reintentar')).toBeDefined();
  });

  it('offers nothing while another Otea holds the assistant', async () => {
    server();
    const root = await draw({ ...unchosen, elsewhere: true });
    expect(root.textContent).toBe('Tu asistente está abierto en otra ventana de Otea');
  });

  it('is done on the computer, says the phone', async () => {
    const sent = server();
    const root = await draw(unchosen, phoneApp);
    expect(root.textContent).toContain('Se conecta desde tu equipo');
    expect(root.querySelector('button')).toBeNull();
    expect(sent).toEqual([]);
  });

  it('keeps the steps by hand for whoever chose them, and shows nothing to paste once held', async () => {
    server();
    const manual = await draw({ mode: 'manual', chosen: true });
    expect(manual.querySelector('.cs-steps')).not.toBeNull();
    page?.unmount();
    const held = await draw({ mode: 'direct', chosen: true }, {}, 'away');
    expect(held.textContent).toBe('');
  });
});
