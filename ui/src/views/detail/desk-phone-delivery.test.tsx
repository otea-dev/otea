// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { creatures } from '../../../../src/core/board/testing.ts';
import { AppTestProvider } from '../../app/context.tsx';
import { setLanguage } from '../../i18n/i18n.ts';
import { testApp } from '../../shell/test-app.ts';
import { type Mounted, mount, settle, stubServer } from '../../test-dom.tsx';
import type { CollectionView, Evidence, ItemEvent, ItemView } from '../../types.ts';
import type { StudioBoard } from '../board/studio-board.tsx';
import { ItemSheet } from './ItemSheet.tsx';

// What was delivered is one reading: the desk and the phone show the same files, the same count and
// the parts in the same order, also on an item that does not wait for the person (the holder left),
// and the checklist of the step says of each part what its card says.

const seen = vi.hoisted(() => ({ board: null as StudioBoard | null }));
vi.mock('../board/studio-board.tsx', async (actual) => ({
  ...(await actual<typeof import('../board/studio-board.tsx')>()),
  useStudioBoard: () => seen.board,
}));

const def = creatures();
const concept = def.steps[0];
if (!concept) throw new Error('no step');
concept.hand = [
  { ref: 'eart', req: 'no', fresh: false },
  { ref: 'eswamp', req: 'always', fresh: true },
];
concept.groups = [];

const criaturas = {
  name: 'Criaturas',
  prefix: 'CRI',
  types: [
    {
      name: 'item',
      label: 'Criatura',
      initial: 'sconcept',
      states: [
        { name: 'sconcept', turn: 'agent' },
        { name: 'sconcept__review', turn: 'human' },
      ],
      fields: [{ name: 'title', module: 'text', required: 'create' }],
      layout: {
        header: [],
        evidence: [],
        body: [
          { module: 'images', id: 'eart', label: 'Arte conceptual' },
          { module: 'log', id: 'eswamp', label: 'Barro' },
          { module: 'files', id: 'etext', label: 'Texto' },
          { module: 'diff', id: 'ecode', label: 'Código' },
        ],
        side: [],
        row: [],
        phone: [],
        intake: [],
      },
    },
  ],
} as unknown as CollectionView;

const you = { kind: 'human', name: 'fede' } as const;
const quill = { kind: 'agent', name: 'quill' } as const;
const at = (minutes: number) => new Date(Date.UTC(2026, 10, 17, 9, minutes)).toISOString();
const ev = (id: number, type: string, actor: ItemEvent['actor'], data: object, m: number) =>
  ({ id, type, actor, at: at(m), data }) as ItemEvent;
const file = (id: number, module: string, filename: string, m: number): Evidence => ({
  id,
  itemId: 'CRI-1',
  role: 'single',
  module,
  kind: filename.endsWith('.log') ? 'log' : 'image',
  filename,
  contentType: filename.endsWith('.log') ? 'text/plain' : 'image/png',
  size: 12,
  sha256: `sha-${id}`,
  caption: null,
  createdAt: at(m),
  actor: quill,
  channel: 'cli',
});

const handed = (id: number, m: number) =>
  ev(id, 'transitioned', quill, { from: 'sconcept', to: 'sconcept__review', note: 'Listo' }, m);
const back = (id: number, m: number) =>
  ev(id, 'transitioned', you, { from: 'sconcept__review', to: 'sconcept', reason: 'Otra vez' }, m);

// The holder left while doing the step again.
const stuck = (events: ItemEvent[], evidence: Evidence[]): ItemView =>
  ({
    id: 'CRI-1',
    collection: 'Criaturas',
    type: 'item',
    title: 'Tortuga',
    fields: { title: 'Tortuga' },
    presetVersion: 1,
    state: 'sconcept',
    turn: 'agent',
    createdAt: at(0),
    updatedAt: at(50),
    createdBy: you,
    lease: null,
    expiredLease: { holder: 'quill', expiresAt: at(50), gone: true },
    events: [
      ev(1, 'created', you, { state: 'sconcept' }, 0),
      ev(2, 'claimed', quill, { holder: 'quill' }, 5),
      ...events,
    ],
    transitions: [],
    relayable: [],
    missing: [],
    evidence,
    relations: [],
  }) as unknown as ItemView;

