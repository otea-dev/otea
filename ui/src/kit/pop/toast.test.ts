import { describe, expect, it } from 'vitest';
import {
  afterHold,
  cleared,
  clearOfTitle,
  dwellFor,
  holdsOn,
  itemOpened,
  reachesToast,
  retireToast,
  roomInBar,
  seenAtMount,
  sentAway,
  swipesAway,
  toast,
} from './toast.tsx';

// Field study 6 (D-1a3b09): a notice with Deshacer or Responder went before a slow finger or a
// screen reader reached it. B1 (2026-12): fifteen seconds for a notice was too long; a move keeps
// the long time (ten seconds, the undo window), a notice that only says what happened five, and
// the person on a finger or with less motion still gets double.
describe('how long a toast stands', () => {
  it('is about five seconds for a notice that only says what happened', () => {
    expect(dwellFor({}, false)).toBe(5_000);
  });

  it('is ten for one that offers a move (Deshacer, Responder)', () => {
    expect(dwellFor({ undo: () => undefined }, false)).toBe(10_000);
    expect(dwellFor({ action: { label: 'Abrirlo', run: () => undefined } }, false)).toBe(10_000);
  });

  it('is doubled for a person on a finger or who asked for less motion', () => {
    expect(dwellFor({}, true)).toBe(10_000);
    expect(dwellFor({ undo: () => undefined }, true)).toBe(20_000);
  });

  it('never ends for a failure: it is closed, or the same thing goes through', () => {
    expect(dwellFor({ fail: 'send' }, false)).toBe(Number.POSITIVE_INFINITY);
    expect(dwellFor({ fail: 'send', undo: () => undefined }, true)).toBe(Number.POSITIVE_INFINITY);
  });

  it('keeps a few seconds when a hold ends, however little was left', () => {
    expect(afterHold(500)).toBeGreaterThanOrEqual(4_000);
    expect(afterHold(9_000)).toBe(9_000);
  });
});

describe('the key that reaches the toast', () => {
  const press = (o: { altKey?: boolean; shiftKey?: boolean; ctrlKey?: boolean }) =>
    reachesToast({
      code: 'KeyZ',
      altKey: false,
      shiftKey: false,
      ctrlKey: false,
      metaKey: false,
      ...o,
    });
  it('is Alt+Shift+Z, and nothing the browser or a text box already owns', () => {
    expect(press({ altKey: true, shiftKey: true })).toBe(true);
    expect(press({ altKey: true })).toBe(false);
    expect(press({ shiftKey: true })).toBe(false);
    expect(press({ ctrlKey: true })).toBe(false);
    expect(press({ altKey: true, shiftKey: true, ctrlKey: true })).toBe(false);
  });
});

describe('a toast host that mounts later', () => {
  it('starts past the toast already shown, so it never replays an old one', () => {
    toast({ msg: 'Aplicado' });
    const first = seenAtMount();
    toast({ msg: 'Movido' });
    expect(seenAtMount()).toBe(first + 1);
    expect(first).toBeGreaterThan(0);
  });
});

// B1: the desk's toast stands in the middle of the top bar, centred on the mark, as wide as fits the
// same on both sides of it, and never over a pill (nor the assistant's panel). Under 320 px it stands
// just under the bar, centred, and the mark stays.
describe('the room the top bar leaves a toast', () => {
  const at = (viewport: number, startEnd: number, endStart: number) => ({
    viewport,
    startEnd,
    endStart,
    centre: viewport / 2,
    panelLeft: null,
  });

  it('is centred on the mark and at most 640 px wide', () => {
    expect(roomInBar(at(1440, 245, 1189))).toEqual({ l: 400, r: 400, under: false });
    expect(roomInBar(at(1280, 245, 1035))).toEqual({ l: 320, r: 320, under: false });
  });

  it('is as wide as fits the same on both sides: a longer pill on one side narrows both', () => {
    // 1000 px, the right pill beginning at 720: 204 px each side of the mark, 408 in all.
    expect(roomInBar(at(1000, 245, 720))).toEqual({ l: 296, r: 296, under: false });
  });

  it('never reaches a pill, in part or whole, at any width that holds it in the bar', () => {
    for (let w = 700; w <= 1920; w += 37) {
      const room = roomInBar(at(w, 245, w - 245));
      if (room.under) continue;
      expect(room.l).toBeGreaterThanOrEqual(245 + 16);
      expect(room.r).toBeGreaterThanOrEqual(245 + 16);
    }
  });

  it('stands under the bar, centred, where the room is under 320 px, and the mark stays', () => {
    // A phone on its side: the agents pill leaves 217 px.
    expect(roomInBar(at(844, 245, 462))).toEqual({ l: 16, r: 16, under: true });
    expect(roomInBar(at(1000, 245, 560))).toEqual({ l: 16, r: 16, under: true });
  });

  it('keeps left of the assistant’s panel, never over it', () => {
    const open = { ...at(1440, 245, 1189), panelLeft: 920 };
    expect(roomInBar(open)).toEqual({ l: 536, r: 536, under: false });
    // The panel leaves too little: under the bar, still clear of the panel.
    expect(roomInBar({ ...at(1280, 245, 1035), panelLeft: 760 })).toEqual({
      l: 16,
      r: 536,
      under: true,
    });
  });
});

