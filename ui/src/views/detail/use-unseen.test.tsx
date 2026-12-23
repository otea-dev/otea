// @vitest-environment happy-dom
import { act, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppTestProvider } from '../../app/context.tsx';
import { testApp } from '../../shell/test-app.ts';
import { type Mounted, mount, settle, stubServer } from '../../test-dom.tsx';
import { useUnseen } from './use-unseen.ts';

// The count behind Aprobar is read again when anything moved, a mark made on another device too.

let page: Mounted | undefined;
afterEach(() => {
  page?.unmount();
  page = undefined;
  vi.unstubAllGlobals();
});

let changed: () => void = () => undefined;
function Count() {
  const count = useUnseen('CAM-3', true, 'same');
  return <p>{count ? `marked ${count.flagged}` : 'unread'}</p>;
}
function Host() {
  const [version, set] = useState(1);
  changed = () => set((was) => was + 1);
  return (
    <AppTestProvider value={testApp({ version })}>
      <Count />
    </AppTestProvider>
  );
}

describe('what is left to see, for Aprobar', () => {
  it('is read again when the server says something changed', async () => {
    let flagged = 0;
    stubServer((path) =>
      path.endsWith('/hand-in') ? { progress: { total: 1, unseen: 0, fix: flagged } } : undefined,
    );
    page = mount(<Host />);
    await settle();
    expect(page.root.textContent).toBe('marked 0');

    flagged = 1;
    await act(async () => changed());
    await settle();
    expect(page.root.textContent).toBe('marked 1');
  });
});
