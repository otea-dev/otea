// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setLanguage } from '../../i18n/i18n.ts';
import { buttonNamed, type Mounted, mount, press, settle } from '../../test-dom.tsx';
import type { TypeView } from '../../types.ts';
import { PhoneAttach } from './PhoneAttach.tsx';

// After a photo or a file is picked on the phone, the person reads at once what happened to it,
// beside the buttons they pressed: it is going up, it went in (and where), or it did not (and why).

let mounted: Mounted | undefined;
let answer: (status: number, body: unknown) => void = () => undefined;
let asked = 0;
let scrolled = 0;
// A type whose page draws the part `shots`, as a board whose form asks for images.
const type = {
  layout: { evidence: [{ module: 'images', id: 'shots' }], body: [], side: [] },
} as unknown as TypeView;

// What the server answers: the records of what it stored.
const record = (filename: string, module: string | null = null) => [
  {
    id: 7,
    itemId: 'PEN-1',
    role: 'single',
    module,
    kind: 'image',
    filename,
    contentType: 'image/png',
    size: 1,
    sha256: 'a'.repeat(64),
    caption: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    actor: { kind: 'human', name: 'human' },
    channel: 'ui',
  },
];

beforeEach(() => {
  setLanguage('es');
  asked = 0;
  scrolled = 0;
  HTMLElement.prototype.scrollIntoView = () => {
    scrolled += 1;
  };
  vi.stubGlobal('fetch', () => {
    asked += 1;
    return new Promise<Response>((ok) => {
      answer = (status, body) =>
        ok(
          new Response(JSON.stringify(body), {
            status,
            headers: { 'content-type': 'application/json' },
          }),
        );
    });
  });
});
afterEach(() => {
  mounted?.unmount();
  vi.unstubAllGlobals();
  setLanguage('en');
});

const view = (open = true) => <PhoneAttach id="PEN-1" type={type} open={open} />;
const inputs = (root: HTMLElement) => [
  ...root.querySelectorAll<HTMLInputElement>('input[type="file"]'),
];

async function pick(root: HTMLElement, name: string) {
  const input = inputs(root).at(-1);
  if (!input) throw new Error('no file input');
  Object.defineProperty(input, 'files', {
    configurable: true,
    value: [new File(['x'], name)],
  });
  await act(async () => {
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

const status = (root: HTMLElement) => root.querySelector('[role="status"]')?.textContent ?? '';

describe('a file the person adds on the phone', () => {
  it('is said going up, then where it went in', async () => {
    mounted = mount(view());
    await pick(mounted.root, 'foto.png');
    expect(status(mounted.root)).toContain('Subiendo foto.png');

    answer(201, record('foto.png'));
    await settle();
    expect(status(mounted.root)).toContain('foto.png quedó en Tus adjuntos');
    expect(buttonNamed(mounted.root, 'Verlo')).toBeTruthy();
  });

  it('is not said to be in Tus adjuntos when the board filed it in a part', async () => {
    mounted = mount(view());
    await pick(mounted.root, 'foto.png');
    answer(201, record('foto.png', 'shots'));
    await settle();
    expect(status(mounted.root)).toContain('foto.png');
    expect(status(mounted.root)).toContain('adjuntado');
    expect(status(mounted.root)).not.toContain('Tus adjuntos');
    expect(mounted.root.textContent).not.toContain('Verlo');
  });

  it('is said not to have gone in, with why, and can be sent again', async () => {
    mounted = mount(view());
    await pick(mounted.root, 'foto.png');
    answer(500, { error: { code: 'x', message: 'disco lleno' } });
    await settle();
    expect(status(mounted.root)).toContain('foto.png no se adjuntó');
    expect(status(mounted.root)).toContain('disco lleno');

    await press(buttonNamed(mounted.root, 'Reintentar'));
    expect(asked).toBe(2);
    answer(201, record('foto.png'));
    await settle();
    expect(status(mounted.root)).toContain('foto.png quedó en Tus adjuntos');
  });

  it('keeps the failure and its retry when no more can be added', async () => {
    mounted = mount(view());
    await pick(mounted.root, 'foto.png');
    const page = mounted;
    await act(async () => page.render(view(false)));
    answer(500, { error: { code: 'x', message: 'sin red' } });
    await settle();
    expect(inputs(mounted.root)).toHaveLength(0);
    expect(status(mounted.root)).toContain('foto.png no se adjuntó');
    expect(buttonNamed(mounted.root, 'Reintentar')).toBeTruthy();
  });

  it('takes no second pick while one goes up', async () => {
    mounted = mount(view());
    await pick(mounted.root, 'foto.png');
    const buttons = () => [...(mounted?.root.querySelectorAll('button.ev-attach') ?? [])];
    expect(buttons().every((b) => (b as HTMLButtonElement).disabled)).toBe(true);
    answer(201, record('foto.png'));
    await settle();
    expect(buttons().some((b) => (b as HTMLButtonElement).disabled)).toBe(false);
  });

  it('moves the page only as it starts, never when it ends', async () => {
    mounted = mount(view());
    await pick(mounted.root, 'foto.png');
    expect(scrolled).toBe(1);
    answer(201, record('foto.png'));
    await settle();
    expect(scrolled).toBe(1);
  });

  // A live region that is not displayed is not in the accessibility tree, and its first words are
  // then not told: under the real style sheet it is there before there is anything to say.
  it('has its live region in the tree before the first word', () => {
    const sheet = document.createElement('style');
    sheet.textContent = readFileSync(resolve(__dirname, '../../styles/phone.css'), 'utf8');
    document.head.append(sheet);
    mounted = mount(<div className="p-item">{view()}</div>);
    const region = mounted.root.querySelector('[role="status"]');
    expect(region).toBeTruthy();
    expect(getComputedStyle(region as Element).display).not.toBe('none');
    sheet.remove();
  });
});
