// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type App, AppTestProvider } from '../../app/context.tsx';
import { ago, officialType } from '../../derive/fixtures.ts';
import { setLanguage } from '../../i18n/i18n.ts';
import { testApp } from '../../shell/test-app.ts';
import { type Mounted, mount, stubServer } from '../../test-dom.tsx';
import type { CollectionView, ItemView } from '../../types.ts';
import { ItemSheet } from './ItemSheet.tsx';

// D-9433f5: on the phone an item with an open question of an agent had no way to discard it: the
// assistant told the person to do it by hand, and the page had no button. The desk offers it under
// the question; the phone offers the same.

const bug = officialType('bug-triage');
const errores = {
  name: 'Errores',
  prefix: 'ERR',
  preset: 'bug-triage',
  types: [bug],
} as unknown as CollectionView;

const asking: ItemView = {
  id: 'ERR-214',
  collection: 'Errores',
  type: bug.name,
  title: 'Los lobos no cruzan el puente',
  fields: { severity: 'high', category: 'gameplay' },
  presetVersion: 3,
  state: 'fixing',
  turn: 'human',
  asks: { question: 1, by: 'Scout', text: '¿Arreglo también el río?', at: ago(5) },
  createdAt: ago(900),
  updatedAt: ago(5),
  createdBy: { kind: 'agent', name: 'Scout' },
  lease: null,
  events: [],
  transitions: [
    { to: 'wont_fix', by: 'human', reasonRequired: true, turn: 'none', closes: 'discarded' },
  ],
  relayable: [],
  missing: [],
  evidence: [],
  relations: [],
};

let page: Mounted | undefined;
beforeEach(() => {
  setLanguage('es');
  stubServer();
});
afterEach(() => {
  page?.unmount();
  page = undefined;
  vi.unstubAllGlobals();
  setLanguage('en');
});

const open = (phone: boolean) => {
  const app: App = testApp({ collections: [errores], phone });
  page = mount(
    <AppTestProvider value={app}>
      <ItemSheet
        item={asking}
        full={false}
        nav={{ prev: false, next: false }}
        onNav={() => undefined}
        onFull={() => undefined}
        onClose={() => undefined}
      />
    </AppTestProvider>,
  );
  return page.root;
};

const closers = (root: HTMLElement) =>
  [...root.querySelectorAll<HTMLElement>('.qa .actions.more button')].map((b) => b.textContent);

describe('the question of an agent on an item, on the phone', () => {
  it('leads with the question: it stands before anything folded, as on the desk', () => {
    for (const phone of [false, true]) {
      const root = open(phone);
      const question = root.querySelector('.qa');
      const folded = root.querySelector(phone ? '.p-more' : '.iv2-more');
      expect(question).not.toBeNull();
      expect(folded).not.toBeNull();
      expect(
        (question as Element).compareDocumentPosition(folded as Element) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      page?.unmount();
    }
  });

  it('offers to close the item as the desk does, beside the answer', () => {
    const desk = closers(open(false));
    expect(desk.length).toBeGreaterThan(0);
    page?.unmount();
    expect(closers(open(true))).toEqual(desk);
  });
});
