// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { makePenSvg, Pen } from './pen.ts';

const rect = (top: number, height: number, left = 0, width = 500) =>
  ({ top, height, left, width, bottom: top + height, right: left + width }) as DOMRect;

// The table beside the sheet, scrolled: its column header stays pinned at the top (60 to 98) and the
// open row passes under it (happy-dom has no layout, so the boxes are laid out by hand).
function table(rowTop: number): Pen {
  document.documentElement.style.setProperty('--listw', '620px');
  document.body.innerHTML = `<div class="main"><div class="view"><div class="tabla">
    <div class="thead"></div>
    <div class="lanes"><div class="row" data-k="CAM-3"><i class="band"></i><i class="nd"></i></div></div>
  </div></div></div><div class="sheet"><h1 class="headline"></h1></div>`;
  const at = (sel: string, box: DOMRect) => {
    const el = document.querySelector<HTMLElement>(sel) as HTMLElement;
    el.getBoundingClientRect = () => box;
    return el;
  };
  const main = at('.main', rect(60, 840, 0, 1400));
  const sheet = at('.sheet', rect(60, 840, 640, 760));
  at('.headline', rect(120, 60, 660, 700));
  at('.thead', rect(60, 38));
  at('.band', rect(rowTop, 40, 0, 600));
  at('.nd', rect(rowTop + 10, 20, 20, 20));
  const pen = new Pen(
    makePenSvg(),
    () => main,
    () => sheet,
  );
  pen.id = 'CAM-3';
  return pen;
}

describe('the pen beside a list with a pinned header', () => {
  it('is not drawn from a row the header covers', () => {
    expect(table(67).geom()).toBeNull();
  });

  it('is drawn from a row that stands below the header', () => {
    expect(table(120).geom()).not.toBeNull();
  });
});
