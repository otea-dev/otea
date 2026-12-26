// @vitest-environment happy-dom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setLanguage } from '../../i18n/i18n.ts';
import { buttonNamed, type Mounted, mount, press, settle } from '../../test-dom.tsx';
import { PhoneAttach } from './PhoneAttach.tsx';

// After a photo or a file is picked on the phone, the person reads at once what happened to it,
// beside the buttons they pressed: it is going up, it went in (and where), or it did not (and why).

let mounted: Mounted | undefined;
let answer: (status: number, body: unknown) => void = () => undefined;
let asked = 0;

beforeEach(() => {
  setLanguage('es');
  asked = 0;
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

async function pick(root: HTMLElement, name: string) {
  const input = [...root.querySelectorAll<HTMLInputElement>('input[type="file"]')].at(-1);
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
    mounted = mount(<PhoneAttach id="PEN-1" />);
    await pick(mounted.root, 'foto.png');
    expect(status(mounted.root)).toContain('Subiendo foto.png');

    answer(200, {});
    await settle();
    expect(status(mounted.root)).toContain('foto.png quedó en Tus adjuntos');
  });

  it('is said not to have gone in, with why, and can be sent again', async () => {
    mounted = mount(<PhoneAttach id="PEN-1" />);
    await pick(mounted.root, 'foto.png');
    answer(500, { error: { code: 'x', message: 'disco lleno' } });
    await settle();
    expect(status(mounted.root)).toContain('foto.png no se adjuntó');
    expect(status(mounted.root)).toContain('disco lleno');

    await press(buttonNamed(mounted.root, 'Reintentar'));
    expect(asked).toBe(2);
    answer(200, {});
    await settle();
    expect(status(mounted.root)).toContain('foto.png quedó en Tus adjuntos');
  });
});
