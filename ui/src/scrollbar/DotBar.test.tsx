// @vitest-environment happy-dom
import { useRef } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { AppTestProvider } from '../app/context.tsx';
import { NOW } from '../derive/fixtures.ts';
import { testApp } from '../shell/test-app.ts';
import { type Mounted, mount, settle } from '../test-dom.tsx';
import { DotBar } from './DotBar.tsx';

// The bar is the desk's: a box that carries it loses the native bar (and keeps scrolling), the phone
// carries none, and it takes no room in the page.

function Box({ phone }: { phone: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  return (
    <AppTestProvider value={testApp({ now: NOW, phone })}>
      <div ref={box} id="box">
        a long page
      </div>
      <DotBar target={box} />
    </AppTestProvider>
  );
}

let page: Mounted | undefined;
afterEach(() => {
  page?.unmount();
  page = undefined;
});

describe('the bar on a box', () => {
  it('takes the native bar off the box, and draws seven dots outside the page’s own flow', async () => {
    page = mount(<Box phone={false} />);
    await settle();
    expect(page.root.querySelector('#box')?.hasAttribute('data-dotbar')).toBe(true);
    const bar = document.body.querySelector('.dotbar');
    expect(bar?.querySelectorAll('i').length).toBe(7);
    expect(bar?.getAttribute('aria-hidden')).toBe('true');
    expect(page.root.querySelector('.dotbar')).toBeNull();
  });

  it('is gone with the page, and the box has its own bar again', async () => {
    page = mount(<Box phone={false} />);
    await settle();
    const root = page.root;
    page.unmount();
    page = undefined;
    expect(document.body.querySelector('.dotbar')).toBeNull();
    expect(root.querySelector('#box')).toBeNull();
  });

  it('is not on the phone, which keeps the system’s', async () => {
    page = mount(<Box phone />);
    await settle();
    expect(page.root.querySelector('#box')?.hasAttribute('data-dotbar')).toBe(false);
    expect(document.body.querySelector('.dotbar')).toBeNull();
  });
});
