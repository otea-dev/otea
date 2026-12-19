import { describe, expect, it } from 'vitest';
import { parseSettings } from './settings.ts';
import { readZoom, stepZoom, wheelPace, ZOOM_STEPS, zoomKey } from './zoom.ts';

const key = (extra: Record<string, unknown>) => ({
  type: 'keyDown',
  control: true,
  meta: false,
  alt: false,
  key: '',
  code: '',
  ...extra,
});

describe('stepZoom', () => {
  it('goes by a browser’s steps and stops at 50 % and 300 %', () => {
    expect(stepZoom(100, 'in')).toBe(110);
    expect(stepZoom(100, 'out')).toBe(90);
    expect(stepZoom(100, 'reset')).toBe(100);
    expect(stepZoom(300, 'in')).toBe(300);
    expect(stepZoom(50, 'out')).toBe(50);
    expect(ZOOM_STEPS[0]).toBe(50);
    expect(ZOOM_STEPS.at(-1)).toBe(300);
  });

  it('walks every step up and back down', () => {
    let at = 50;
    const up = [at];
    while (stepZoom(at, 'in') !== at) {
      at = stepZoom(at, 'in');
      up.push(at);
    }
    expect(up).toEqual([...ZOOM_STEPS]);
    const down = [at];
    while (stepZoom(at, 'out') !== at) {
      at = stepZoom(at, 'out');
      down.push(at);
    }
    expect(down).toEqual([...ZOOM_STEPS].reverse());
  });

  it('takes a value between two steps to the next one in the direction asked', () => {
    expect(stepZoom(140, 'in')).toBe(150);
    expect(stepZoom(140, 'out')).toBe(125);
  });
});

describe('readZoom', () => {
  it('keeps a good percent and falls back to 100 % for anything else', () => {
    expect(readZoom(150)).toBe(150);
    expect(readZoom(49)).toBe(100);
    expect(readZoom(301)).toBe(100);
    expect(readZoom('150')).toBe(100);
    expect(readZoom(Number.NaN)).toBe(100);
    expect(readZoom(150.5)).toBe(100);
    expect(readZoom(undefined)).toBe(100);
  });

  it('is kept in the settings, and a bad value there is the default', () => {
    expect(parseSettings({ zoom: 175 }).zoom).toBe(175);
    expect(parseSettings({ zoom: 'big' }).zoom).toBe(100);
    expect(parseSettings(undefined).zoom).toBe(100);
  });
});

describe('wheelPace', () => {
  it('lets one step through per gap, so a notch heard twice is one step', () => {
    let at = 1000;
    const pace = wheelPace(120, () => at);
    expect(pace()).toBe(true);
    expect(pace()).toBe(false);
    at += 119;
    expect(pace()).toBe(false);
    at += 1;
    expect(pace()).toBe(true);
  });
});

describe('zoomKey', () => {
  it('knows Ctrl with plus, equals, minus and zero, the numeric pad’s too', () => {
    expect(zoomKey(key({ key: '+', code: 'Equal' }), false)).toBe('in');
    expect(zoomKey(key({ key: '=', code: 'Equal' }), false)).toBe('in');
    expect(zoomKey(key({ key: '+', code: 'NumpadAdd' }), false)).toBe('in');
    expect(zoomKey(key({ key: '-', code: 'Minus' }), false)).toBe('out');
    expect(zoomKey(key({ key: '-', code: 'NumpadSubtract' }), false)).toBe('out');
    expect(zoomKey(key({ key: '0', code: 'Digit0' }), false)).toBe('reset');
    expect(zoomKey(key({ key: '0', code: 'Numpad0' }), false)).toBe('reset');
    // A layout where + is its own key (Spanish): the character says it, not the position.
    expect(zoomKey(key({ key: '+', code: 'BracketRight' }), false)).toBe('in');
    // Num Lock off: the pad sends its own names.
    expect(zoomKey(key({ key: 'Insert', code: 'Numpad0' }), false)).toBe('reset');
  });

  it('uses Cmd on a Mac and Ctrl elsewhere, never both missing or Alt held', () => {
    expect(zoomKey(key({ control: false, meta: true, key: '+' }), true)).toBe('in');
    expect(zoomKey(key({ control: true, meta: false, key: '+' }), true)).toBeUndefined();
    expect(zoomKey(key({ control: false, meta: true, key: '+' }), false)).toBeUndefined();
    expect(zoomKey(key({ control: false, key: '+' }), false)).toBeUndefined();
    expect(zoomKey(key({ alt: true, key: '+' }), false)).toBeUndefined();
  });

  it('leaves other keys and key releases alone', () => {
    expect(zoomKey(key({ key: 'c', code: 'KeyC' }), false)).toBeUndefined();
    expect(zoomKey(key({ key: '1', code: 'Digit1' }), false)).toBeUndefined();
    expect(zoomKey(key({ type: 'keyUp', key: '+' }), false)).toBeUndefined();
  });
});
