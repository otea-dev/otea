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
  type Sent,
  settle,
  stubServer,
  typeInto,
} from '../../test-dom.tsx';
import type { Evidence } from '../../types.ts';
import { EvidenceViewer } from '../evidence/EvidenceViewer.tsx';
import { type ReviewApi, ReviewContext } from './context.tsx';
import { ItemBody } from './ItemBody.tsx';
import type { ReviewItem } from './model.ts';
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

// The picture view, broken: a picture of several sizes is one view of several files.
vi.mock('./views/PictureView.tsx', async (original) => ({
  ...(await original<typeof import('./views/PictureView.tsx')>()),
  PictureView: () => {
    throw new Error('the view broke');
  },
}));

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

// A review that only says what a view drawn by itself asks of it.
const api = (renderFile: ReviewApi['renderFile'], cannot?: (id: number) => void): ReviewApi =>
  ({
    renderFile,
    cannot,
    showing: () => () => undefined,
    notesOf: () => [],
    focus: null,
  }) as unknown as ReviewApi;

// One place in a review, drawn for the first file and then, at a press, for the second.
function Place() {
  const [after, setAfter] = useState(files[0] as Evidence);
  const item = { key: 'k', kind: 'other', title: 'k', after, files: [] };
  return (
    <ReviewContext.Provider value={api(() => <View file={after} />)}>
      <button type="button" onClick={() => setAfter(files[1] as Evidence)}>
        next
      </button>
      <ItemBody item={item as unknown as ReviewItem} compact={false} />
    </ReviewContext.Provider>
  );
}

let page: Mounted | undefined;
let sent: Sent[] = [];
beforeEach(() => {
  setLanguage('es');
  broken = false;
  sent = stubServer((path) => (path.endsWith('/hand-in') ? hand() : undefined));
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

  // Longer than a drawn file takes to count: 500 ms on the desk, two looks 300 ms apart on the phone.
  const counted = () => act(() => new Promise<void>((done) => setTimeout(done, 1500)));
  const seen = () =>
    sent.flatMap(({ url, body }) => {
      const mark = body as { evidence?: number; seen?: boolean };
      return url.includes('review-marks') && mark.seen ? [mark.evidence] : [];
    });

  // Asking for a change of a file that was not drawn: said of it, and it stays not seen.
  const askChange = async (within: ParentNode | null | undefined) => {
    await press(
      [...(within?.querySelectorAll('button') ?? [])].find((button) =>
        button.textContent?.trim().startsWith(rv('fix')),
      ),
    );
    await counted();
  };
  const flagged = () =>
    sent.flatMap(({ url, body }) => {
      const mark = body as { evidence?: number; verdict?: string };
      return url.includes('review-marks') && mark.verdict === 'fix' ? [mark.evidence] : [];
    });

  // A review that is judging: only then can a change be asked of a file.
  const decide = {
    approve: { label: 'Aprobar', confirm: () => {} },
    back: { label: 'Devolver', direct: true as const, onClick: () => {} },
  };

  it('on the desk, never counts as seen a file whose view threw before it was looked at', async () => {
    broken = true;
    await open(
      <Review
        open
        onClose={() => {}}
        evidence={files}
        at={0}
        onAt={() => {}}
        decide={decide}
        renderFile={(f) => <View file={f} />}
      />,
    );
    await counted();
    expect(said()).toContain(rv('cant.unseen'));
    expect(review().textContent).toContain(rv('cant.count', { count: 1 }));
    expect(seen()).toEqual([]);
    await askChange(review());
    expect(flagged()).toEqual([901]);
    expect(seen()).toEqual([]);
    // The sound one, looked at as long, is counted.
    page?.unmount();
    await open(
      <Review
        open
        onClose={() => {}}
        evidence={files}
        at={1}
        onAt={() => {}}
        renderFile={(f) => <View file={f} />}
      />,
    );
    await counted();
    expect(seen()).toContain(902);
    expect(seen()).not.toContain(901);
    // Three waits for a file to count: longer than a test is given by default.
  }, 20_000);

  it('on the phone, never counts as seen a file whose view threw before it was looked at', async () => {
    broken = true;
    await open(
      <PhoneReview
        open
        onClose={() => {}}
        files={files}
        at={0}
        canNote={false}
        judges
        renderFile={(f) => <View file={f} />}
      />,
    );
    await counted();
    expect(seen()).toContain(902);
    expect(seen()).not.toContain(901);
    await askChange(document.querySelector('.rvp-card'));
    expect(flagged()).toEqual([901]);
    expect(seen()).not.toContain(901);
  }, 20_000);

  // The key: what failed for one file is not carried to the next one drawn in its place.
  it('draws the next file in the place of one that failed', async () => {
    broken = true;
    await open(<Place />);
    expect(document.body.textContent).toContain('Otea no pudo mostrar broken.log.');
    await press(buttonNamed(document.body, 'next'));
    expect(document.querySelector('.drawn')?.textContent).toBe('sound.log drawn');
  });

  it('says as not shown every file the view was drawing: each size and the earlier one', async () => {
    const shot = (id: number, filename: string): Evidence => ({
      ...file(id, filename),
      kind: 'image',
    });
    const [wide, narrow, was] = [
      shot(910, 'a-1366.png'),
      shot(911, 'a-390.png'),
      shot(912, 'b.png'),
    ];
    const cannot = new Set<number>();
    const item = {
      key: 'p',
      kind: 'picture',
      title: 'p',
      after: wide,
      before: was,
      pairs: [{ before: was, after: wide }, { after: narrow }],
      files: [],
    } as unknown as ReviewItem;
    await open(
      <ReviewContext.Provider
        value={api(
          () => null,
          (id) => void cannot.add(id),
        )}
      >
        <ItemBody item={item} compact={false} />
      </ReviewContext.Provider>,
    );
    expect(cannot).toEqual(new Set([910, 911, 912]));
  });
});
