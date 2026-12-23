// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { onDialogTab } from './focus.ts';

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
