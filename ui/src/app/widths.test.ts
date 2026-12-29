import { describe, expect, it } from 'vitest';
import { listWidth, PAGE_MIN, pageSplit, readListw, splitKindOf, splitOf } from './widths.ts';

describe('a page beside a sheet (Configuración, Rendimiento, Studio)', () => {
  it('splits by what the view shows, never by the last board’s Lista or Tabla', () => {
    expect(splitKindOf('settings', 'list')).toBe('page');
    expect(splitKindOf('settings', 'table')).toBe('page');
    expect(splitKindOf('performance', 'cards')).toBe('page');
    expect(splitKindOf('studio', 'list')).toBe('page');
    expect(splitKindOf('board', 'table')).toBe('table');
    expect(splitKindOf('toca', 'list')).toBe('list');
    expect(splitKindOf('triage', 'cards')).toBe('cards');
  });

  it('docks the sheet at the right and leaves the page at least its readable width', () => {
    // 2560 wide: the page keeps 1235, the sheet takes the 1040 to the right edge.
    expect(pageSplit(2284, null)).toEqual({ listw: 1235, overlay: false });
    // 1920 wide: the page never goes under its minimum; the sheet takes the rest.
    expect(pageSplit(1644, null)).toEqual({ listw: PAGE_MIN, overlay: false });
    expect(PAGE_MIN).toBeGreaterThanOrEqual(900);
  });

  it('lays the sheet over the page when both cannot fit, instead of squeezing the page', () => {
    // 1440 wide: the page stays whole under a 680 px sheet docked at the right.
    expect(pageSplit(1164, null)).toEqual({ listw: 1164 - 9 - 680, overlay: true });
    expect(pageSplit(500, null)).toEqual({ listw: 0, overlay: true });
  });

  it('remembers a dragged page width, within the page’s bounds', () => {
    expect(pageSplit(2284, 1500)).toEqual({ listw: 1500, overlay: false });
    expect(pageSplit(2284, 400)).toEqual({ listw: PAGE_MIN, overlay: false });
    expect(pageSplit(2284, 2200)).toEqual({ listw: 2284 - 9 - 560, overlay: false });
  });

  it('lays the sheet over a list too narrow to read beside it, instead of squeezing both', () => {
    // An 800 px window: a list beside the sheet would get under 460 px, its rows cut mid-word.
    expect(splitOf(724, 'list', null)).toEqual({ listw: 0, overlay: true });
    expect(splitOf(724, 'table', null)).toEqual({ listw: 0, overlay: true });
    expect(splitOf(600, 'cards', null)).toEqual({ listw: 0, overlay: true });
    // A 1000 px window still keeps the list readable beside the sheet.
    expect(splitOf(924, 'list', null)).toEqual({ listw: 475, overlay: false });
  });

  it('never leaves a strip too thin to read beside an open item', () => {
    // A 1024 px window left 75 px of list under the sheet: nothing could be read or pressed there.
    for (let room = 300; room <= 908; room++)
      for (const kind of ['list', 'table', 'cards', 'page'] as const) {
        const { listw, overlay } = splitOf(room, kind, null);
        expect(overlay && listw > 0 && listw < 200).toBe(false);
      }
  });

  it('reads a list of no width as none, never as the default', () => {
    expect(readListw('0px')).toBe(0);
    expect(readListw('475px')).toBe(475);
    expect(readListw('')).toBe(520);
  });

  it('gives a very wide window’s list its 640 px, and a table and a page what they had', () => {
    expect(splitOf(2300, 'list', null)).toEqual({ listw: 640, overlay: false });
    expect(splitOf(2600, 'table', null)).toEqual({ listw: 1320, overlay: false });
    expect(splitOf(2284, 'page', null)).toEqual({ listw: 1235, overlay: false });
  });
});

describe('the list’s width beside the detail', () => {
  it('keeps a list at 520 px until the item’s page has all it uses, then grows it up to 640', () => {
    // Windows from a laptop to full HD: the list is as it was, the panel takes the rest.
    for (const room of [1039, 1240, 1639]) expect(listWidth(room, 'list')).toBe(520);
    // Past that, the list takes what the page's column (1190 px with its padding) leaves.
    expect(listWidth(1790, 'list')).toBe(591);
    expect(listWidth(2300, 'list')).toBe(640);
    expect(listWidth(3500, 'cards')).toBe(640);
  });

  it('keeps 440 px for the sheet, and never goes under 340', () => {
    expect(listWidth(900, 'list')).toBe(451);
    expect(listWidth(600, 'list')).toBe(340);
    expect(listWidth(1196, 'list', 900)).toBe(747);
  });

  it('gives a table what leaves the sheet 520 px, up to 1320', () => {
    expect(listWidth(1400, 'table')).toBe(871);
    expect(listWidth(2600, 'table')).toBe(1320);
    expect(listWidth(1400, 'table', 600)).toBe(600);
  });

  it('remembers what the person dragged, within the same bounds', () => {
    expect(listWidth(2000, 'list', 600)).toBe(600);
    expect(listWidth(2000, 'list', 100)).toBe(340);
    expect(listWidth(2000, 'cards', 700)).toBe(700);
  });
});
