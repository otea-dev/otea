// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AppTestProvider } from '../../app/context.tsx';
import { testApp } from '../../shell/test-app.ts';
import { type Mounted, mount, settle, stubServer } from '../../test-dom.tsx';
import { AtascoRedirect } from './AtascoRedirect.tsx';
import { takeSectionRequest } from './focus-section.ts';

// Atasco has no page of its own: a link to it lands on Te toca, with the stuck section asked for.

let page: Mounted | undefined;
beforeEach(() => {
  stubServer();
  window.location.hash = '#/atasco';
});
afterEach(() => {
  page?.unmount();
  page = undefined;
  takeSectionRequest();
  window.location.hash = '';
});

describe('the old address of Atasco', () => {
  it('goes to Te toca and asks for its Atasco section to be brought into view', async () => {
    page = mount(
      <AppTestProvider value={testApp()}>
        <AtascoRedirect />
      </AppTestProvider>,
    );
    await settle();
    expect(window.location.hash).toBe('#/');
    expect(takeSectionRequest()).toBe('sec:atasco');
    // The request is taken once.
    expect(takeSectionRequest()).toBeNull();
  });

  it('keeps an open item on the way: Atasco/i/CAM-3 is Te toca with CAM-3 open', async () => {
    window.location.hash = '#/atasco/i/CAM-3';
    page = mount(
      <AppTestProvider value={testApp()}>
        <AtascoRedirect item="CAM-3" />
      </AppTestProvider>,
    );
    await settle();
    expect(window.location.hash).toBe('#/i/CAM-3');
  });
});
