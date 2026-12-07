// @vitest-environment happy-dom
import { act } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { buttonNamed, type Mounted, mount, press, settle } from '../../test-dom.tsx';
import type { Evidence } from '../../types.ts';
import { EvidenceReader } from './EvidenceViewer.tsx';

// Batch rc10 (u7, D-afcaf7): a before and after compared in the reader could not be zoomed (no − / +),
// so a small difference between them could not be seen; a single picture could.

const shot = (id: number, role: 'before' | 'after', filename: string): Evidence => ({
  id,
  itemId: 'CAM-1',
  role,
  module: 'shots',
  kind: 'image',
  filename,
  contentType: 'image/png',
  size: 40,
  sha256: '',
  caption: null,
  createdAt: '2026-01-01T00:00:00Z',
  actor: { kind: 'agent', name: 'quill' },
  channel: 'cli',
});

let page: Mounted | undefined;
afterEach(() => {
  page?.unmount();
  page = undefined;
});

describe('the reader’s zoom on a compared before and after', () => {
  it('zooms both sides together once compared, as it does for one picture', async () => {
    page = mount(
      <EvidenceReader
        evidence={[shot(1, 'before', 'antes.png'), shot(2, 'after', 'despues.png')]}
        at={0}
        onAt={() => {}}
      />,
    );
    await settle();
    const { root } = page;
    const view = () => root.querySelector<HTMLElement>('.ev-reader-view');

    // One picture: the zoom is there already.
    expect(buttonNamed(root, '+')).toBeDefined();

    await press(root.querySelector('.ev-compare-btn'));
    expect(root.querySelector('.ev-compare')).not.toBeNull();
    // Compared: the pair has the zoom too, and it widens the frame the pair is drawn in.
    const zoomIn = buttonNamed(root, '+');
    expect(zoomIn).toBeDefined();
    expect(view()?.hasAttribute('data-zoomed')).toBe(false);
    await act(async () => zoomIn?.click());
    expect(view()?.hasAttribute('data-zoomed')).toBe(true);
    expect(Number(view()?.style.getPropertyValue('--zoom'))).toBeGreaterThan(1);
    // And back to fitted.
    await act(async () => buttonNamed(root, '−')?.click());
    expect(view()?.hasAttribute('data-zoomed')).toBe(false);
  });
});
