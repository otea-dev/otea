import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import { AppTestProvider } from '../../app/context.tsx';
import { ago, officialType } from '../../derive/fixtures.ts';
import { setLanguage } from '../../i18n/i18n.ts';
import { testApp } from '../../shell/test-app.ts';
import type { CollectionView, ItemView } from '../../types.ts';
import { ItemSheet } from './ItemSheet.tsx';

// TS-31: offline, a paired phone opened an item it kept and lost the agent's question: it said the
// desk's «Ejecuta otea open», with no offline banner. The question stays, with what waits for the PC.

afterEach(() => setLanguage('en'));

const bug = officialType('bug-triage');
const errores = {
  name: 'Errores',
  prefix: 'ERR',
  preset: 'bug-triage',
  types: [bug],
} as unknown as CollectionView;

const asked: ItemView = {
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
  transitions: [],
  relayable: [],
  missing: [],
  evidence: [],
  relations: [],
};

const offline = (phone: boolean) =>
  testApp({
    collections: [errores],
    phone,
    session: { canWrite: false, canConfigure: false, canManageDevices: false },
    sync: { offline: true, syncedAt: Date.parse(ago(30)) },
  });

const render = (phone: boolean, item: ItemView = asked) =>
  renderToStaticMarkup(
    <AppTestProvider value={offline(phone)}>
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

describe('an item kept for offline', () => {
  it.each([
    ['on the phone', true],
    ['on the desk', false],
  ])('shows the question it kept, to answer once the PC is back, %s', (_, phone) => {
    setLanguage('es');
    const html = render(phone);
    expect(html).toContain('¿Arreglo también el río?');
    // Its own line, not the close-as hint a narrow sheet hides.
    expect(html).toContain(
      '<p class="said offline" role="status">Podrás responder cuando vuelva la conexión.</p>',
    );
    expect(html).not.toContain('otea open');
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Enviar respuesta<\/button>/);
  });

  it('says why it cannot act, not the desk’s sign-in, on an item with no question', () => {
    setLanguage('en');
    const { asks: _, ...unasked } = asked;
    const html = render(true, unasked);
    expect(html).toContain('You can act once the connection is back.');
    expect(html).not.toContain('otea open');
  });

  // D-03cf35 (target study rc16): the PC stopped answering, and the list showed «en tu revisión» while
  // the page of the same item, an older copy kept from before, said its agent was still doing it.
  // Two copies of one item made at two times disagree: the page says it is the older one.
  it('says it is an older copy than the list when the list has the item further on', () => {
    setLanguage('en');
    const { asks: _, ...unasked } = asked;
    const further = { ...unasked, state: 'review', updatedAt: ago(1) };
    const app = { ...offline(false), all: [further] } as ReturnType<typeof offline>;
    const html = renderToStaticMarkup(
      <AppTestProvider value={app}>
        <ItemSheet
          item={unasked}
          full={false}
          nav={{ prev: false, next: false }}
          onNav={() => undefined}
          onFull={() => undefined}
          onClose={() => undefined}
        />
      </AppTestProvider>,
    );
    expect(html).toContain('older copy than the list');
    // Seen alike, nothing is said: the page and the list agree.
    expect(render(false, unasked)).not.toContain('older copy');
  });

  // The phone's item page covers the line under the top bar: it carries its own.
  it('keeps the offline banner on the phone’s item page', () => {
    setLanguage('es');
    expect(render(true)).toContain('class="offline-bar"');
  });
});
