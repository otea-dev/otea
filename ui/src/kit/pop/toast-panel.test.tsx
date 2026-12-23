// @vitest-environment happy-dom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mount, settle } from '../../test-dom.tsx';
import { ToastHost, type ToastOptions, toast } from './toast.tsx';

// While the assistant's side panel is open the notice stands inside it, under its header, centred on the
// panel's width; it goes back to the top bar when the panel closes. happy-dom lays nothing out, so the
// boxes below stand where a 1024 px desk with its 520 px panel puts them.

const notice = () => document.querySelector<HTMLElement>('.toast');
const at = (name: string) => notice()?.style.getPropertyValue(name);
const send = (o: ToastOptions) =>
  act(async () => {
    toast(o);
  });

function desk(over = '') {
  document.body.innerHTML =
    '<header class="topbar"><div class="tb-start"><span></span></div><div class="tb-mid">' +
    '<a class="brand" href="#/"><svg class="brand-o"></svg><span class="brand-tea">tea</span></a></div>' +
    '<div class="tb-end"><span></span></div></header>' +
    '<aside class="ap"><header class="ap-head"></header><div class="ap-body"><div class="hb">' +
    `<div class="hb-top">${over}</div><div class="hb-chat"></div></div></div></aside>`;
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    if (this.matches('.tb-start > *')) return new DOMRect(0, 0, 200, 60);
    if (this.matches('.tb-end > *')) return new DOMRect(824, 0, 200, 60);
    if (this.matches('.brand')) return new DOMRect(472, 0, 80, 60);
    if (this.matches('.ap-head')) return new DOMRect(504, 0, 520, 72);
    if (this.matches('.strip, .words')) return new DOMRect(520, 82, 488, 48);
    return new DOMRect(0, 0, 0, 0);
  });
}

const openPanel = (open: boolean) =>
  act(async () => {
    document.documentElement.toggleAttribute('data-panel', open);
  });

beforeEach(() => {
  localStorage.clear();
  desk();
});
afterEach(() => {
  vi.restoreAllMocks();
  document.documentElement.removeAttribute('data-panel');
  document.documentElement.style.removeProperty('--ap-w');
  localStorage.clear();
});

describe('a notice with the assistant’s panel open', () => {
  it('stands inside the panel, under its header, as wide as the panel leaves', async () => {
    const page = mount(<ToastHost />);
    await openPanel(true);
    await send({ msg: 'Respondiste', undo: () => undefined });
    await settle();
    expect(notice()?.dataset.place).toBe('panel');
    // the panel begins at 1024 - 520 = 504: 12 px inside each of its edges
    expect(at('--toast-l')).toBe('516px');
    expect(at('--toast-r')).toBe('12px');
    expect(at('--toast-top')).toBe('80px');
    page.unmount();
  });

  it('follows the width the person gives the panel', async () => {
    const page = mount(<ToastHost />);
    await openPanel(true);
    await send({ msg: 'Respondiste' });
    await act(async () => document.documentElement.style.setProperty('--ap-w', '420px'));
    await settle();
    expect(at('--toast-l')).toBe('616px');
    page.unmount();
  });

  it('stands below what has a control of its own over the thread, not below mere words', async () => {
    desk('<div class="words"></div>');
    const page = mount(<ToastHost />);
    await openPanel(true);
    await send({ msg: 'Respondiste' });
    await settle();
    expect(at('--toast-top')).toBe('80px');
    page.unmount();
    desk('<div class="strip"><button type="button">Copiar</button></div>');
    const again = mount(<ToastHost />);
    await send({ msg: 'Otra vez' });
    await settle();
    expect(at('--toast-top')).toBe('138px');
    again.unmount();
  });

  it('goes back to the top bar when the panel closes, and in again when it opens', async () => {
    const page = mount(<ToastHost />);
    await send({ msg: 'Respondiste', undo: () => undefined });
    await settle();
    expect(notice()?.dataset.place).toBe('bar');
    await openPanel(true);
    await settle();
    expect(notice()?.dataset.place).toBe('panel');
    await openPanel(false);
    await settle();
    expect(notice()?.dataset.place).toBe('bar');
    expect(at('--toast-top')).toBe('');
    page.unmount();
  });

  it('gives its Deshacer to Alt+Shift+Z from wherever the focus is', async () => {
    const page = mount(<ToastHost />);
    await openPanel(true);
    await send({ msg: 'Respondiste', undo: () => undefined });
    await settle();
    await act(async () => {
      document.dispatchEvent(
        new KeyboardEvent('keydown', { code: 'KeyZ', altKey: true, shiftKey: true }),
      );
    });
    expect(document.activeElement?.hasAttribute('data-undo')).toBe(true);
    page.unmount();
  });
});
