// @vitest-environment happy-dom
import { act, useState } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AppTestProvider } from '../app/context.tsx';
import { workspace } from '../app/workspace.ts';
import { setLanguage } from '../i18n/i18n.ts';
import { BottomSheet } from '../phone/BottomSheet.tsx';
import { testApp } from '../shell/test-app.ts';
import { type Mounted, mount, settle, stubServer } from '../test-dom.tsx';
import { DetailHost } from '../views/detail/DetailHost.tsx';
import { isShown } from './seats.ts';

// A sheet on its way out is still drawn while it animates: what is in it is gone already, so a
// dictation into it ends when it starts to close, not when it has closed.

let page: Mounted | undefined;
beforeEach(() => {
  setLanguage('en');
  stubServer(() => ({ name: 'quill', agent: null }));
});
afterEach(() => {
  page?.unmount();
  page = undefined;
  workspace.set({ agent: null, full: false });
  vi.unstubAllGlobals();
});

it("a phone sheet's content is out of reach as soon as it starts to close", async () => {
  let close: () => void = () => undefined;
  function Sheet() {
    const [open, setOpen] = useState(true);
    close = () => setOpen(false);
    return (
      <BottomSheet open={open} label="x" onClose={close}>
        <p className="inside">x</p>
      </BottomSheet>
    );
  }
  page = mount(<Sheet />);
  await settle();
  expect(isShown(document.querySelector('.inside'))).toBe(true);
  await act(async () => close());
  const inside = document.querySelector('.inside');
  expect(inside === null || !isShown(inside)).toBe(true);
});

it("the item's sheet too, and it is there again if it is opened while it closes", async () => {
  page = mount(
    <AppTestProvider value={testApp()}>
      <div className="main">
        <section className="view" />
        <DetailHost />
      </div>
    </AppTestProvider>,
  );
  await act(async () => workspace.set({ agent: 'quill' }));
  await settle();
  const sheet = () => page?.root.querySelector('.sheet') ?? null;
  expect(isShown(sheet())).toBe(true);
  await act(async () => workspace.set({ agent: null }));
  expect(sheet()).not.toBeNull();
  expect(isShown(sheet())).toBe(false);
  await act(async () => workspace.set({ agent: 'quill' }));
  expect(isShown(sheet())).toBe(true);
});
