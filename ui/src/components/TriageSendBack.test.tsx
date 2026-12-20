// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ItemNote } from '../../../src/core/board/notes.ts';
import { ago, item } from '../derive/fixtures.ts';
import { setLanguage } from '../i18n/i18n.ts';
import { buttonNamed, type Mounted, mount, press, stubServer, typeInto } from '../test-dom.tsx';
import type { ItemView, Move } from '../types.ts';
import { TriCard } from './Triage.tsx';

// Triage's box for Devolver says what the press does, as the item page's does: how many comments
// already go with it, that more words are optional, and a button that reads Devolver, not «Enviar».

const again: Move = { to: 'sdesign__doing', by: 'human', reasonRequired: true, turn: 'agent' };
const plan: Move = { to: 'splanit__doing', by: 'human', reasonRequired: false, turn: 'agent' };
const adr = item({ id: 'IDE-2', collection: 'Ideas', title: 'ADR: dónde se guardan los datos' });
const view: ItemView = {
  ...adr,
  state: 'sdesign__review',
  events: [],
  transitions: [plan, again],
  relayable: [],
  missing: [],
  evidence: [],
  relations: [],
  createdAt: ago(60),
} as ItemView;

const comment = (n: number): ItemNote => ({
  note: n,
  text: `cambia esto ${n}`,
  at: ago(5),
  by: 'fede',
  step: 'sdesign',
  stepName: 'Diseñar',
  round: 1,
  delivered: { done: 0, of: 0 },
  review: { for: { step: 'sdesign', round: 1 } },
});

let page: Mounted | undefined;
beforeEach(() => {
  setLanguage('es');
  stubServer();
});
afterEach(() => {
  page?.unmount();
  vi.unstubAllGlobals();
  setLanguage('en');
});

function open(comments: number, onDecide = vi.fn()) {
  page = mount(
    <TriCard
      item={adr}
      under={false}
      view={view}
      round={{ figures: [], fields: [], files: [], gate: undefined, pending: false }}
      words={{ agent: 'Mender', say: '', round: 1 }}
      state="Diseñar"
      phone={false}
      wordOf={(state) => state}
      register={() => undefined}
      onDecide={onDecide}
      onOpen={() => undefined}
      note={{
        onSend: async () => true,
        left: Array.from({ length: comments }, (_, i) => comment(i + 1)),
        pending: () => true,
      }}
    />,
  );
  return { root: page.root, onDecide };
}

describe('the box of Devolver… on a Triage card', () => {
  it('says how many comments go with it, that more words are optional, and sends with them', async () => {
    const { root, onDecide } = open(2);
    await press(buttonNamed(root, 'Devolver…'));
    const box = root.querySelector('.tri-notes') as HTMLElement;
    expect(box.textContent).toMatch(/2 comentarios/);
    expect(box.textContent).toMatch(/opcional/i);
    expect(buttonNamed(box, 'Enviar')).toBeUndefined();

    await press(buttonNamed(box, 'Devolver con 2 comentarios'));
    expect(onDecide).toHaveBeenCalledWith('send', '');
  });

  it('with no comments asks for the words, and Devolver waits for them', async () => {
    const { root, onDecide } = open(0);
    await press(buttonNamed(root, 'Devolver…'));
    const box = root.querySelector('.tri-notes') as HTMLElement;
    expect(box.textContent).toMatch(/qué hay que cambiar/i);
    expect(buttonNamed(box, 'Devolver')?.disabled).toBe(true);

    await typeInto(box.querySelector('textarea'), 'cambia el título');
    await press(buttonNamed(box, 'Devolver'));
    expect(onDecide).toHaveBeenCalledWith('send', 'cambia el título');
  });
});
