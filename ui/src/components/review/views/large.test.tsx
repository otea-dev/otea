// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { pageOfDiff, parsedDiff } from '../../../../../src/core/diff-index.ts';
import { type Mounted, mount, press, settle } from '../../../test-dom.tsx';
import type { Evidence } from '../../../types.ts';
import { type ReviewApi, ReviewContext } from '../context.tsx';
import type { ReviewItem } from '../model.ts';
import { CodeView } from './CodeView.tsx';
import { DataReview } from './DataView.tsx';
import { ProseView } from './ProseView.tsx';

// A text file too large to draw without stopping the page is not asked for: it is said, and the
// whole file is offered. What was not drawn is never seen.

let page: Mounted | undefined;
afterEach(() => {
  page?.unmount();
  page = undefined;
  vi.unstubAllGlobals();
});

const MB = 1024 * 1024;
const file = (id: number, filename: string, size: number, kind: Evidence['kind'] = 'log') =>
  ({ id, filename, kind, contentType: 'text/plain', size, sha256: `${id}` }) as Evidence;

const item = (after: Evidence, before: Evidence, kind: ReviewItem['kind']) =>
  ({
    key: 'k',
    kind,
    title: after.filename,
    after,
    before,
    change: 'changed',
    round: 2,
    priorRound: 1,
    files: [],
  }) as ReviewItem;

const onScreen: number[] = [];
const api: ReviewApi = {
  phone: false,
  pin: () => undefined,
  notesOf: () => [],
  draft: null,
  size: () => undefined,
  renderFile: () => null,
  focus: null,
  showing: (id) => {
    onScreen.push(id);
    return () => void onScreen.splice(onScreen.indexOf(id), 1);
  },
};

async function draw(node: React.ReactNode) {
  const asked = vi.fn(async () => new Response('a,b\n1,2\n'));
  vi.stubGlobal('fetch', asked);
  page = mount(<ReviewContext.Provider value={api}>{node}</ReviewContext.Provider>);
  await settle();
  return asked;
}

// A press on the box's download link, without the browser going there.
async function downloads(box: Element | null | undefined) {
  const link = box?.querySelector<HTMLAnchorElement>('a[download]');
  link?.addEventListener('click', (e) => e.preventDefault());
  await press(link);
}

const cases: [string, React.ReactNode][] = [
  [
    'prose',
    <ProseView
      key="p"
      item={item(file(12, 'guide.md', 20 * MB), file(11, 'guide.md', 100), 'prose')}
    />,
  ],
  [
    'data',
    <DataReview
      key="d"
      item={item(file(22, 'rows.json', 600 * 1024), file(21, 'rows.json', 100), 'data')}
    />,
  ],
  [
    'code, whose earlier version is the large one',
    <CodeView key="c" item={item(file(32, 'a.js', 100), file(31, 'a.js', 20 * MB), 'code')} />,
  ],
];

