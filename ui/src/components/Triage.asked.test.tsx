// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cambios } from '../../../src/core/board/testing.ts';
import { AppTestProvider } from '../app/context.tsx';
import { item } from '../derive/fixtures.ts';
import { testApp } from '../shell/test-app.ts';
import { type Mounted, mount, nothingLeft, settle, stubServer } from '../test-dom.tsx';
import type { ItemView } from '../types.ts';
import { Triage } from './Triage.tsx';

vi.mock('../views/board/studio-board.tsx', async (original) => ({
  ...(await original<object>()),
  useStudioBoard: () => ({ live: cambios() }),
}));

// Review one by one approved without the request on the card.
const it_ = item({ id: 'CAM-3', state: 'sanalyse__review' });
const view: ItemView = {
  ...it_,
  fields: { fwhat: 'A bar that says how much is left.' },
  events: [],
  transitions: [{ to: 'done', by: 'human', reasonRequired: false, turn: 'none' }],
  relayable: [],
  missing: [],
  evidence: [],
  relations: [],
};

let page: Mounted | undefined;
afterEach(() => {
  page?.unmount();
  page = undefined;
});

describe('a card of Review one by one', () => {
  it('shows what was asked, by the board’s names', async () => {
    stubServer((path) => nothingLeft(path) ?? (path.endsWith('/CAM-3') ? view : undefined));
    page = mount(
      <AppTestProvider value={testApp({ all: [it_] })}>
        <Triage />
      </AppTestProvider>,
    );
    await settle();
    const card = page.root.querySelector('.tcard:not(.under)');
    expect(card?.textContent).toContain('Qué cambia');
    expect(card?.textContent).toContain('A bar that says how much is left.');
  });
});
