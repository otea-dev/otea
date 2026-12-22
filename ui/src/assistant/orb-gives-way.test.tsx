// @vitest-environment happy-dom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppTestProvider } from '../app/context.tsx';
import { item, NOW } from '../derive/fixtures.ts';
import { setLanguage } from '../i18n/i18n.ts';
import { setMotionPref } from '../motion/reduced.ts';
import { OrbBand } from '../orb/OrbBand.tsx';
import { DOWN_PX, STILL_MS } from '../orb/orb-place.ts';
import { testApp } from '../shell/test-app.ts';
import { type Mounted, mount, settle, stubServer } from '../test-dom.tsx';
import { AssistantHost } from './AssistantHost.tsx';
import { assistantPanel } from './panel.ts';

// The floating button gives way by itself: over a band at the foot, shrunk while the person reads down,
// out of the way of what it would cover. The page has no layout engine here: the boxes are said by
// the test (the window is 1366x768, the button 140x46 at the foot's right corner), and what is painted
// at a point is what it says.

let page: Mounted | undefined;
let pane: HTMLElement;
let main: HTMLElement;
// Boxes by class; the band's box is set by each test.
const boxes: Record<string, { left: number; top: number; width: number; height: number }> = {
  'ask-btn': { left: 1200, top: 700, width: 140, height: 46 },
  view: { left: 0, top: 0, width: 1366, height: 768 },
};
// What is painted at a point, besides the page's ground: the test's own list.
let under: (x: number, y: number) => Element[] = () => [];

beforeEach(() => {
  setLanguage('en');
  setMotionPref('full');
  localStorage.clear();
  Object.defineProperty(window, 'innerWidth', { value: 1366, configurable: true });
  Object.defineProperty(window, 'innerHeight', { value: 768, configurable: true });
  stubServer((path) =>
    path.endsWith('/api/conversation')
      ? { messages: [], more: false, assistant: null, waiting: { count: 0, since: null } }
      : undefined,
  );
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const key = Object.keys(boxes).find((k) => this.classList.contains(k));
    const b = (key && boxes[key]) || { left: 0, top: 0, width: 0, height: 0 };
    return {
      left: b.left,
      top: b.top,
      right: b.left + b.width,
      bottom: b.top + b.height,
      width: b.width,
      height: b.height,
      x: b.left,
      y: b.top,
      toJSON: () => ({}),
    } as DOMRect;
  });
  document.elementsFromPoint = (x, y) => under(x, y);
  main = document.createElement('div');
  main.className = 'main';
  pane = document.createElement('div');
  pane.className = 'view';
  main.append(pane);
  document.body.append(main);
  under = () => [];
});
afterEach(() => {
  assistantPanel.close();
  page?.unmount();
  page = undefined;
  main.remove();
  vi.useRealTimers();
  vi.restoreAllMocks();
  for (const k of Object.keys(boxes)) if (k !== 'ask-btn' && k !== 'view') delete boxes[k];
});

const listening = {
  name: 'sol',
  state: 'listening' as const,
  since: null,
  pending: 0,
  waiting: { count: 0, since: null, messages: 0, notes: 0, reports: 0 },
};

const draw = async (o: Parameters<typeof testApp>[0] = {}, extra?: React.ReactNode) => {
  page = mount(
    <AppTestProvider
      value={testApp({
        now: NOW,
        all: [item({ id: 'CAM-4', title: 'Botón rojo', turn: 'human' })],
        route: { view: 'toca' },
        assistant: listening,
        ...o,
      })}
    >
      <AssistantHost />
      {extra}
    </AppTestProvider>,
  );
  await settle();
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  return page.root.querySelector('.ask-btn') as HTMLButtonElement;
};

// The person scrolls the pane by `by` px (down is positive).
let at = 0;
const scroll = async (by: number) => {
  at += by;
  pane.scrollTop = at;
  await act(async () => {
    pane.dispatchEvent(new Event('scroll'));
  });
};
// How far above its rest the button stands (the page's only reading of where it is).
const upOf = (btn: HTMLElement) => Number.parseFloat(btn.style.getPropertyValue('--orb-up')) || 0;
const wait = (ms: number) => act(async () => void vi.advanceTimersByTime(ms));