describe('a file too large to draw in the review', () => {
  for (const [name, view] of cases)
    it(`is said and offered whole, never read or counted as seen: ${name}`, async () => {
      const asked = await draw(view);

      const offer = page?.root.querySelector('.ev-offer');
      expect(offer?.textContent).toContain('too large');
      const link = offer?.querySelector('a[download]');
      expect(link?.getAttribute('href')).toMatch(/evidence\/\d2/);
      expect(page?.root.querySelector('[role="alert"]')).toBeNull();
      expect(asked).not.toHaveBeenCalled();
      expect(onScreen).toEqual([]);
    });

  // A `.diff` is read a file at a time, so its size alone holds nothing up: one file of it does.
  const diffOf = async (paths: string[], size: number) => {
    const files = paths.map((path) => ({
      path,
      status: 'modified',
      additions: 1,
      deletions: 1,
      hunks: 0,
      generated: false,
    }));
    const asked = vi.fn(async (url: string) =>
      Response.json({
        files: url.includes('hunks=0') ? files : files.map((f) => ({ ...f, patch: [] })),
        total: files.length,
      }),
    );
    vi.stubGlobal('fetch', asked);
    const after = file(52, 'big.diff', size, 'diff');
    const { before: _none, ...review } = item(after, after, 'code');
    page = mount(
      <ReviewContext.Provider value={api}>
        <CodeView item={review} />
      </ReviewContext.Provider>,
    );
    await settle();
    return asked;
  };

  it('offers whole a diff of one file past the limit, asking for none of its lines', async () => {
    const asked = await diffOf(['src/a.js'], 5 * MB);

    expect(page?.root.querySelector('.ev-offer')?.textContent).toContain('too large');
    expect(asked.mock.calls.filter(([url]) => !url.includes('hunks=0'))).toEqual([]);
    expect(onScreen).toEqual([]);
  });

  it('draws a diff of one file within the limit, and a large one of several files', async () => {
    await diffOf(['src/a.js'], MB);
    expect(page?.root.querySelector('.ev-offer')).toBeNull();
    expect(page?.root.querySelector('.rv-file')).not.toBeNull();
    page?.unmount();

    await diffOf(['src/a.js', 'src/b.js'], 5 * MB);
    expect(page?.root.querySelector('.ev-offer')).toBeNull();
    expect(page?.root.querySelector('.rv-file')).not.toBeNull();
  });

  it('draws a table of a couple of megabytes, which the page bears', async () => {
    await draw(<DataReview item={item(file(42, 'r.csv', MB), file(41, 'r.csv', MB), 'data')} />);
    await settle();
    expect(page?.root.querySelector('.ev-offer')).toBeNull();
  });

  // One huge file among others: each file's size is in the diff's index.
  it('offers whole the one file past the limit among several, and draws the others', async () => {
    const files = [
      ['src/a.js', 100],
      ['src/big.js', 5 * MB],
    ].map(([path, size]) => ({
      path,
      size,
      status: 'modified',
      additions: 1,
      deletions: 1,
      hunks: 0,
      generated: false,
    }));
    vi.stubGlobal('fetch', async (url: string) =>
      Response.json({
        files: url.includes('hunks=0') ? files : files.map((f) => ({ ...f, patch: [] })),
        total: files.length,
      }),
    );
    const cannot = vi.fn();
    const got = vi.fn();
    const after = file(52, 'big.diff', 5 * MB, 'diff');
    const { before: _none, ...alone } = item(after, after, 'code');
    page = mount(
      <ReviewContext.Provider value={{ ...api, cannot, got }}>
        <CodeView item={alone} />
      </ReviewContext.Provider>,
    );
    await settle();

    const section = (path: string) => page?.root.querySelector(`.rv-file[aria-label="${path}"]`);
    expect(section('src/a.js')?.querySelector('.rv-filebody')).not.toBeNull();
    expect(section('src/big.js')?.querySelector('.rv-filebody')).toBeNull();
    expect(section('src/big.js')?.textContent).toContain('too large to draw');
    expect(section('src/big.js')?.querySelector('a[download]')?.getAttribute('href')).toMatch(
      /evidence\/52/,
    );
    // What was not drawn is never seen: the diff is said apart, not counted.
    expect(cannot).toHaveBeenCalledWith(52);
    // Downloaded, the person has it.
    await downloads(section('src/big.js'));
    expect(got).toHaveBeenCalledWith(52);
    expect(onScreen).toEqual([]);
  });

  // With «only new» a huge file that did not change is folded away with the rest: nothing asks for
  // it, and the review says it was not shown.
  it('says that a huge file unchanged since the last round was not shown', async () => {
    const of = (path: string, line: string) =>
      `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -1 +1,2 @@\n keep\n+${line}\n`;
    const texts: Record<string, string> = {
      '51': of('src/a.js', 'one') + of('src/big.js', 'big'),
      '52': of('src/a.js', 'two') + of('src/big.js', 'big'),
    };
    vi.stubGlobal('fetch', async (url: string) => {
      const [path = '', query] = url.split('?');
      const q = new URLSearchParams(query);
      const read = pageOfDiff(
        parsedDiff(texts[/evidence\/(\d+)/.exec(path)?.[1] ?? ''] ?? ''),
        undefined,
        {
          from: Number(q.get('from') ?? 0),
          limit: Number(q.get('limit') ?? 20),
          hunks: q.get('hunks') !== '0',
        },
      );
      return Response.json({
        ...read,
        files: read.files.map((f) => (f.path === 'src/big.js' ? { ...f, size: 5 * MB } : f)),
      });
    });
    const cannot = vi.fn();
    const got = vi.fn();
    page = mount(
      <ReviewContext.Provider value={{ ...api, cannot, got }}>
        <CodeView
          item={item(
            file(52, 'now.diff', 6 * MB, 'diff'),
            file(51, 'was.diff', 6 * MB, 'diff'),
            'code',
          )}
        />
      </ReviewContext.Provider>,
    );
    await settle();
    await settle();

    expect(page.root.querySelector('.rv-file[aria-label="src/big.js"]')).toBeNull();
    expect(page.root.textContent).toContain('src/big.js');
    expect(page.root.textContent).toContain('not shown');
    await downloads(page.root.querySelector('.rv-foldedrow'));
    expect(got).toHaveBeenCalledWith(52);
    // What changed was on the screen: the diff counts, with no question asked about the rest.
    expect(cannot).not.toHaveBeenCalled();
    expect(onScreen).toEqual([52]);
  });
});
