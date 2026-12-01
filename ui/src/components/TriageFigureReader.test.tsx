// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setLanguage } from '../i18n/i18n.ts';
import { type Mounted, mount, settle } from '../test-dom.tsx';
import type { Evidence } from '../types.ts';
import { Figures } from './Triage.tsx';

// Truth audit rc12 (D-2bef05, two phone personas): the captures of a delivery in Review one by one
// could not be tapped, and a 390 x 844 screenshot stood 75 px wide. A tap on a picture opens it in
// the reader, where the item's page opens it; a blind compare keeps its sides hidden, so it opens
// nothing.

let page: Mounted | undefined;

afterEach(() => {
  page?.unmount();
  page = undefined;
  vi.unstubAllGlobals();
  setLanguage('en');
});

const image = (id: number, role: Evidence['role'], module: string | null): Evidence => ({
  id,
  itemId: 'CAM-1',
  role,
  module,
  kind: 'image',
  filename: `${id}.png`,
  contentType: 'image/png',
  size: 40,
  sha256: '',
  caption: role === 'before' ? 'Before (390x844)' : 'After (390x844)',
  createdAt: '2026-01-01T00:00:00Z',
  actor: { kind: 'agent', name: 'quill' },
  channel: 'cli',
});

const pair = [image(1, 'before', null), image(2, 'after', null)];
const note = { onSend: async () => true, left: [], pending: () => true };

const phoneScreen = () =>
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('max-width: 720px'),
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));

describe('the pictures of a Review one by one card, tapped', () => {
  it('opens the picture in the desk reader, on the file that was tapped', async () => {
    page = mount(<Figures shown={pair} blind={new Set()} note={note} />);
    await settle();
    const taps = page.root.querySelectorAll<HTMLButtonElement>('.figs .fig-open');
    expect(taps).toHaveLength(2);
    taps[1]?.click();
    await settle();
    const reader = document.querySelector('.rd-dialog');
    expect(reader).not.toBeNull();
    expect(reader?.querySelector('.rd-file[aria-current="true"]')?.textContent).toContain('2.png');
  });

  it('opens it in the phone reader, a sheet from below, on a phone', async () => {
    phoneScreen();
    page = mount(<Figures shown={pair} blind={new Set()} note={note} />);
    await settle();
    page.root.querySelector<HTMLButtonElement>('.figs .fig-open')?.click();
    await settle();
    expect(document.querySelector('.p-read')).not.toBeNull();
    expect(document.querySelector('.rd-dialog')).toBeNull();
  });

  it('opens nothing from a blind compare: the reader would name its sides', async () => {
    const blind = [image(1, 'before', 'ab'), image(2, 'after', 'ab')];
    page = mount(<Figures shown={blind} blind={new Set(['ab'])} note={note} />);
    await settle();
    expect(page.root.querySelectorAll('.figs .fig-open')).toHaveLength(0);
  });
});
