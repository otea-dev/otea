// @vitest-environment happy-dom
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseDiff } from '../../../../src/core/diff.ts';
import { entryOf } from '../../../../src/core/diff-index.ts';
import { type HandInItem, NO_MARK, progressOf } from '../../../../src/core/hand-in.ts';
import { setLanguage } from '../../i18n/i18n.ts';
import { type Mounted, mount, settle, stubServer } from '../../test-dom.tsx';
import type { Evidence } from '../../types.ts';
import { DeskReader } from '../evidence/DeskReader.tsx';
import type { ReaderPick } from '../evidence/reader-pick.ts';
import { PhoneReview } from './phone/PhoneReview.tsx';

// A note's cite or a proof chip on the item's page opens the review at the place it names, on the desk
// and on the phone: the line of a log, the line of a diff, the cell of a table.

const file = (id: number, kind: Evidence['kind'], filename: string, type: string): Evidence => ({
  id,
  itemId: 'CAM-3',
  role: 'single',
  module: null,
  kind,
  filename,
  contentType: type,
  size: 100,
  sha256: `sha-${id}`,
  caption: null,
  createdAt: '2026-12-01T00:00:00Z',
  actor: { kind: 'agent', name: 'kit' },
  channel: 'cli',
});
const log = file(1, 'log', 'pruebas.log', 'text/plain');
const csv = file(2, 'file', 'precios.csv', 'text/csv');
const diff = file(3, 'diff', 'carrito.diff', 'text/x-diff');
const files = [log, csv, diff];

const BODY: Record<number, string> = {
  1: 'uno\ndos\ntres\ncuatro\n',
  2: 'id,producto,precio\n1,Linterna,12\n2,Brújula,22\n',
  3: `diff --git a/a.js b/a.js
--- a/a.js
+++ b/a.js
@@ -1,3 +1,3 @@
 const a = 1;
-const b = 2;
+const b = 3;
 const c = 4;
`,
};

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

let page: Mounted | undefined;
beforeEach(() => {
  setLanguage('es');
  stubServer((path) => {
    if (path.endsWith('/hand-in')) return hand();
    const id = /evidence\/(\d+)\/file/.exec(path)?.[1];
    return id ? BODY[Number(id)] : undefined;
  });
  // The text of a file is served as it is, not as JSON.
  const served = globalThis.fetch;
  vi.stubGlobal('fetch', (url: string, init?: RequestInit) => {
    const id = /evidence\/(\d+)\/file/.exec(String(url))?.[1];
    if (!id) return served(url, init);
    const body = BODY[Number(id)] ?? '';
    // A diff is asked for parsed, a page of its files at a time.
    if (!String(url).includes('format=json')) return Promise.resolve(new Response(body));
    const read = parseDiff(body).map((f) => ({ ...entryOf(f), patch: f.hunks }));
    return Promise.resolve(new Response(JSON.stringify({ files: read, total: read.length })));
  });
});
afterEach(() => {
  page?.unmount();
  page = undefined;
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
  setLanguage('en');
});

function Desk({ on, start }: { on: Evidence; start: ReaderPick }) {
  const [at, setAt] = useState(files.indexOf(on));
  return <DeskReader open onClose={() => {}} evidence={files} at={at} onAt={setAt} start={start} />;
}

const phone = (on: Evidence, start: ReaderPick) => (
  <PhoneReview
    open
    onClose={() => {}}
    files={files}
    at={files.indexOf(on)}
    canNote={false}
    start={start}
    renderFile={(f) => <LogFile file={f} />}
  />
);

// What the page draws of a log: its lines, numbered.
function LogFile({ file: f }: { file: Evidence }) {
  return (
    <div>
      {(BODY[f.id] ?? '')
        .trimEnd()
        .split('\n')
        .map((line, i) => (
          <div key={line} className="ev-line" data-line={i + 1}>
            <span>{line}</span>
          </div>
        ))}
    </div>
  );
}

const open = async (element: React.ReactElement) => {
  page = mount(element);
  for (let i = 0; i < 6; i++) await settle();
};
const review = () => document.querySelector('.rv') as HTMLElement;

describe('a cite opens the review at its place', () => {
  it('lights the line of a log, on the desk and on the phone', async () => {
    await open(<Desk on={log} start={{ line: 3 }} />);
    await vi.waitFor(() =>
      expect(review().querySelector('[data-picked]')?.textContent).toContain('tres'),
    );
    page?.unmount();
    document.body.innerHTML = '';
    await open(phone(log, { line: 3 }));
    await vi.waitFor(() =>
      expect(review().querySelector('[data-picked]')?.textContent).toContain('tres'),
    );
  });

  it('chooses the cell of a table', async () => {
    await open(<Desk on={csv} start={{ cited: { kind: 'cell', row: '2', col: 'precio' } }} />);
    await vi.waitFor(() =>
      expect(review().querySelector('td[data-picked="true"]')?.textContent).toContain('22'),
    );
  });

  it('brings the line of a diff into sight, marked', async () => {
    await open(phone(diff, { line: 2, quote: 'const b = 3;' }));
    await vi.waitFor(() =>
      expect(review().querySelector('.rv-ln[data-cited="true"]')?.textContent).toContain(
        'const b = 3;',
      ),
    );
  });
});
