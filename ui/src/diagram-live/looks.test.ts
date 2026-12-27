import { describe, expect, it } from 'vitest';
import {
  DEFAULT_STYLE,
  dressArrow,
  dressBox,
  lookChanges,
  lookOn,
  NO_LOOKS,
  wearingPictures,
  withLook,
} from './looks.ts';

const asked = { kind: 'service', color: 'rose', shape: 'note' } as const;

describe('who decides how a box looks', () => {
  it('takes the person over the file and the file over the kind', () => {
    expect(dressBox(asked, undefined, DEFAULT_STYLE)).toMatchObject({ hue: 'rose', shape: 'note' });
    expect(dressBox(asked, { color: 'teal', shape: 'pill' }, DEFAULT_STYLE)).toMatchObject({
      hue: 'teal',
      shape: 'pill',
    });
    expect(dressBox(asked, { color: 'none' }, DEFAULT_STYLE).hue).toBeUndefined();
  });

  it('keeps what the person chose for one box under a plainer whole style', () => {
    const plain = { colour: false, kinds: false, icons: false };
    expect(dressBox(asked, undefined, plain)).toMatchObject({
      hue: undefined,
      shape: 'rounded',
      icon: undefined,
    });
    expect(dressBox(asked, { color: 'amber', shape: 'diamond', icon: 'lock' }, plain)).toEqual({
      hue: 'amber',
      shape: 'diamond',
      icon: 'lock',
    });
  });

  // The order of voices, each heard only where the ones before are silent: the box > the style of
  // this diagram > the file > the usual liking > the kind. `store` is a kind with a hue of its own.
  const whole = (colour: boolean) => ({ colour, kinds: true, icons: true });
  it.each([
    // mine, this diagram's, file, liking -> drawn
    ['teal', whole(false), 'rose', 'sober', 'teal'],
    ['none', whole(true), 'rose', 'colour', undefined],
    [undefined, whole(false), 'rose', 'colour', undefined],
    [undefined, whole(true), 'rose', 'sober', 'rose'],
    [undefined, whole(true), undefined, 'sober', 'teal'],
    [undefined, undefined, 'rose', 'sober', 'rose'],
    [undefined, undefined, 'rose', 'colour', 'rose'],
    [undefined, undefined, undefined, 'sober', undefined],
    [undefined, undefined, undefined, 'colour', 'teal'],
    [undefined, undefined, undefined, 'agent', 'teal'],
  ] as const)('box %s, diagram %o, file %s, liking %s: %s', (mine, own, file, liking, drawn) => {
    const box = { kind: 'store', ...(file ? { color: file } : {}) };
    const chosen = mine ? { color: mine } : undefined;

    expect(dressBox(box, chosen, own, liking).hue).toBe(drawn);
  });

  it('wears the person’s picture in place of the file’s, or none, on those boxes alone', () => {
    const view = { nodes: [{ id: 'a', picture: 1 }, { id: 'b', picture: 2 }, { id: 'c' }] };

    const worn = wearingPictures(view, { a: { picture: 'none' }, c: { picture: 7 } });

    expect(worn.nodes).toEqual([{ id: 'a' }, { id: 'b', picture: 2 }, { id: 'c', picture: 7 }]);
  });

  it('draws an arrow as the person says, else as the file, else as its style', () => {
    const edge = { id: 'a', from: 'x', to: 'y', style: 'async' as const };
    expect(dressArrow(edge, undefined, DEFAULT_STYLE).line).toBe('dashed');
    expect(dressArrow(edge, { line: 'dotted', width: 'thick' }, DEFAULT_STYLE)).toMatchObject({
      line: 'dotted',
      thick: true,
    });
  });

  it('tells the server only what differs, with null for what was taken back', () => {
    const from = {
      boxes: { pay: { color: 'teal' as const }, cart: { icon: 'lock' as const } },
      arrows: { e1: { line: 'dashed' as const } },
      style: { colour: false, kinds: true, icons: true },
    };
    const to = {
      boxes: { pay: { color: 'rose' as const }, cart: { icon: 'lock' as const } },
      arrows: {},
    };

    expect(lookChanges(from, to)).toEqual({
      boxes: { pay: { color: 'rose' } },
      arrows: { e1: null },
      style: null,
    });
    expect(lookChanges(to, to)).toEqual({});
  });

  it('keeps a choice for a box whose id is a name every object has', () => {
    const boxes = withLook({}, ['__proto__'], { color: 'teal' });

    expect(Object.hasOwn(boxes, '__proto__')).toBe(true);
    expect(lookChanges(NO_LOOKS, { boxes, arrows: {} }).boxes).toBeDefined();
    expect(lookOn(boxes, '__proto__')).toEqual({ color: 'teal' });
    expect(lookOn({}, '__proto__')).toBeUndefined();
    expect(lookOn({}, 'constructor')).toBeUndefined();
    expect(withLook(boxes, ['__proto__'], { color: undefined })).toEqual({});
  });

  it('forgets a choice that is taken back', () => {
    const changed = withLook({ pay: { color: 'teal', icon: 'lock' } }, ['pay'], {
      color: undefined,
    });
    expect(changed).toEqual({ pay: { icon: 'lock' } });
    expect(withLook(changed, ['pay'], { icon: undefined })).toEqual({});
  });
});

describe('the icon of a plain box', () => {
  it('is drawn only where one was asked for, by the file or by the person', () => {
    expect(dressBox({}, undefined, DEFAULT_STYLE).icon).toBeUndefined();
    expect(dressBox({ kind: 'Algo para sumar' }, undefined, DEFAULT_STYLE).icon).toBeUndefined();
    expect(dressBox({ icon: 'lock' }, undefined, DEFAULT_STYLE).icon).toBe('lock');
    expect(dressBox({}, { icon: 'bell' }, DEFAULT_STYLE).icon).toBe('bell');
    expect(dressBox({ kind: 'store' }, undefined, DEFAULT_STYLE).icon).toBe('database');
  });
});