describe('reading shrinks the button', () => {
  beforeEach(() => {
    at = 0;
  });

  it('steps back to its mark while the person scrolls down, and is whole again when they scroll up', async () => {
    const btn = await draw();
    await scroll(0);
    await scroll(DOWN_PX + 40);
    expect(btn.hasAttribute('data-small')).toBe(true);
    await scroll(-20);
    expect(btn.hasAttribute('data-small')).toBe(false);
  });

  it('is whole again after the person stops for a moment', async () => {
    const btn = await draw();
    await scroll(0);
    await scroll(DOWN_PX + 40);
    expect(btn.hasAttribute('data-small')).toBe(true);
    await wait(STILL_MS - 100);
    expect(btn.hasAttribute('data-small')).toBe(true);
    await wait(200);
    expect(btn.hasAttribute('data-small')).toBe(false);
  });

  it('is whole while the pointer is near it, and when it has the focus', async () => {
    const btn = await draw();
    await scroll(0);
    await scroll(200);
    expect(btn.hasAttribute('data-small')).toBe(true);
    await act(async () => {
      document.dispatchEvent(
        new PointerEvent('pointermove', { clientX: 1180, clientY: 690, pointerType: 'mouse' }),
      );
    });
    expect(btn.hasAttribute('data-small')).toBe(false);
    // while the pointer stays near, going on down does not shrink it
    await scroll(300);
    expect(btn.hasAttribute('data-small')).toBe(false);
    await act(async () => {
      document.dispatchEvent(
        new PointerEvent('pointermove', { clientX: 300, clientY: 200, pointerType: 'mouse' }),
      );
    });
    await scroll(300);
    expect(btn.hasAttribute('data-small')).toBe(true);
    await act(async () => btn.dispatchEvent(new FocusEvent('focusin', { bubbles: true })));
    expect(btn.hasAttribute('data-small')).toBe(false);
  });

  it('never shrinks while the assistant has an unread answer for the person', async () => {
    const asks = {
      kind: 'assistant' as const,
      ref: '7',
      text: '¿Qué día?',
      options: ['Lun', 'Mar'],
      turn: 7,
      since: new Date(NOW).toISOString(),
    };
    const btn = await draw({ pending: { ...testApp().pending, entries: [asks] } as never });
    await scroll(0);
    await scroll(600);
    expect(btn.hasAttribute('data-light')).toBe(true);
    expect(btn.hasAttribute('data-small')).toBe(false);
  });

  it('never shrinks «Conectar asistente» before the person pressed it, and may after', async () => {
    const offline = { ...listening, state: 'offline' as const };
    const first = await draw({ assistant: offline });
    expect(first.hasAttribute('data-connect')).toBe(true);
    await scroll(0);
    await scroll(600);
    expect(first.hasAttribute('data-small')).toBe(false);
    page?.unmount();
    vi.useRealTimers();
    // a browser that was told once: it reads like any other state, and keeps saying it is off
    localStorage.setItem('otea.orb.connectTold', '1');
    at = 0;
    const later = await draw({ assistant: offline });
    await scroll(0);
    await scroll(600);
    expect(later.hasAttribute('data-small')).toBe(true);
    expect(later.hasAttribute('data-connect')).toBe(true);
  });

  it('ignores a scroll of a box that does not lie under it', async () => {
    const btn = await draw();
    const side = document.createElement('div');
    main.append(side);
    boxes.side = { left: 0, top: 0, width: 300, height: 768 };
    side.className = 'side';
    side.scrollTop = 0;
    await act(async () => side.dispatchEvent(new Event('scroll')));
    side.scrollTop = 400;
    await act(async () => side.dispatchEvent(new Event('scroll')));
    expect(btn.hasAttribute('data-small')).toBe(false);
  });
});

describe('over a band at the foot', () => {
  it('stands a clear margin above it, and comes down when the band goes', async () => {
    boxes.decide = { left: 0, top: 704, width: 1366, height: 64 };
    const btn = await draw({}, <OrbBand className="decide" />);
    await wait(10);
    // 64 px of band and the 14 px margin, from the 22 px it rests at
    expect(upOf(btn)).toBe(64 + 14 - 22);
    page?.unmount();
    vi.useRealTimers();
    const free = await draw({});
    await wait(10);
    expect(upOf(free)).toBe(0);
  });

  it('follows the band as it grows', async () => {
    boxes.decide = { left: 0, top: 704, width: 1366, height: 64 };
    const btn = await draw({}, <OrbBand className="decide" />);
    await wait(10);
    boxes.decide = { left: 0, top: 650, width: 1366, height: 118 };
    await act(async () => {
      page?.root.ownerDocument.defaultView?.dispatchEvent(new Event('resize'));
    });
    await wait(1000);
    expect(upOf(btn)).toBe(118 + 14 - 22);
  });
});

