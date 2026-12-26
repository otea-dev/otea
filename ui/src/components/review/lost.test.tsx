// @vitest-environment happy-dom
import { act, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ItemNote } from '../../../../src/core/board/notes.ts';
import { type HandInItem, NO_MARK, progressOf } from '../../../../src/core/hand-in.ts';
import { setLanguage } from '../../i18n/i18n.ts';
import { ItemTypeScope } from '../../preset-words.ts';
import { type Mounted, mount, settle, typeInto } from '../../test-dom.tsx';
import type { Evidence, TypeView } from '../../types.ts';
import { DeskReader } from '../evidence/DeskReader.tsx';
import type { ReaderNote } from '../evidence/EvidenceViewer.tsx';
import { ItemReview } from '../evidence/item-evidence.ts';
import { PhoneReview } from './phone/PhoneReview.tsx';
import { forgetDraftsForTests } from './unsent.ts';

// What the reader the review replaced did, and the review does too, on the desk and on the phone: the
// pick of a compare judged blind, a comment not yet sent changed, and the round an older file is from.

const file = (id: number, filename: string, extra: Partial<Evidence> = {}): Evidence => ({
  id,
  itemId: 'CAM-3',
  role: 'single',
  module: null,
  kind: 'log',
  filename,
  contentType: 'text/plain',
  size: 10,
  sha256: `sha-${id}`,
  caption: null,
  createdAt: '2026-12-01T00:00:00Z',
  actor: { kind: 'agent', name: 'kit' },
  channel: 'cli',
  ...extra,
});

// Round 1 had a build log; round 2 handed another with the same name, and a blind compare.
const old = file(1, 'build.log');
const build = file(2, 'build.log');
const a = file(3, 'opcion-una.png', { kind: 'image', role: 'before', module: 'ecmp' });
const b = file(4, 'opcion-otra.png', { kind: 'image', role: 'after', module: 'ecmp' });
const files = [build, a, b, old];
const rounds = new Map([
  [1, 1],
  [2, 2],
  [3, 2],
  [4, 2],
]);
const type = {
  layout: { body: [{ module: 'compare', id: 'ecmp', blind: true }] },
} as unknown as TypeView;

const hand = () => {
  const items = [build, a, b].map(
    (f): HandInItem => ({
      evidence: f.id,
      filename: f.filename,
      kind: f.kind,
      module: f.module,
      role: f.role,
      sha256: f.sha256,
      size: f.size,
      change: f.module ? 'blind' : 'new',
      changed: true,
      how: 'none',
      ...(f.module ? { blind: true as const } : {}),
      delta: { bytes: 0 },
      mark: NO_MARK,
      facts: {} as HandInItem['facts'],
    }),
  );
  return {
    item: 'CAM-3',
    round: 2,
    handoff: 'todo:2',
    earlier: 1,
    rounds: [1, 2],
    items,
    gone: [],
    progress: progressOf(items),
  };
};

let page: Mounted | undefined;
beforeEach(() => {
  setLanguage('es');
  forgetDraftsForTests();
  localStorage.clear();
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (init?.method === 'POST') return new Response('{}');
    return new Response(String(url).endsWith('/hand-in') ? JSON.stringify(hand()) : 'una línea');
  });
});
afterEach(() => {
  page?.unmount();
  page = undefined;
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
  setLanguage('en');
});

const sent: unknown[][] = [];
const edited: unknown[][] = [];
const pendingNote: ItemNote = {
  note: 7,
  text: 'Falta la cola',
  anchor: { evidence: 2, filename: 'build.log' },
  review: true,
} as unknown as ItemNote;
const note: ReaderNote = {
  left: [pendingNote],
  pending: () => true,
  onSend: async (...args) => {
    sent.push(args);
    return true;
  },
  onEdit: async (...args) => {
    edited.push(args);
    return true;
  },
  onWithdraw: async () => true,
};
beforeEach(() => {
  sent.length = 0;
  edited.length = 0;
});

function Desk({ at = 0, notes = note }: { at?: number; notes?: ReaderNote }) {
  const [shown, setAt] = useState(at);
  return (
    <DeskReader
      open
      onClose={() => {}}
      evidence={files}
      at={shown}
      onAt={setAt}
      note={notes}
      decide={{ approve: { label: 'Aprobar', confirm: () => {} } }}
    />
  );
}
// The phone calls `confirm` alone; kept apart so it fits the page's type with or without `onClick`.
const phoneApproval = { label: 'Aprobar', confirm: () => {}, onClick: () => {} };
const phone = (at = 0) => (
  <PhoneReview
    open
    onClose={() => {}}
    files={files}
    at={at}
    canNote
    note={note}
    decide={{ approve: phoneApproval }}
    renderFile={(f) => <p>{f.filename}</p>}
  />
);