// Sent back twice: two rounds handed in, the third not started.
const twice = stuck(
  [handed(3, 12), back(4, 15), handed(5, 30), back(6, 35)],
  [
    file(1, 'eart', 'uno.png', 10),
    file(2, 'eswamp', 'uno.log', 10),
    file(3, 'eart', 'dos.png', 28),
  ],
);
// Sent back once: the agent attached new files and left before handing them in.
const midway = stuck(
  [handed(3, 12), back(4, 15), handed(5, 30), back(6, 35)],
  [
    file(1, 'eart', 'uno.png', 10),
    file(2, 'eswamp', 'uno.log', 10),
    file(3, 'eart', 'dos.png', 28),
    file(4, 'eart', 'tres.png', 45),
  ],
);

let page: Mounted | undefined;
beforeEach(() => {
  setLanguage('es');
  stubServer();
  seen.board = { id: 'b-cri', version: 1, changed: false, live: def };
});
afterEach(() => {
  page?.unmount();
  page = undefined;
  vi.unstubAllGlobals();
  setLanguage('en');
});

async function open(item: ItemView, phone: boolean) {
  page?.unmount();
  page = mount(
    <AppTestProvider
      value={testApp({ collections: [criaturas], phone, route: { view: 'toca', item: item.id } })}
    >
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
  return page.root;
}

const text = (el: Element | null | undefined) => el?.textContent ?? '';
// What the delivery shows: its count, and each part with its files.
async function delivery(item: ItemView, phone: boolean) {
  const root = await open(item, phone);
  const cards = [...root.querySelectorAll('.iv2-part:not(.empty)')].filter(
    (card) => !card.closest('.ev-earlier'),
  );
  const count = phone
    ? text(root.querySelector('.p-card')?.closest('section.p-part')?.querySelector('.p-lab .x'))
    : text(root.querySelector('.iv2-delivery .iv2-summary'));
  return {
    count,
    parts: cards.map((card) => ({
      title: text(card.querySelector('h3')),
      files: (phone
        ? [...card.querySelectorAll('[data-ev-ids]')].map(
            (el) =>
              item.evidence.find((e) => String(e.id) === el.getAttribute('data-ev-ids'))?.filename,
          )
        : [...card.querySelectorAll('.iv2-fn')].map(text)
      ).sort(),
    })),
  };
}

describe('what was delivered, on the desk and on the phone', () => {
  it('shows the last round handed in apart from the earlier ones, the same on both', async () => {
    const desk = await delivery(twice, false);
    const phone = await delivery(twice, true);
    expect(desk.parts).toEqual([{ title: 'Arte conceptual', files: ['dos.png'] }]);
    expect(phone.parts).toEqual(desk.parts);
    // The item does not wait for the person: the round is named, never «this» one.
    expect(desk.count).toBe('1 archivo en la ronda 2 · 3 en total');
    expect(phone.count).toContain(desk.count);
  });

  it('keeps every file that is not the newest round’s one tap away, and the counts add up', async () => {
    const ref: Evidence = { ...file(7, 'eart', 'ref.png', 20), actor: you };
    const item = { ...twice, evidence: [...twice.evidence, ref] };
    const folds: string[] = [];
    for (const phone of [false, true]) {
      const shown = await delivery(item, phone);
      // 1 in the round and 3 in the fold: the 4 the line says.
      expect(shown.count).toContain('1 archivo en la ronda 2 · 4 en total');
      const root = await open(item, phone);
      const fold = root.querySelector('details.ev-earlier');
      const ids = [...(fold?.querySelectorAll('[data-ev-ids]') ?? [])].flatMap(
        (el) => el.getAttribute('data-ev-ids')?.split(' ') ?? [],
      );
      expect([...new Set(ids)].sort()).toEqual(['1', '2', '7']);
      folds.push(text(fold?.querySelector('summary')));
    }
    expect(folds[1]).toBe(folds[0]);
    expect(folds[0]).toContain('3 que no están en la ronda 2');
  });

  it('reads a closed item by the last step handed in, the same on both', async () => {
    // Two rounds of the concept, approved, and closed from the next step with nothing handed in there.
    const done = {
      ...twice,
      state: 'done',
      turn: 'none',
      expiredLease: undefined,
      events: [
        ...twice.events.filter(({ id }) => id < 6),
        ev(6, 'transitioned', you, { from: 'sconcept__review', to: 'sanimate' }, 35),
        ev(7, 'claimed', quill, { holder: 'quill' }, 36),
        ev(8, 'transitioned', quill, { from: 'sanimate', to: 'done', note: 'Integrado' }, 40),
      ],
    } as unknown as ItemView;
    const desk = await delivery(done, false);
    const phone = await delivery(done, true);
    expect(desk.parts).toEqual([{ title: 'Arte conceptual', files: ['dos.png'] }]);
    expect(phone.parts).toEqual(desk.parts);
    expect(phone.count).toContain(desk.count);
  });

  it('shows every file on a question where the agent attached more since the last round', async () => {
    const asking = {
      ...midway,
      turn: 'human',
      expiredLease: undefined,
      asks: { question: 1, by: 'quill', text: '¿Cuál?', at: at(46), options: [] },
    } as unknown as ItemView;
    const desk = await delivery(asking, false);
    const phone = await delivery(asking, true);
    expect(desk.count).toBe('4 archivos');
    expect(phone.count).toContain(desk.count);
    expect(phone.parts).toEqual(desk.parts);
  });

  it('marks what is new only on a round that waits for the person', async () => {
    for (const phone of [false, true]) {
      const root = await open(twice, phone);
      expect(root.querySelector('.ev-mk, .iv2-mark, .mk.new, .mk.changed')).toBeNull();
    }
  });

  it('puts the guide’s light for a second round on the line of the rounds, before the closed fold', async () => {
    const root = await open(twice, false);
    // The first one is what the guide lights: the line on the page, never the fold’s summary.
    expect(root.querySelector('[data-guide="compare"]')?.className).toBe('iv2-rounds');
    const fold = root.querySelector('details[data-key="rounds"] > summary');
    expect(fold?.hasAttribute('data-guide')).toBe(false);
  });

  it('shows every file where the agent attached more since the last round, the same on both', async () => {
    const desk = await delivery(midway, false);
    const phone = await delivery(midway, true);
    expect(desk.parts).toEqual([
      { title: 'Arte conceptual', files: ['dos.png', 'tres.png', 'uno.png'] },
      { title: 'Barro', files: ['uno.log'] },
    ]);
    expect(phone.parts).toEqual(desk.parts);
    expect(desk.count).toBe('4 archivos');
    expect(phone.count).toContain(desk.count);
    // Nothing was handed in in the round under way, so no round is named over what was delivered.
    const root = await open(midway, false);
    expect(root.querySelector('.iv2-delivery .iv2-sub')).toBeNull();
  });

  it('says nothing twice on the phone’s cards, and keeps the mark off the picture', async () => {
    // A round that waits for the person: its files are marked.
    const item = {
      ...stuck(
        [handed(3, 12), back(4, 15), handed(5, 30)],
        [
          file(1, 'eart', 'antes.png', 10),
          { ...file(3, 'eart', 'antes.png', 28), role: 'before' },
          { ...file(4, 'eart', 'portada.png', 28), role: 'after' },
          file(5, 'eswamp', 'build.log', 28),
        ],
      ),
      state: 'sconcept__review',
      turn: 'human',
      expiredLease: undefined,
    } as unknown as ItemView;
    const root = await open(item, true);
    const captions = [...root.querySelectorAll('.p-shot .cap .nm')]
      .filter((el) => !el.closest('.ev-earlier'))
      .map(text);
    // The file's name says «antes» already, so only its round is added (an earlier round holds a
    // file of the same name); the other one needs its side said.
    expect(captions.sort()).toEqual(['antes.png · ronda 2 (ahora)', 'portada.png · después']);
    expect(root.querySelector('.p-shot > .mk')).toBeNull();
    expect(root.querySelector('.p-shot .cap .mk')).not.toBeNull();
    // A file's row does not repeat the title of the card it stands in.
    const row = root.querySelector('.p-card .p-file');
    expect(text(row?.querySelector('.fn'))).toBe('build.log');
    expect(text(row)).not.toContain('Barro');
  });

  it('says a freed file was freed, in every part’s card, on both, and reads none of it', async () => {
    const read = vi.fn(async () => new Response('left over'));
    vi.stubGlobal('fetch', read);
    const gone = (e: Evidence, kind: Evidence['kind']): Evidence => ({
      ...e,
      kind,
      freedAt: '2026-05-03T12:00:00Z',
    });
    const done = {
      ...stuck(
        [handed(3, 12)],
        [
          gone(file(31, 'eart', 'shot.png', 10), 'image'),
          gone(file(32, 'eswamp', 'run.log', 10), 'log'),
          gone(file(33, 'etext', 'notas.md', 10), 'file'),
          gone(file(34, 'ecode', 'cambio.diff', 10), 'diff'),
        ],
      ),
      state: 'done',
      turn: 'none',
      expiredLease: undefined,
    } as unknown as ItemView;
    const counts: string[] = [];
    for (const phone of [false, true]) {
      const shown = await delivery(done, phone);
      counts.push(shown.count);
      expect(shown.parts.map((p) => p.title)).toEqual([
        'Arte conceptual',
        'Texto',
        'Barro',
        'Código',
      ]);
      const root = page?.root as HTMLElement;
      for (const card of root.querySelectorAll('.iv2-part')) {
        expect(text(card)).toContain('Archivo liberado el 3 may 2026');
        expect(card.querySelector('img')).toBeNull();
      }
    }
    expect(counts[0]).toBe('4 archivos');
    expect(counts[1]).toContain(counts[0]);
    const asked = read.mock.calls.map((call) => String((call as unknown[])[0]));
    expect(asked.filter((url) => url.includes('/evidence/'))).toEqual([]);
  });

  it('keeps a text preview’s heading apart from its paragraph', async () => {
    const md = '# Capítulo 01\n\nCada sesión empieza\ndespacio.\n\n## Palabras\n\n- Arcano';
    vi.stubGlobal('fetch', async () => new Response(md));
    const item = stuck(
      [handed(3, 12)],
      [
        {
          ...file(9, 'etext', 'despues.md', 10),
          kind: 'file',
          contentType: 'text/markdown',
        },
      ],
    );
    const root = await open(item, false);
    await settle();
    const preview = root.querySelector('.iv2-snip.prose');
    expect(text(preview?.querySelector('.iv2-snip-h'))).toBe('Capítulo 01');
    expect(text(preview?.querySelector('.iv2-snip-t'))).toBe('Cada sesión empieza despacio.');
  });

  it('says of each part in the step’s checklist what its card says, under a heading', async () => {
    // Round 3 asks for a fresh log; the earlier one does not count.
    const root = await open(twice, false);
    const list = root.querySelector('.bi-hand');
    expect(text(list?.querySelector('h3'))).toBe('Lo que el agente tiene que entregar');
    const row = (name: string) =>
      [...(list?.querySelectorAll('.hc') ?? [])].find((r) =>
        text(r.querySelector('.hn')).startsWith(name),
      );
    expect(row('Barro')?.classList.contains('ok')).toBe(false);
    // Optional, with a file: done, as its card shows.
    expect(row('Arte conceptual')?.classList.contains('ok')).toBe(true);
  });
});
