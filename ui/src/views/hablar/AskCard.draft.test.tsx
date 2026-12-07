// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppTestProvider } from '../../app/context.tsx';
import { ago, item, NOW } from '../../derive/fixtures.ts';
import { setLanguage } from '../../i18n/i18n.ts';
import { testApp } from '../../shell/test-app.ts';
import { type Mounted, mount, press, settle, typeInto } from '../../test-dom.tsx';
import type { Item } from '../../types.ts';
import { AskCard } from './Branch.tsx';

// D-aceba0 (n6): the words written as the answer to an agent's question were lost when the page
// reloaded. They are kept per project, thing and question, on this browser, until they go.

const store = new Map<string, string>();
let page: Mounted | undefined;

beforeEach(() => {
  setLanguage('en');
  store.clear();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => store.set(k, v),
    removeItem: (k: string) => store.delete(k),
  });
});
afterEach(() => {
  page?.unmount();
  page = undefined;
  vi.unstubAllGlobals();
});

const asked = (question: string, optionText: number[] = []): Item =>
  item({
    id: 'CAM-14',
    turn: 'human',
    asks: {
      question: 1,
      by: 'worker',
      text: question,
      at: ago(3),
      options: ['Use the staging key', 'Write the details myself'],
      recommended: 1,
      optionText,
    },
  });

async function open(ask: Item) {
  page?.unmount();
  page = mount(
    <AppTestProvider value={testApp({ now: NOW, project: { id: 'p1', name: 'p1', icon: null } })}>
      <AskCard item={ask} />
    </AppTestProvider>,
  );
  await settle();
  return page.root;
}
const box = (root: HTMLElement) => root.querySelector<HTMLTextAreaElement>('.hb-own textarea');
const buttons = (root: HTMLElement) => [...root.querySelectorAll('button')];

describe('the words of an answer in Talk that were not sent', () => {
  it('are in the box again when the page loads, with the option they explain', async () => {
    let root = await open(asked('Which key do I use?', [2]));
    await press(buttons(root).find((b) => b.textContent?.includes('Write the details myself')));
    await typeInto(box(root), 'the sandbox key, ends in 42');

    root = await open(asked('Which key do I use?', [2]));

    expect(box(root)?.value).toBe('the sandbox key, ends in 42');
    // Still the explanation of that option: it goes with it, not as a bare text.
    expect(root.querySelector('.hb-does')?.textContent).toContain('Write the details myself');
  });

  it('belong to their own question: another question on the same item starts empty', async () => {
    let root = await open(asked('Which key do I use?'));
    await press(buttons(root).find((b) => b.textContent === 'Write something else'));
    await typeInto(box(root), 'half an answer');

    root = await open(asked('Where does the file go?'));

    expect(box(root)).toBeNull();
  });

  it('are gone when the box is emptied or the question is answered', async () => {
    let root = await open(asked('Which key do I use?'));
    await press(buttons(root).find((b) => b.textContent === 'Write something else'));
    await typeInto(box(root), 'x');
    await typeInto(box(root), '');

    root = await open(asked('Which key do I use?'));
    expect(box(root)).toBeNull();
  });
});
