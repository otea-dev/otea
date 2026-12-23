// @vitest-environment happy-dom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type App, AppTestProvider } from '../../app/context.tsx';
import { NOW, officialType } from '../../derive/fixtures.ts';
import { setLanguage } from '../../i18n/i18n.ts';
import { type Mounted, mount, settle } from '../../test-dom.tsx';
import type { CollectionView, ItemView } from '../../types.ts';
import { ItemSheet } from './ItemSheet.tsx';
import { Thumb } from './NotesThread.tsx';

// A picture of the phone's item page that did not load (files are not kept for offline) says so in
// words: the person never sees the browser's broken picture.

const bug = officialType('bug-triage');
const item = {
  id: 'ERR-214',
  collection: 'Errores',
  type: bug.name,
  title: 'Los lobos no cruzan el puente de cuerda',
  fields: {},
  presetVersion: 3,
  state: 'verify',
  turn: 'human',
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
  createdBy: { kind: 'agent', name: 'Scout' },
  lease: null,
  events: [],
  transitions: [{ to: 'fixed', by: 'human-ui', reasonRequired: false, turn: 'none' }],
  relayable: [],
  missing: [],
  evidence: [
    {
      id: 2,
      itemId: 'ERR-214',
      role: 'single',
      module: null,
      kind: 'image',
      filename: 'puente.png',
      contentType: 'image/png',
      size: 10,
      sha256: 'a',
      caption: null,
      createdAt: '2026-01-01T00:00:00Z',
      actor: { kind: 'agent', name: 'Mender' },
      channel: 'cli',
    },
  ],
  relations: [],
} as unknown as ItemView;

const app = {
  connection: 'live',
  version: 1,
  now: NOW,
  session: { canWrite: true, canConfigure: true, canManageDevices: true },
  all: [],
  collections: [{ name: 'Errores', prefix: 'ERR', preset: 'bug-triage', types: [bug] }],
  collectionOf: () => ({ name: 'Errores', types: [bug] }) as unknown as CollectionView,
  agents: [],
  feed: [],
  route: { view: 'toca', item: 'ERR-214' },
  phone: true,
} as unknown as App;

let page: Mounted | undefined;
beforeEach(() => {
  setLanguage('es');
  vi.stubGlobal('fetch', async (url: string) =>
    url.includes('/opened') ? new Response('{"evidence":[]}') : new Response('{}', { status: 404 }),
  );
});
afterEach(() => {
  page?.unmount();
  page = undefined;
  vi.unstubAllGlobals();
  setLanguage('en');
});

const shot = () => document.querySelector('.p-shot') as HTMLElement;

describe('a picture of the item page on a phone', () => {
  it('says it did not load, with no broken picture, and asks again when the connection returns', async () => {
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
    await settle();
    await act(async () => {
      shot().querySelector('img')?.dispatchEvent(new Event('error'));
    });
    expect(shot().querySelector('img')).toBeNull();
    expect(shot().textContent).toContain('No se pudo cargar puente.png');
    await act(async () => {
      window.dispatchEvent(new Event('online'));
    });
    expect(shot().querySelector('img')).not.toBeNull();
  });

  it('knows a very long capture for one, so its card shows the top and not a strip', async () => {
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
    await settle();
    const img = shot().querySelector('img') as HTMLImageElement;
    Object.defineProperty(img, 'naturalWidth', { value: 390, configurable: true });
    Object.defineProperty(img, 'naturalHeight', { value: 4000, configurable: true });
    await act(async () => {
      img.dispatchEvent(new Event('load'));
    });
    expect(img.hasAttribute('data-tall')).toBe(true);
  });

  it('carries the pencil on a picture the server offers to mark, and on no other', async () => {
    const [agents] = item.evidence;
    const mine = {
      ...agents,
      id: 3,
      filename: 'mine.png',
      actor: { kind: 'human', name: 'human' },
      channel: 'ui',
      markable: true,
    } as ItemView['evidence'][number];
    page = mount(
      <AppTestProvider value={app}>
        <ItemSheet
          item={{ ...item, evidence: [...item.evidence, mine] }}
          full={false}
          nav={{ prev: false, next: false }}
          onNav={() => undefined}
          onFull={() => undefined}
          onClose={() => undefined}
        />
      </AppTestProvider>,
    );
    await settle();
    expect(
      [...document.querySelectorAll('button.zm-stored')].map((b) => b.getAttribute('aria-label')),
    ).toEqual(['Marcar mine.png']);
  });

  it('draws the file beside a note instead of a broken picture, until the connection returns', async () => {
    page = mount(
      <AppTestProvider value={app}>
        <Thumb evidence={item.evidence[0]} filename="puente.png" />
      </AppTestProvider>,
    );
    await settle();
    await act(async () => {
      document.querySelector('.nt-tb img')?.dispatchEvent(new Event('error'));
    });
    expect(document.querySelector('.nt-tb img')).toBeNull();
    expect(document.querySelector('.nt-tb.file')).not.toBeNull();
    await act(async () => {
      window.dispatchEvent(new Event('online'));
    });
    expect(document.querySelector('.nt-tb img')).not.toBeNull();
  });
});
