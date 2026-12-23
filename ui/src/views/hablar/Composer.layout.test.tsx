// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AppTestProvider } from '../../app/context.tsx';
import { testApp } from '../../shell/test-app.ts';
import { type Mounted, mount, settle, typeInto } from '../../test-dom.tsx';
import { Composer } from './Composer.tsx';

// With one line, the words and the buttons share a row; from the second line on the words take the
// whole width and the buttons stand on their own row under them.

let page: Mounted | undefined;
beforeEach(() => {
  globalThis.localStorage?.clear();
  // What a browser measures: lines of 23 px between 7 px of padding, 20 characters to a line beside
  // the buttons and 40 on a line of its own.
  vi.spyOn(HTMLTextAreaElement.prototype, 'scrollHeight', 'get').mockImplementation(function (
    this: HTMLTextAreaElement,
  ) {
    const across = this.parentElement?.hasAttribute('data-tall') ? 40 : 20;
    const lines = this.value
      .split('\n')
      .reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / across)), 0);
    return 14 + 23 * lines;
  });
});
afterEach(() => {
  page?.unmount();
  page = undefined;
  vi.restoreAllMocks();
});

it.each([
  ['the desk', false],
  ['the phone', true],
])('puts the buttons under the words from the second line on (%s)', async (_name, phone) => {
  page = mount(
    <AppTestProvider value={testApp({ phone })}>
      <Composer onSent={() => undefined} />
    </AppTestProvider>,
  );
  await settle();
  const field = page.root.querySelector('textarea') as HTMLTextAreaElement;
  const tall = () => field.parentElement?.hasAttribute('data-tall');
  await typeInto(field, 'una línea corta');
  expect(tall()).toBe(false);
  // Two lines beside the buttons, though it would fit in one without them: it stays tall.
  await typeInto(field, 'una línea que ya no cabe al lado');
  expect(tall()).toBe(true);
  await typeInto(field, 'una línea que ya no cabe al lado.');
  expect(tall()).toBe(true);
  await typeInto(field, 'dos\nlíneas');
  expect(tall()).toBe(true);
  await typeInto(field, 'corta');
  expect(tall()).toBe(false);
});
