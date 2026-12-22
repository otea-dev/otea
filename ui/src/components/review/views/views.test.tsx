// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { pageOfDiff, parsedDiff } from '../../../../../src/core/diff-index.ts';
import { type Mounted, mount, press, settle } from '../../../test-dom.tsx';
import type { Evidence } from '../../../types.ts';
import { type ReviewApi, ReviewContext } from '../context.tsx';
import type { ReviewItem } from '../model.ts';
import type { ReviewNote } from '../notes.ts';
import { CodeView } from './CodeView.tsx';
import { DataReview } from './DataView.tsx';
import { ProseView } from './ProseView.tsx';

let page: Mounted | undefined;
afterEach(() => {
  page?.unmount();
  page = undefined;
  vi.unstubAllGlobals();
});

const file = (id: number, filename: string, kind: Evidence['kind']) =>
  ({ id, filename, kind, contentType: 'text/plain', size: 1, sha256: `${id}` }) as Evidence;

// A file never changes under its address, so each test has files of its own: odd ids are of the
// round before, even ones of this round.
let ids = 0;
let last = { before: 0, after: 0 };

function itemOf(filename: string, kind: Evidence['kind'], change: ReviewItem['kind']) {
  ids += 2;
  last = { before: ids - 1, after: ids };
  return {
    key: 'k',
    kind: change,
    title: filename,
    after: file(last.after, filename, kind),
    before: file(last.before, filename, kind),
    change: 'changed',
    round: 2,
    priorRound: 1,
  } as ReviewItem;
}

// The two rounds of a file, answered as the server does.
function serve(before: string, after: string) {
  vi.stubGlobal('fetch', async (url: string) => {
    const text = Number(/evidence\/(\d+)/.exec(url)?.[1]) % 2 === 0 ? after : before;
    const q = new URLSearchParams(url.split('?')[1]);
    if (q.get('format') !== 'json') return new Response(text);
    return Response.json(
      pageOfDiff(parsedDiff(text), undefined, {
        from: Number(q.get('from')),
        limit: Number(q.get('limit')),
        hunks: q.get('hunks') !== '0',
      }),
    );
  });
}

const pinned: unknown[] = [];
function draw(node: React.ReactNode, notes: ReviewNote[] = []) {
  const api: ReviewApi = {
    phone: false,
    pin: (_, __, anchor) => pinned.push(anchor),
    notesOf: () => notes,
    draft: null,
    size: () => undefined,
    renderFile: () => null,
    focus: null,
  };
  page = mount(<ReviewContext.Provider value={api}>{node}</ReviewContext.Provider>);
  return page.root;
}

const until = async (ready: () => unknown) => {
  for (let i = 0; i < 50 && !ready(); i++) await settle();
};
const text = (root: HTMLElement) => root.textContent ?? '';
const button = (root: HTMLElement, label: string) =>
  [...root.querySelectorAll('button')].find((b) => b.textContent === label);

const diffFile = (path: string, line: string) =>
  `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -1 +1,2 @@\n keep\n+${line}\n`;

describe('the code view', () => {
  it('opens only what is new since the round before and says what it folded', async () => {
    serve(
      diffFile('a.js', 'const a = 1;') + diffFile('b.js', 'const b = 1;'),
      diffFile('a.js', 'const a = 1;') + diffFile('b.js', 'const b = 2;'),
    );
    const root = draw(<CodeView item={itemOf('c.diff', 'diff', 'code')} />);
    await until(() => text(root).includes('const b = 2;'));
    expect(text(root)).toContain('1 file same as in round 1');
    expect(text(root)).not.toContain('const a = 1;');
  });

  it('keeps a note of the round before and says its place changed', async () => {
    serve(diffFile('a.js', 'const a = 1;'), diffFile('a.js', 'const a = 2;'));
    const note: ReviewNote = {
      id: 1,
      item: 'k',
      evidence: 1,
      text: 'why one?',
      anchor: { t: 'lines', file: 'a.js', line: 2, side: 'new', quote: 'const a = 1;' },
    };
    const root = draw(<CodeView item={itemOf('c.diff', 'diff', 'code')} />, [note]);
    await until(() => text(root).includes('This place changed'));
    expect(text(root)).toContain('This place changed');
    expect(text(root)).toContain('why one?');
  });

  it('shows a note of the round before whose file is folded as unchanged', async () => {
    const same = diffFile('a.js', 'const a = 1;');
    serve(same + diffFile('b.js', 'const b = 1;'), same + diffFile('b.js', 'const b = 2;'));
    const note: ReviewNote = {
      id: 1,
      item: 'k',
      evidence: 1,
      text: 'rename it',
      anchor: { t: 'lines', file: 'a.js', line: 2, side: 'new', quote: 'const a = 1;' },
    };
    const root = draw(<CodeView item={itemOf('c.diff', 'diff', 'code')} />, [note]);
    await until(
      () => text(root).includes('same as in round 1') && text(root).includes('rename it'),
    );
    expect(text(root)).toContain('rename it');
    expect(text(root)).not.toContain('This place changed');
  });

  it('writes a note on the line that is pressed', async () => {
    serve(diffFile('a.js', 'const a = 1;'), diffFile('a.js', 'const a = 2;'));
    const root = draw(<CodeView item={itemOf('c.diff', 'diff', 'code')} />);
    await until(() => root.querySelector('[aria-label="Choose line 2"]'));
    await press(root.querySelector('[aria-label="Choose line 2"]'));
    await press(button(root, 'Note line 2'));
    expect(pinned.at(-1)).toEqual({
      t: 'lines',
      file: 'a.js',
      line: 2,
      side: 'new',
      quote: 'const a = 2;',
    });
  });
});

describe('the data view', () => {
  const csv = (value: string) =>
    `id,name,qty\n${Array.from({ length: 50_000 }, (_, i) => `${i},item ${i},${i === 7 ? value : 1}`).join('\n')}\n`;

  it('draws only the rows in sight of a table of 50 000', async () => {
    serve(csv('1'), csv('2'));
    const root = draw(<DataReview item={itemOf('t.csv', 'file', 'data')} />);
    await until(() => root.querySelector('table'));
    // Only what changed, at first; then every row, still a screenful.
    expect(root.querySelectorAll('tbody tr.rv-tr')).toHaveLength(1);
    await press(button(root, 'All rows'));
    const drawn = root.querySelectorAll('tbody tr.rv-tr').length;
    expect(drawn).toBeGreaterThan(10);
    expect(drawn).toBeLessThan(80);
    expect(root.querySelector('table')?.getAttribute('aria-rowcount')).toBe('50001');
  });

  it('keeps a note of the round before on a cell that changed', async () => {
    serve(csv('1'), csv('2'));
    const note: ReviewNote = {
      id: 1,
      item: 'k',
      evidence: 1,
      text: 'too few',
      anchor: { t: 'cell', row: '7', col: 'qty', value: '1' },
    };
    const root = draw(<DataReview item={itemOf('t.csv', 'file', 'data')} />, [note]);
    await until(() => text(root).includes('too few'));
    expect(text(root)).toContain('This place changed');
  });
});

describe('the prose view', () => {
  it('marks the change inside the list and hides it in the clean view', async () => {
    serve('- one apple\n- two pears\n', '- one apple\n- two plums\n');
    const root = draw(<ProseView item={itemOf('d.md', 'file', 'prose')} />);
    await until(() => root.querySelector('li ins'));
    expect(root.querySelector('li del')?.textContent).toBe('pears');
    await press(button(root, 'Clean'));
    expect(root.querySelector('li del')).toBeNull();
    expect(text(root)).toContain('two plums');
  });
});
