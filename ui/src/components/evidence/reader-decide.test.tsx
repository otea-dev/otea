// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setLanguage } from '../../i18n/i18n.ts';
import { type Mounted, mount, settle } from '../../test-dom.tsx';
import type { Evidence } from '../../types.ts';
import { EvidenceReader } from './EvidenceViewer.tsx';

// D-00e6a5 (u5, n5): in a short window the reader showed «3 files +59 -4», «Seen 1 of 3» and no diff
// line, with Approve enabled: a decision made over a page the person had not been able to read. The
// reader's Approve waits for the diff it sits under to be drawn.

let page: Mounted | undefined;
let seq = 1200;
const diff = (): Evidence => ({
  id: ++seq,
  itemId: 'CAM-6',
  role: 'single',
  module: null,
  kind: 'diff',
  filename: 'cambios.diff',
  contentType: 'text/x-diff',
  size: 100,
  sha256: '',
  caption: null,
  createdAt: '2026-01-01T00:00:00Z',
  actor: { kind: 'agent', name: 'brush' },
  channel: 'cli',
});
const PATCH =
  'diff --git a/x.ts b/x.ts\n--- a/x.ts\n+++ b/x.ts\n@@ -1,2 +1,2 @@\n keep\n-old\n+new\n';

beforeEach(() => setLanguage('en'));
afterEach(() => {
  page?.unmount();
  page = undefined;
  vi.unstubAllGlobals();
  setLanguage('en');
});

const approve = () =>
  [...(page?.root.querySelectorAll<HTMLButtonElement>('.ev-reader-decide button') ?? [])].find(
    (b) => b.textContent === 'Approve',
  );

describe('Approve inside the reader', () => {
  it('waits for the diff it sits under to be drawn, then opens', async () => {
    let arrive: (text: string) => void = () => undefined;
    vi.stubGlobal(
      'fetch',
      () =>
        new Promise<Response>((resolve) => {
          arrive = (text) => resolve(new Response(text));
        }),
    );
    page = mount(
      <EvidenceReader
        evidence={[diff()]}
        at={0}
        onAt={() => undefined}
        decide={{ seen: 0, approve: { label: 'Approve', onClick: () => undefined } }}
      />,
    );
    await settle();
    expect(page.root.querySelector('.ev-line')).toBeNull();
    expect(approve()?.disabled).toBe(true);

    arrive(PATCH);
    await settle();
    await vi.waitFor(() => expect(page?.root.querySelector('.ev-line')).not.toBeNull());
    await vi.waitFor(() => expect(approve()?.disabled).toBe(false));
  });
});