const open = async (element: React.ReactElement) => {
  page?.unmount();
  document.body.innerHTML = '';
  page = mount(
    <ItemTypeScope type={type}>
      <ItemReview.Provider value={{ roundOf: rounds }}>{element}</ItemReview.Provider>
    </ItemTypeScope>,
  );
  for (let i = 0; i < 4; i++) await settle();
};
const review = () => document.querySelector('.rv') as HTMLElement;
const button = (name: string | RegExp) =>
  [...review().querySelectorAll<HTMLButtonElement>('button')].find((el) => {
    const said = el.getAttribute('aria-label') ?? el.textContent ?? '';
    return typeof name === 'string' ? said === name : name.test(said);
  });
const press = async (name: string | RegExp) => {
  await act(async () => button(name)?.click());
  await settle();
  await settle();
};

describe('a compare judged blind', () => {
  for (const [where, element] of [
    ['desk', <Desk key="d" at={1} />],
    ['phone', phone(1)],
  ] as const) {
    it(`takes the pick on the ${where}, the sides named A and B`, async () => {
      await open(element);
      expect(review().textContent).toContain('Lado A de una comparación a ciegas.');
      expect(button('Comparar A y B')).toBeDefined();
      await press('Me quedo con A');
      expect(sent).toEqual([['Me quedo con A.', { evidence: 3 }]]);
    });
  }
});

describe('a comment not sent yet', () => {
  it('is changed from the desk’s list of notes', async () => {
    await open(<Desk />);
    await press(/^Notas/);
    await press('Editar');
    const box = review().querySelector<HTMLTextAreaElement>('.rv-composer textarea');
    expect(box?.value).toBe('Falta la cola');
    await typeInto(box, 'Falta la cola de envío');
    await act(async () => {
      box?.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true }),
      );
    });
    await settle();
    expect(edited).toEqual([[7, 'Falta la cola de envío']]);
  });

  it('is changed from the phone’s list of notes', async () => {
    await open(phone());
    await press('1 nota');
    await press('Editar');
    const box = review().querySelector<HTMLTextAreaElement>('.rvp-note textarea');
    expect(box?.value).toBe('Falta la cola');
    await typeInto(box, 'Falta la cola de envío');
    await press('Guardar nota');
    expect(edited).toEqual([[7, 'Falta la cola de envío']]);
  });
});

describe('a file of an earlier round, with the same name as one of this round', () => {
  it('says its round in the desk’s list and above the file', async () => {
    await open(<Desk />);
    await press(/^Rondas anteriores/);
    const rows = [...review().querySelectorAll('.rv-row')].map((r) => r.textContent);
    const same = rows.filter((r) => r?.startsWith('build.log'));
    expect(same).toHaveLength(2);
    expect(same.filter((r) => r?.includes('ronda 1'))).toHaveLength(1);
    page?.unmount();
    await open(<Desk at={3} />);
    expect(review().querySelector('.rv-itemhead')?.textContent).toContain('ronda 1');
  });

  it('says its round in the phone’s list and above the file', async () => {
    await open(phone(3));
    expect(review().querySelector('.rvp-card[data-current] > header')?.textContent).toContain(
      'ronda 1',
    );
    await press(/quedan|queda|visto|Leyendo/);
    const sheet = review().querySelector('.rvp-sheet');
    expect(sheet?.textContent).toContain('ronda 1');
  });
});

describe('words typed and not saved', () => {
  it('are there when the desk’s review is opened again', async () => {
    const none = { ...note, left: [] };
    await open(<Desk notes={none} />);
    await press(/Hay que cambiarlo/);
    const box = review().querySelector<HTMLTextAreaElement>('.rv-composer textarea');
    await typeInto(box, 'A medio escribir');
    await open(<Desk notes={none} />);
    await press(/Hay que cambiarlo/);
    expect(review().querySelector<HTMLTextAreaElement>('.rv-composer textarea')?.value).toBe(
      'A medio escribir',
    );
  });

  it('are there when the phone’s review is opened again', async () => {
    await open(phone());
    await press('1 nota');
    await press('Anotar el archivo');
    await typeInto(review().querySelector('.rvp-note textarea'), 'A medio escribir');
    await open(phone());
    await press(/nota/);
    expect(review().querySelector('.rvp-sheet')?.textContent).toContain('A medio escribir');
  });
});
