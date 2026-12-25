import { describe, expect, it } from 'vitest';
import {
  centredCam,
  clampCam,
  fitCam,
  fitOf,
  isNotch,
  MAX_ZOOM,
  pointAt,
  room,
  stepScale,
  toggleScale,
  zoomAbout,
} from './camera-math.ts';

const view = { w: 1366, h: 768 };
const box = room(view, { top: 56, right: 0, bottom: 96, left: 0 });

describe('the viewer\u2019s geometry', () => {
  it('fits a wide capture whole and a full page by its width', () => {
    expect(fitOf({ w: 1920, h: 1080 }, box).mode).toBe('contain');
    const page = fitOf({ w: 1600, h: 3400 }, box);
    expect(page.mode).toBe('width');
    expect(page.s).toBeCloseTo(box.w / 1600, 5);
  });

  it('shows a small picture at its own size, never enlarged, and a double click zooms it', () => {
    expect(fitOf({ w: 225, h: 225 }, box)).toEqual({ s: 1, mode: 'contain' });
    expect(fitOf({ w: 390, h: 3000 }, box)).toEqual({ s: 1, mode: 'width' });
    expect(toggleScale(1, 1)).toBe(2);
    expect(toggleScale(2, 1)).toBe(1);
  });

  it('does not make a sliver of a phone shot on a phone', () => {
    const phone = { w: 390, h: 844 };
    const small = room({ w: 390, h: 844 }, { top: 48, right: 0, bottom: 120, left: 0 });
    expect(fitOf(phone, small).mode).toBe('contain');
  });

  it('opens a full page at its top and a wide capture in the middle', () => {
    const page = { w: 1280, h: 3400 };
    const cam = fitCam(page, view, box);
    const top = view.h / 2 - (cam.v - 0) * cam.s;
    expect(top).toBeCloseTo(box.y, 3);
    const wide = { w: 1920, h: 1080 };
    const at = fitCam(wide, view, box);
    const centre = view.h / 2 + (wide.h / 2 - at.v) * at.s;
    expect(centre).toBeCloseTo(box.y + box.h / 2, 3);
  });

  it('keeps the point under the pointer still while zooming', () => {
    const content = { w: 1920, h: 1080 };
    const cam = centredCam(content, view, box, 1);
    const at = { x: 900, y: 300 };
    const before = pointAt(cam, view, at.x, at.y);
    const after = pointAt(zoomAbout(cam, view, at.x, at.y, 3), view, at.x, at.y);
    expect(after.u).toBeCloseTo(before.u, 6);
    expect(after.v).toBeCloseTo(before.v, 6);
  });

  it('never lets a zoomed capture be dragged past its own edge', () => {
    const content = { w: 1920, h: 1080 };
    const cam = clampCam({ u: -5000, v: 99999, s: 2 }, content, view, box);
    const origin = { x: view.w / 2 - cam.u * cam.s, y: view.h / 2 - cam.v * cam.s };
    // Looking far left stops at the capture's left edge; far down, at its bottom edge.
    expect(origin.x).toBeCloseTo(box.x, 3);
    expect(origin.y + content.h * 2).toBeCloseTo(box.y + box.h, 3);
  });

  it('steps relative to where the zoom is, never through a fixed list', () => {
    const fit = 0.5;
    expect(stepScale(1.7, 1, fit, 0.1)).toBeCloseTo(1.7 * 1.25, 6);
    expect(stepScale(2, 1, fit, 0.1)).toBeCloseTo(2.5, 6);
    expect(stepScale(2, -1, fit, 0.1)).toBeCloseTo(1.6, 6);
  });

  it('lands on 100 % and on fit when a step crosses them, and leaves them again', () => {
    expect(stepScale(0.9, 1, 0.3, 0.1)).toBe(1);
    expect(stepScale(1, 1, 0.3, 0.1)).toBeCloseTo(1.25, 6);
    expect(stepScale(1.1, -1, 0.3, 0.1)).toBe(1);
    expect(stepScale(0.35, -1, 0.3, 0.1)).toBe(0.3);
    expect(stepScale(8, 1, 0.3, 0.1)).toBe(MAX_ZOOM);
  });

  it('double click goes from fit to 100 % and back', () => {
    expect(toggleScale(0.4, 0.4)).toBe(1);
    expect(toggleScale(1, 0.4)).toBe(0.4);
    expect(toggleScale(2.3, 0.4)).toBe(0.4);
  });

  it('tells a mouse wheel notch from a trackpad\u2019s scroll', () => {
    const wheel = (deltaX: number, deltaY: number, ctrlKey = false, deltaMode = 0) => ({
      deltaX,
      deltaY,
      ctrlKey,
      deltaMode,
    });
    expect(isNotch(wheel(0, 100))).toBe(true);
    expect(isNotch(wheel(0, 3, true))).toBe(true);
    expect(isNotch(wheel(0, 3))).toBe(false);
    expect(isNotch(wheel(4, 120))).toBe(false);
  });
});
