// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { type Mounted, mount, settle } from '../../test-dom.tsx';
import { Dialog } from './Dialog.tsx';

let page: Mounted | undefined;
afterEach(() => {
  page?.unmount();
  page = undefined;
});

describe('a dialog opened from a dialog', () => {
  it('keeps Tab in the one on top', async () => {
    page = mount(
      <Dialog open label="files" onClose={() => undefined}>
        <button type="button">behind</button>
        <Dialog open label="marks" onClose={() => undefined}>
          <button type="button">first</button>
          <button type="button">second</button>
        </Dialog>
      </Dialog>,
    );
    await settle();
    const first = [...document.querySelectorAll('button')].find((b) => b.textContent === 'first');
    first?.focus();
    const tab = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
    first?.dispatchEvent(tab);
    // The browser's own Tab goes on to «second»: nothing takes the focus to the dialog behind.
    expect(tab.defaultPrevented).toBe(false);
    expect(document.activeElement).toBe(first);
  });
});
