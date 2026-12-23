// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { holdTab, onDialogTab } from './focus.ts';

// A review holds Tab inside itself, and the toast stands outside it: Tab goes through both.
afterEach(() => {
  document.body.innerHTML = '';
});

const page = () => {
  document.body.innerHTML = `
    <div id="review"><button id="first">a</button><button id="last">b</button></div>
    <div id="toast"><button id="undo" hidden>Undo</button><button id="close">x</button></div>`;
  return {
    review: document.querySelector<HTMLElement>('#review') as HTMLElement,
    toast: document.querySelector<HTMLElement>('#toast') as HTMLElement,
  };
};

// Where the keyboard is after Tab from `from`, in a page where the browser moves nothing itself.
const tab = (from: string, shift = false, beside = true): string => {
  const { review, toast } = page();
  document.querySelector<HTMLElement>(`#${from}`)?.focus();
  const event = new KeyboardEvent('keydown', { key: 'Tab', shiftKey: shift, cancelable: true });
  onDialogTab(review, event, beside ? toast : null);
  return document.activeElement?.id ?? '';
};

describe('Tab with a toast beside the dialog', () => {
  it('goes from the end of the dialog to the toast, past its hidden button, and back in', () => {
    expect(tab('last')).toBe('close');
    expect(tab('close')).toBe('first');
    expect(tab('first', true)).toBe('close');
    expect(tab('close', true)).toBe('last');
  });

  it('wraps inside the dialog with no toast', () => {
    expect(tab('last', false, false)).toBe('first');
    expect(tab('first', true, false)).toBe('last');
  });
});

// A window opened from a review hangs from the layer, outside the review: Tab stays in it.
describe('Tab in a window of the layer over a review', () => {
  it('is left to that window, and the review takes it everywhere else', () => {
    document.body.innerHTML = `
      <div id="review"><button id="in">a</button></div>
      <div class="layer"><div role="dialog"><button id="one">a</button></div></div>`;
    const release = holdTab(() => document.querySelector<HTMLElement>('#review'));
    const tabFrom = (id: string) => {
      document.querySelector<HTMLElement>(`#${id}`)?.focus();
      const event = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
      document.activeElement?.dispatchEvent(event);
      return document.activeElement?.id;
    };

    expect(tabFrom('one')).toBe('one');
    expect(tabFrom('in')).toBe('in');
    release();
  });
});