describe('out of the way', () => {
  it('moves up the edge off a link it would cover, and comes back when the page changes', async () => {
    const link = document.createElement('a');
    link.setAttribute('href', '#x');
    boxes.link = { left: 1250, top: 705, width: 60, height: 20 };
    link.className = 'link';
    main.append(link);
    // the link is painted wherever its box is
    under = (x, y) => {
      const b = boxes.link as NonNullable<(typeof boxes)[string]>;
      return x >= b.left && x <= b.left + b.width && y >= b.top && y <= b.top + b.height
        ? [link]
        : [];
    };
    const btn = await draw();
    await wait(10);
    const up = upOf(btn);
    // it clears the link's top (705): its bottom (746 - up) is over it
    expect(up).toBeGreaterThan(0);
    expect(746 - up).toBeLessThanOrEqual(705);
    expect(746 - up + 12).toBeGreaterThan(705);
    // the link goes: the next look brings it home
    link.remove();
    under = () => [];
    await act(async () => {
      window.dispatchEvent(new Event('resize'));
    });
    await wait(1000);
    expect(upOf(btn)).toBe(0);
  });

  // A page that fills the width: a field runs under the whole button wherever it goes up the edge, but
  // the mark alone, against the edge, stands in the gutter beyond it.
  const wide = () => {
    const field = document.createElement('input');
    field.className = 'wide';
    boxes.wide = { left: 0, top: 560, width: 1300, height: 208 };
    main.append(field);
    under = (x, y) => {
      const b = boxes.wide as NonNullable<(typeof boxes)[string]>;
      return x >= b.left && x <= b.left + b.width && y >= b.top && y <= b.top + b.height
        ? [field]
        : [];
    };
  };

  it('is its mark against the edge where only the mark has a free spot, whole or not reading', async () => {
    wide();
    const btn = await draw();
    await wait(10);
    expect(btn.hasAttribute('data-small')).toBe(true);
    expect(btn.hasAttribute('data-tucked')).toBe(true);
    // the person stops, or the pointer is only near: it stays the mark (whole it would cover the field)
    const point = (x: number, y: number) =>
      act(async () => {
        document.dispatchEvent(
          new PointerEvent('pointermove', { clientX: x, clientY: y, pointerType: 'mouse' }),
        );
      });
    await point(1180, 690);
    await wait(STILL_MS + 100);
    expect(btn.hasAttribute('data-small')).toBe(true);
    // a pointer on it opens it whole, to be read and pressed; leaving, it steps back
    await point(1250, 720);
    expect(btn.hasAttribute('data-small')).toBe(false);
    await point(300, 200);
    expect(btn.hasAttribute('data-small')).toBe(true);
    // and so does the keyboard's focus
    await act(async () => btn.dispatchEvent(new FocusEvent('focusin', { bubbles: true })));
    expect(btn.hasAttribute('data-small')).toBe(false);
    await act(async () => btn.dispatchEvent(new FocusEvent('focusout', { bubbles: true })));
    expect(btn.hasAttribute('data-small')).toBe(true);
  });

  it('gives way to a card the page marks, with no control or words under it', async () => {
    const card = document.createElement('div');
    card.className = 'wide';
    card.setAttribute('data-orb-avoid', '');
    boxes.wide = { left: 0, top: 560, width: 1300, height: 208 };
    main.append(card);
    under = (x, y) => {
      const b = boxes.wide as NonNullable<(typeof boxes)[string]>;
      return x >= b.left && x <= b.left + b.width && y >= b.top && y <= b.top + b.height
        ? [card]
        : [];
    };
    const btn = await draw();
    await wait(10);
    expect(btn.hasAttribute('data-small')).toBe(true);
  });

  it('is whole there when it holds something the person must see', async () => {
    wide();
    const asks = {
      kind: 'assistant' as const,
      ref: '7',
      text: '¿Qué día?',
      options: ['Lun', 'Mar'],
      turn: 7,
      since: new Date(NOW).toISOString(),
    };
    const btn = await draw({ pending: { ...testApp().pending, entries: [asks] } as never });
    await wait(10);
    expect(btn.hasAttribute('data-small')).toBe(false);
    expect(btn.hasAttribute('data-tucked')).toBe(false);
  });
});

describe('with less motion', () => {
  it('does not travel: the button fades out, moves where nobody sees it and fades in', async () => {
    setMotionPref('reduced');
    // the band is not at the foot yet: the first stand is at rest
    boxes.decide = { left: 0, top: 300, width: 1366, height: 64 };
    const btn = await draw({}, <OrbBand className="decide" />);
    expect(upOf(btn)).toBe(0);
    const animations: { keyframes: Keyframe[]; onfinish: null | (() => void) }[] = [];
    btn.animate = ((keyframes: Keyframe[]) => {
      const a = { keyframes, onfinish: null as null | (() => void), cancel: () => undefined };
      animations.push(a);
      return a;
    }) as never;
    // it comes to the foot (the page was scrolled): the next look finds a band under the button
    boxes.decide = { left: 0, top: 704, width: 1366, height: 64 };
    await act(async () => {
      window.dispatchEvent(new Event('resize'));
    });
    await wait(1000);
    // nothing has moved yet: it is fading out
    expect(animations).toHaveLength(1);
    expect(animations[0]?.keyframes).toEqual([{ opacity: 1 }, { opacity: 0 }]);
    expect(upOf(btn)).toBe(0);
    // gone from sight, it takes its new stand and fades back in
    await act(async () => animations[0]?.onfinish?.());
    expect(upOf(btn)).toBe(64 + 14 - 22);
    expect(animations[1]?.keyframes).toEqual([{ opacity: 0 }, { opacity: 1 }]);
  });
});
