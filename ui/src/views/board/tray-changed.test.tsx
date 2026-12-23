// @vitest-environment happy-dom
import { act, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { moveItem } from '../../api.ts';
import { AppTestProvider } from '../../app/context.tsx';
import { ago, officialType } from '../../derive/fixtures.ts';
import { setLanguage } from '../../i18n/i18n.ts';
import { testApp } from '../../shell/test-app.ts';
import {
  buttonNamed,
  type Mounted,
  mount,
  press,
  type Sent,
  settle,
  stubServer,
} from '../../test-dom.tsx';
import type { CollectionView, Item, ItemView } from '../../types.ts';
import { Tray } from './Tray.tsx';

// A bulk approval leaves out an item with a changed file, and says why: only its own page names the
// file, so only there is it approved with the person told.

const bug = officialType('bug-triage');
const errores = {
  name: 'Errores',
  prefix: 'ERR',
  preset: 'bug-triage',
  types: [bug],
} as unknown as CollectionView;

const row = (id: string): Item => ({
  id,
  collection: 'Errores',
  type: bug.name,
  title: `Error ${id}`,
  fields: {},
  presetVersion: 3,
  state: 'verify',
  turn: 'human',
  createdAt: ago(90),
  updatedAt: ago(10),
  createdBy: { kind: 'agent', name: 'Scout' },
  lease: null,
});

const view = (id: string): ItemView => ({
  ...row(id),
  events: [],
  transitions: [
    { to: 'fixed', by: 'human-ui', reasonRequired: false, turn: 'none', closes: 'done' },
    { to: 'fixing', by: 'human', reasonRequired: true, turn: 'agent' },
  ],
  relayable: [],
  missing: [],
  evidence: [],
  relations: [],
  ...(changed && id === 'ERR-1' ? { altered: [{ id: 3, filename: 'run.log' }] } : {}),
});

let page: Mounted | undefined;
let sent: Sent[];
let changed = true;

beforeEach(() => {
  changed = true;
  setLanguage('en');
  vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame', 'performance'] });
  sent = stubServer((path) => {
    const id = /\/api\/items\/([^/]+)$/.exec(path)?.[1];
    return id
      ? view(decodeURIComponent(id))
      : path.endsWith('/api/boards')
        ? { boards: [] }
        : undefined;
  });
});
afterEach(() => {
  page?.unmount();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const app = testApp({
  collections: [errores],
  move: (id, to, reason = '', _toast, choice) => moveItem(id, to, reason, choice),
});

let handInAnew = () => undefined as unknown;

// The tray over one ticked item that its agent can hand in again.
function Board() {
  const [handIn, setHandIn] = useState('a');
  handInAnew = () => setHandIn('b');
  return (
    <Tray
      items={[{ ...row('ERR-1'), handIn }]}
      collection={errores}
      onUntick={() => undefined}
      onKeep={() => undefined}
      onClear={() => undefined}
    />
  );
}

describe('a bulk approval over an item with a changed file', () => {
  it('leaves it out, says why, and approves the rest', async () => {
    page = mount(
      <AppTestProvider value={app}>
        <Tray
          items={['ERR-1', 'ERR-2'].map(row)}
          collection={errores}
          onUntick={() => undefined}
          onKeep={() => undefined}
          onClear={() => undefined}
        />
      </AppTestProvider>,
    );
    await settle();
    expect(page.root.textContent).toContain('ERR-1 is not approved from here');

    await press(buttonNamed(page.root, 'Approve'));
    for (let i = 0; i < 2; i++) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2000);
      });
      await settle();
    }
    expect(sent).toEqual([{ method: 'POST', url: '/api/items/ERR-2/move', body: { to: 'fixed' } }]);
  });

  it('asks again about an item that was handed in anew', async () => {
    page = mount(
      <AppTestProvider value={app}>
        <Board />
      </AppTestProvider>,
    );
    await settle();
    expect(page.root.textContent).toContain('ERR-1 is not approved from here');

    changed = false;
    await act(async () => {
      handInAnew();
    });
    await settle();
    expect(page.root.textContent).not.toContain('ERR-1 is not approved from here');
  });
});
