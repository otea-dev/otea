import { describe, expect, it } from 'vitest';
import { DEFAULT_STYLE, dressArrow, dressBox, lookChanges, withLook } from './looks.ts';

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

  it('forgets a choice that is taken back', () => {
    const changed = withLook({ pay: { color: 'teal', icon: 'lock' } }, ['pay'], {
      color: undefined,
    });
    expect(changed).toEqual({ pay: { icon: 'lock' } });
    expect(withLook(changed, ['pay'], { icon: undefined })).toEqual({});
  });
});
