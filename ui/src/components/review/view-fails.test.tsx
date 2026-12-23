// @vitest-environment happy-dom
import { act, useEffect, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type HandInItem, NO_MARK, progressOf } from '../../../../src/core/hand-in.ts';
import { setLanguage } from '../../i18n/i18n.ts';
import {
  buttonNamed,
  type Mounted,
  mount,
  press,
  settle,
  stubServer,
  typeInto,
} from '../../test-dom.tsx';
import type { Evidence } from '../../types.ts';
import { EvidenceViewer } from '../evidence/EvidenceViewer.tsx';
import { PhoneReview } from './phone/PhoneReview.tsx';
import { Review } from './Review.tsx';
import { rv } from './words.ts';
import { mv } from './words-media.ts';

// The reader's own diff view, broken: what the item page draws with no review around it.
vi.mock('../evidence/TextViews.tsx', async (original) => ({
  ...(await original<typeof import('../evidence/TextViews.tsx')>()),
  DiffView: () => {
    throw new Error('the view broke');
  },
}));

const file = (id: number, filename: string): Evidence => ({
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
});
const files = [file(901, 'broken.log'), file(902, 'sound.log')];

const hand = () => {
  const items = files.map(
    (f): HandInItem => ({
      evidence: f.id,
      filename: f.filename,
      kind: f.kind,
      module: null,
      role: 'single',
      sha256: f.sha256,
      size: f.size,
      change: 'new',
      changed: true,
      how: 'none',
      delta: { bytes: 0 },
      mark: NO_MARK,
      facts: {} as HandInItem['facts'],
    }),
  );
  return {
    item: 'CAM-3',
    round: 1,
    handoff: 'todo:1',
    rounds: [1],
    items,
    gone: [],
    progress: progressOf(items),
  };
};

// The view of the first file draws, then throws in an effect once it is told to; the other is sound.
let broken = false;
function View({ file: f }: { file: Evidence }) {
  const [, redraw] = useState(0);
  useEffect(() => {
    const again = () => redraw((n) => n + 1);
    window.addEventListener('break-view', again);
    return () => window.removeEventListener('break-view', again);
  }, []);
  useEffect(() => {
    if (broken && f.id === 901) throw new Error('the view broke');
  });
  return <p className="drawn">{f.filename} drawn</p>;
}
const breakView = async () => {
  broken = true;
  await act(async () => void window.dispatchEvent(new Event('break-view')));
  await settle();
};

let page: Mounted | undefined;
beforeEach(() => {
  setLanguage('es');
  broken = false;
  stubServer((path) => (path.endsWith('/hand-in') ? hand() : undefined));
  // React says what a boundary caught: expected here.
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  page?.unmount();
  page = undefined;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
  setLanguage('en');
});

const review = () => document.querySelector('.rv') as HTMLElement;
const open = async (element: React.ReactElement) => {
  page = mount(element);
  for (let i = 0; i < 6; i++) await settle();
};
const words = () => document.querySelector('textarea') as HTMLTextAreaElement;
const note = async (text: string) => {
  await press(buttonNamed(review(), rv('other.whole')));
  await typeInto(words(), text);
};
const link = () => review().querySelector('a[download="broken.log"]');

describe('a view of a file that throws', () => {
  it('on the phone, takes down only its own card: the words and the other card stay', async () => {
    await open(
      <PhoneReview
        open
        onClose={() => {}}
        files={files}
        at={0}
        canNote
        note={{ onSend: async () => true }}
        renderFile={(f) => <View file={f} />}
      />,
    );
    await note('el borde se corta');
    const dock = () => document.querySelector('.rvp-dock')?.textContent;
    expect(dock()).toBeTruthy();
    await breakView();

    const [first, second] = [...document.querySelectorAll<HTMLElement>('.rvp-card')];
    expect(first?.querySelector('.rvp-unshown[data-why="failed"]')).not.toBeNull();
    expect(first?.querySelector('.rvp-unshown a[download]')?.getAttribute('href')).toBe(
      '/api/evidence/901/file',
    );
    expect(second?.querySelector('.drawn')?.textContent).toBe('sound.log drawn');
    expect(words().value).toBe('el borde se corta');
    expect(dock()).toBeTruthy();
    // It is said apart, as a file that was not seen.
    const apart = document.querySelector('.rvp-cant')?.getAttribute('aria-label');
    expect(apart).toBe(mv('phone.cannotShow', { count: 1 }));
  });

  const desk = (
    <Review
      open
      onClose={() => {}}
      evidence={files}
      at={0}
      onAt={() => {}}
      note={{ onSend: async () => true }}
      renderFile={(f) => <View file={f} />}
    />
  );
  const said = () => review().querySelector('.rv-cant[data-kind="failed"]')?.textContent;

  it('on the desk, says so in the file’s own place, with the words kept', async () => {
    await open(desk);
    await note('falta el total');
    await breakView();
    expect(said()).toContain('Otea no pudo mostrar broken.log.');
    expect(link()).not.toBeNull();
    expect(words().value).toBe('falta el total');
    // Asked again, it is drawn again.
    broken = false;
    await press(buttonNamed(review(), rv('retry')));
    expect(review().querySelector('.drawn')?.textContent).toBe('broken.log drawn');
  });

  it('outside a review, takes down only that file’s reader, which offers the file', async () => {
    const diff: Evidence = { ...file(903, 'change.diff'), kind: 'diff' };
    await open(
      <>
        <EvidenceViewer evidence={diff} />
        <p className="rest">the rest of the page</p>
      </>,
    );
    expect(document.body.textContent).toContain('Otea no pudo mostrar change.diff.');
    expect(document.querySelector('a[download="change.diff"]')).not.toBeNull();
    expect(document.querySelector('.rest')).not.toBeNull();
  });

  it('never counts as seen a file whose view threw before it was looked at', async () => {
    broken = true;
    await open(desk);
    expect(said()).toContain(rv('cant.unseen'));
    expect(review().textContent).toContain(rv('cant.count', { count: 1 }));
  });
});
