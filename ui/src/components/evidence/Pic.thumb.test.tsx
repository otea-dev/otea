// @vitest-environment happy-dom
import { act } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { type Mounted, mount } from '../../test-dom.tsx';
import { Thumb } from './Pic.tsx';

// A 24 px icon stretched over its 168 px box was a blur, and a 3200 x 300 capture cropped to it a
// flat rectangle: neither could be told apart.

let page: Mounted | undefined;
afterEach(() => {
  page?.unmount();
  page = undefined;
});

const marks = (width: number, height: number) => {
  page = mount(<Thumb src="/f" name="f.png" />);
  const img = page.root.querySelector('img') as HTMLImageElement;
  const size = (key: string, value: number) =>
    Object.defineProperty(img, key, { configurable: true, value });
  size('naturalWidth', width);
  size('naturalHeight', height);
  size('clientWidth', 168);
  size('clientHeight', 112);
  act(() => {
    img.dispatchEvent(new Event('load'));
  });
  const said = ['data-small', 'data-wide', 'data-tall'].filter((name) => img.hasAttribute(name));
  page.unmount();
  page = undefined;
  return said;
};

describe('a picture in a small box', () => {
  it('says when it is smaller than the box, or a very wide strip, and nothing of a screen', () => {
    expect(marks(24, 24)).toEqual(['data-small']);
    expect(marks(3200, 300)).toEqual(['data-wide']);
    expect(marks(1366, 768)).toEqual([]);
  });
});
