import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, vi } from 'vitest';

// For the tests that press: the page drawn by React's own root into a DOM, a press or a typed
// value dispatched as the browser does, and what the page sent to the server. A file that uses it
// runs in a DOM (`// @vitest-environment happy-dom` at its top).

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// A browser marks a canceled animation's `finished` promise as handled (Web Animations), so a page
// that never awaits it stays quiet; happy-dom leaves it an unhandled rejection. Marked here first.
if (typeof Animation !== 'undefined') {
  const cancel = Animation.prototype.cancel;
  Animation.prototype.cancel = function (this: Animation) {
    this.finished.catch(() => undefined);
    cancel.call(this);
  };
}

export type Mounted = {
  root: HTMLElement;
  render: (next: ReactNode) => void;
  unmount: () => void;
};

// A test that times out is abandoned, not stopped: its body goes on awaiting, and the clean-up that
// follows (the file's afterEach, `unmount`) runs while its `act` is still open. React then sees
// overlapping act scopes and loses count of them, and every test after it fails (97 of the 100 of a
// file once). So each `act` scope here is counted, an `unmount` ends the tests' epoch, the scope in
// flight stops at its next turn and its caller gets `TestEnded` (the body is dead, nothing is drawn
// or pressed for it), and the unmount joins an open scope instead of opening a second one.
let epoch = 0;
let open = 0;

// After every test, last of its hooks (the file's own afterEach, which unmounts, runs first): what
// is still settling belongs to a test that ended, so it is told to stop and the next test starts
// only once its scope has closed, not over it.
afterEach(async () => {
  epoch += 1;
  while (open > 0) await new Promise((resolve) => setTimeout(resolve, 1));
});

export class TestEnded extends Error {
  constructor() {
    super('the test this page belonged to has ended (it timed out): nothing more is drawn for it');
    this.name = 'TestEnded';
  }
}

async function scope(run: (ended: () => boolean) => Promise<void>): Promise<void> {
  const mine = epoch;
  const ended = () => epoch !== mine;
  open += 1;
  try {
    await act(() => run(ended));
  } finally {
    open -= 1;
  }
  if (ended()) throw new TestEnded();
}

export function mount(node: ReactNode): Mounted {
  const root = document.createElement('div');
  document.body.append(root);
  let react: Root | undefined;
  act(() => {
    react = createRoot(root);
    react.render(node);
  });
  return {
    root,
    render: (next: ReactNode) => react?.render(next),
    unmount: () => {
      epoch += 1;
      if (open > 0) react?.unmount();
      else act(() => react?.unmount());
      root.remove();
    },
  };
}

// Lets what a press started settle: the fetches it awaits, the renders after them.
export async function settle(): Promise<void> {
  await scope(async (ended) => {
    for (let i = 0; i < 5 && !ended(); i++) await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

export async function press(el: Element | null | undefined): Promise<void> {
  if (!(el instanceof HTMLElement)) throw new Error('nothing to press');
  await scope(async () => el.click());
  await settle();
}

// Types into a text box as the person does: React hears the input event.
export async function typeInto(el: Element | null | undefined, text: string): Promise<void> {
  if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement))
    throw new Error('no text box to type into');
  const proto = Object.getPrototypeOf(el) as object;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
  await scope(async () => {
    setter?.call(el, text);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

// The button whose own text is `text`, exactly.
export function buttonNamed(root: HTMLElement, text: string): HTMLButtonElement | undefined {
  return [...root.querySelectorAll('button')].find((b) => b.textContent?.trim() === text);
}

export type Sent = { method: string; url: string; body: unknown };

// What an item page reads beside the item, each answered as a server with nothing to say: no file
// opened yet, no push outside Otea, no board.
const QUIET: Readonly<Record<string, unknown>> = {
  opened: { evidence: [] },
  drift: { drift: null },
  'merged-outside': { merged: null },
  'local-behind': { behind: null },
  'diff-tip': { off: null },
  boards: { boards: [] },
  // Nothing the person reported comes with this version (the update waits to know before it says).
  news: { news: null },
};

// A hand-in read with nothing left to see: what a surface that asks while it does not know needs.
export const nothingLeft = (path: string): unknown =>
  path.endsWith('/hand-in')
    ? { progress: { total: 0, seen: 0, unseen: 0, same: 0, ok: 0, fix: 0 } }
    : undefined;

// The server as the page reaches it: every write recorded as sent, each read answered by `read`
// (a JSON value for its path, or undefined), then as a quiet server, else with a 404.
export function stubServer(read: (path: string) => unknown = () => undefined): Sent[] {
  const sent: Sent[] = [];
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = String(input instanceof Request ? input.url : input);
    const method = (init.method ?? 'GET').toUpperCase();
    const json = (value: unknown, status = 200) =>
      new Response(JSON.stringify(value), {
        status,
        headers: { 'content-type': 'application/json' },
      });
    if (method === 'GET') {
      const path = new URL(url, 'http://127.0.0.1').pathname;
      const value = read(path) ?? QUIET[path.split('/').pop() ?? ''];
      return value === undefined ? json({ error: { code: 'not_found' } }, 404) : json(value);
    }
    const body = typeof init.body === 'string' ? (JSON.parse(init.body) as unknown) : init.body;
    sent.push({ method, url, body });
    return json({});
  });
  return sent;
}
