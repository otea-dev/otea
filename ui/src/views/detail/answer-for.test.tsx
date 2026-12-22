// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type App, AppTestProvider } from '../../app/context.tsx';
import { ago, NOW, officialType } from '../../derive/fixtures.ts';
import { setLanguage } from '../../i18n/i18n.ts';
import { testApp } from '../../shell/test-app.ts';
import { type Mounted, mount, stubServer } from '../../test-dom.tsx';
import type { CollectionView, ItemView } from '../../types.ts';
import { ItemSheet } from './ItemSheet.tsx';

// B19: codex asked, claude worked on something else, and codex's question page said «claude is
// working; it will see it when it waits again». The page speaks of whom the answer is for.

const bug = officialType('bug-triage');
const errores = {
  name: 'Errores',
  prefix: 'ERR',
  preset: 'bug-triage',
  types: [bug],
} as unknown as CollectionView;

const question: ItemView = {
  id: 'ERR-214',
  collection: 'Errores',
  type: bug.name,
  title: 'Los lobos no cruzan el puente',
  fields: { severity: 'high', category: 'gameplay' },
  presetVersion: 3,
  state: 'fixing',
  turn: 'human',
  asks: { question: 1, by: 'codex', text: '¿Arreglo también el río?', at: ago(5) },
  answerFor: 'codex',
  createdAt: ago(900),
  updatedAt: ago(5),
  createdBy: { kind: 'agent', name: 'codex' },
  lease: { holder: 'codex', expiresAt: new Date(NOW + 600_000).toISOString() },
  events: [],
  transitions: [],
  relayable: [],
  missing: [],
  evidence: [],
  relations: [],
};
const { asks: _asks, ...rest } = question;
const answered: ItemView = { ...rest, turn: 'agent' };

const agent = (name: string, status: string, holding: string[]) => ({
  name,
  harness: null,
  holding,
  lastSeen: ago(0.5),
  live: status !== 'away' && status !== 'silent',
  waiting: false,
  status,
});
const claude = agent('claude', 'working', ['ERR-300']);

let page: Mounted | undefined;

beforeEach(() => {
  setLanguage('es');
  stubServer();
  window.localStorage.clear();
});
afterEach(() => {
  page?.unmount();
  page = undefined;
  vi.unstubAllGlobals();
  setLanguage('en');
});

const text = (item: ItemView, agents: object[]) => {
  const app: App = testApp({ collections: [errores], agents: agents as App['agents'] });
  page = mount(
    <AppTestProvider value={app}>
      <ItemSheet
        item={item}
        full={false}
        nav={{ prev: false, next: false }}
        onNav={() => undefined}
        onFull={() => undefined}
        onClose={() => undefined}
      />
    </AppTestProvider>,
  );
  return page.root.textContent ?? '';
};

describe('the line about who will see the answer', () => {
  it.each([
    ['the question', question],
    ['after the answer', answered],
  ])('names the asker, not another agent at work (%s)', (_, item) => {
    const said = text(item, [claude, agent('codex', 'connected', ['ERR-214'])]);
    expect(said).toContain('codex está conectado; lo verá cuando vuelva a esperar.');
    expect(said).not.toContain('claude está');
  });

  it('says nothing of listening while the asker waits for that item', () => {
    const waiting = { ...agent('codex', 'listening', ['ERR-214']), waitsItem: 'ERR-214' };
    const said = text(question, [claude, waiting]);
    expect(said).not.toContain('cuando vuelva a esperar');
    expect(said).not.toContain('claude está');
  });

  it('says the asker is not listening when it left, never that another will see it', () => {
    const said = text(question, [claude, agent('codex', 'away', [])]);
    expect(said).toContain(
      'codex no está atento ahora. Tu respuesta queda en el ítem: la lee quien lo tome.',
    );
    expect(said).not.toContain('claude está');
  });
});
