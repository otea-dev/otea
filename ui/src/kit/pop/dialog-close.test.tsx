// @vitest-environment happy-dom
import { act, StrictMode, useState } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { type Mounted, mount } from '../../test-dom.tsx';
import { Dialog } from './Dialog.tsx';

// The close is a move that ends later. It gives the focus back then, unless the dialog was taken off
// the page meanwhile: the person may be doing something else by that time.

let page: Mounted | null = null;
let set: (next: { open: boolean; there: boolean }) => void = () => undefined;
let opener: HTMLButtonElement;
let elsewhere: HTMLButtonElement;

function Page() {
  const [state, setState] = useState({ open: true, there: true });
  set = setState;
  return state.there ? (
    <Dialog open={state.open} label="Question" onClose={() => undefined}>
      <button type="button" data-i>
        Answer
      </button>
    </Dialog>
  ) : null;
}

beforeEach(() => {
  vi.useFakeTimers();
  opener = document.createElement('button');
  elsewhere = document.createElement('button');
  document.body.append(opener, elsewhere);
  opener.focus();
});

afterEach(() => {
  page?.unmount();
  page = null;
  document.body.replaceChildren();
  vi.useRealTimers();
});

const moveEnds = () => act(() => vi.advanceTimersByTimeAsync(5_000));

it('gives the focus back once it has closed, also under StrictMode', async () => {
  page = mount(
    <StrictMode>
      <Page />
    </StrictMode>,
  );
  expect(document.activeElement?.textContent).toBe('Answer');
  act(() => set({ open: false, there: true }));
  await moveEnds();
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(document.activeElement).toBe(opener);
});

it('gives the focus back as it is taken off the page while closing, if nothing else holds it', () => {
  page = mount(<Page />);
  act(() => set({ open: false, there: true }));
  act(() => set({ open: false, there: false }));
  expect(document.activeElement).toBe(opener);
});

it('leaves the focus where the person put it before it was taken off the page', async () => {
  page = mount(<Page />);
  act(() => set({ open: false, there: true }));
  elsewhere.focus();
  act(() => set({ open: false, there: false }));
  await moveEnds();
  expect(document.activeElement).toBe(elsewhere);
});

it('does nothing more when it is taken off the page while closing', async () => {
  page = mount(<Page />);
  act(() => set({ open: false, there: true }));
  act(() => set({ open: false, there: false }));
  elsewhere.focus();
  await moveEnds();
  expect(document.activeElement).toBe(elsewhere);
});