describe('a swipe that sends a toast away', () => {
  it('is far enough, and more along the toast than across it', () => {
    expect(swipesAway(90, 4)).toBe(true);
    expect(swipesAway(-90, 10)).toBe(true);
    expect(swipesAway(30, 0)).toBe(false);
    // A scroll that drifts sideways is not a swipe.
    expect(swipesAway(80, 70)).toBe(false);
  });
});

describe('a failure that went through when tried again', () => {
  it('goes by the thing it named, and no other', () => {
    toast({ msg: 'No se envió', fail: 'note:IDE-4' });
    const shown = seenAtMount();
    cleared('note:IDE-9');
    expect(sentAway()).not.toBe(shown);
    cleared('note:IDE-4');
    expect(sentAway()).toBe(shown);
  });
});

describe('what holds a toast up', () => {
  it('a mouse over it, never a finger: a tap left it paused for minutes (P7-4)', () => {
    expect(holdsOn('mouse')).toBe(true);
    expect(holdsOn('touch')).toBe(false);
    expect(holdsOn('pen')).toBe(false);
  });
});

describe('a toast when another item opens', () => {
  it('goes, so its Deshacer never sits over the next item’s moves (P7-R2-1)', () => {
    toast({ msg: 'Aprobaste IDE-19', id: 'IDE-19', undo: () => undefined });
    const shown = seenAtMount();
    itemOpened('IDE-19');
    expect(sentAway()).not.toBe(shown);
    itemOpened('IDE-5');
    expect(sentAway()).toBe(shown);
  });

  it('a toast with no item goes too; a newer toast stays until the next opening', () => {
    toast({ msg: 'Orden fijado' });
    const shown = seenAtMount();
    itemOpened('IDE-5');
    expect(sentAway()).toBe(shown);
    toast({ msg: 'Aprobaste IDE-5', id: 'IDE-5' });
    expect(sentAway()).toBe(shown);
  });
});

// D-a2a21a (n7): «You approved CHA-1… On to Land. Undo» stood on the screen after an agent had taken
// the item on to Done; its Deshacer offered what was no longer there.
describe('a toast whose move was gone past', () => {
  it('goes when asked for its own item, and a toast about another item stays', () => {
    toast({ msg: 'Aprobaste IDE-19', id: 'IDE-19', undo: () => undefined });
    const shown = seenAtMount();
    retireToast('IDE-5');
    expect(sentAway()).not.toBe(shown);
    retireToast('IDE-19');
    expect(sentAway()).toBe(shown);
  });
});

// D-07274b, D-e3d582, D-4e8928: on the phone the toast at the top lay over the page's title
// («Revisar uno por uno»). It stands under the title instead, and the page makes the room.
describe('a toast at the top and the page title', () => {
  const box = { top: 130, bottom: 215 };
  const title = { top: 100, bottom: 240 };

  it('goes under a title it would cover, and asks for the room it takes', () => {
    expect(clearOfTitle({ box, title, held: false, topAnchored: true })).toEqual({
      top: 248,
      room: 101,
    });
  });

  it('stays where it is when it does not cover the title (scrolled off, or under it)', () => {
    expect(
      clearOfTitle({ box, title: { top: -80, bottom: -10 }, held: false, topAnchored: true }),
    ).toBeNull();
    expect(
      clearOfTitle({ box, title: { top: 20, bottom: 120 }, held: false, topAnchored: true }),
    ).toBeNull();
  });

  it('keeps the room it made while it stands, following the title down the page', () => {
    const scrolled = { top: -80, bottom: 20 };
    expect(clearOfTitle({ box, title: scrolled, held: true, topAnchored: true })).toEqual({
      top: 130,
      room: 101,
    });
  });

  it('does not move a toast that stands from the foot, over the dock', () => {
    expect(clearOfTitle({ box, title, held: false, topAnchored: false })).toBeNull();
  });
});
