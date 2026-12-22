// @vitest-environment happy-dom
import { act, useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { setLanguage } from '../../i18n/i18n.ts';
import { type Mounted, mount, settle } from '../../test-dom.tsx';
import type { Evidence } from '../../types.ts';
import { DeskReader } from './DeskReader.tsx';

// D-be639d: a reader just opened did not step to the next file with the right arrow: «1 de 4»
// stayed, until a press on the arrow button put the focus inside it.

afterEach(() => {
  page?.unmount();
  page = undefined;
  setLanguage('en');
});

let page: Mounted | undefined;
const shot = (id: number): Evidence => ({
  id,
  itemId: 'CAM-5',
  role: 'single',
  module: null,
  kind: 'image',
  filename: `captura-${id}.png`,
  contentType: 'image/png',
  size: 1200,
  sha256: '',
  caption: null,
  createdAt: '2026-01-01T00:00:00Z',
  actor: { kind: 'agent', name: 'brush' },
  channel: 'cli',
});
const files = [1, 2, 3, 4].map(shot);

function Opened() {
  const [at, setAt] = useState(0);
  return (
    <DeskReader
      open
      onClose={() => undefined}
      evidence={files}
      at={at}
      onAt={setAt}
      seen={new Set()}
    />
  );
}

describe('the desk reader just opened', () => {
  it('steps to the next file with the right arrow, wherever the focus came to rest', async () => {
    page = mount(<Opened />);
    await settle();
    const where = () => document.querySelector('.rv-row[aria-current="true"] b')?.textContent;
    expect(where()).toBe('captura-1.png');

    const key = document.activeElement ?? document.body;
    await act(async () => {
      key.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    });
    await settle();
    expect(where()).toBe('captura-2.png');
  });
});
