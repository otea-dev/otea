// @vitest-environment happy-dom
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buttonNamed, type Mounted, mount, press, settle, TestEnded } from './test-dom.tsx';

function Counter() {
  const [n, setN] = useState(0);
  return (
    <button type="button" onClick={() => setN(n + 1)}>
      {`pressed ${n}`}
    </button>
  );
}

let page: Mounted | undefined;
afterEach(() => {
  page?.unmount();
  page = undefined;
  vi.restoreAllMocks();
});

// A test that times out is abandoned while its `settle` is still awaiting inside `act`; the clean-up
// then unmounts the page. That used to open a second act scope over the first, React lost count of
// them, and every later test of the file failed (97 of the 100 of HablarView.test.tsx on a loaded
// runner). One slow test fails alone.
describe('a page whose test ended while it was settling', () => {
  it('leaves the next page working: no overlapping act, the old caller is told it is over', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    page = mount(<Counter />);
    const abandoned = settle();

    page.unmount();

    await expect(abandoned).rejects.toBeInstanceOf(TestEnded);
    expect(errors.mock.calls.flat().join('\n')).not.toContain('overlapping act');

    page = mount(<Counter />);
    await press(buttonNamed(page.root, 'pressed 0'));
    expect(buttonNamed(page.root, 'pressed 1')).toBeDefined();
    expect(errors.mock.calls.flat().join('\n')).not.toContain('overlapping act');
  });
});
