// @vitest-environment happy-dom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mount } from '../../test-dom.tsx';
import { Camera } from './camera.ts';
import { Stage } from './Stage.tsx';

// Where a phone has not drawn a tile of a big picture yet, a small copy of it shows from under it.
describe('the copy under a picture', () => {
  const close = vi.fn();
  const transfer = vi.fn();
  const make = vi.fn(async (_: Blob, size: ImageBitmapOptions) => ({
    width: size.resizeWidth,
    height: size.resizeHeight,
    close,
  }));
  let natural = { w: 4000, h: 3000 };
  let alpha = 255;

  beforeEach(() => {
    natural = { w: 4000, h: 3000 };
    alpha = 255;
    vi.clearAllMocks();
    vi.stubGlobal('createImageBitmap', make);
    vi.stubGlobal('fetch', async () => new Response('file'));
    const image = HTMLImageElement.prototype;
    Object.defineProperty(image, 'decode', { configurable: true, value: async () => {} });
    vi.spyOn(image, 'naturalWidth', 'get').mockImplementation(() => natural.w);
    vi.spyOn(image, 'naturalHeight', 'get').mockImplementation(() => natural.h);
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(((kind: string) =>
      kind === '2d'
        ? { drawImage: () => {}, getImageData: () => ({ data: [0, 0, 0, alpha] }) }
        : { transferFromImageBitmap: transfer }) as never);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const show = async () => {
    const m = mount(
      <Stage
        camera={new Camera()}
        panes={[{ key: 'p', layers: [{ key: 'a', src: 'a.png', alt: '', w: 4000, h: 3000 }] }]}
        inset={{ top: 0, right: 0, bottom: 0, left: 0 }}
        content={{ w: 4000, h: 3000 }}
        touchSwipe={false}
      />,
    );
    await act(() => new Promise((done) => setTimeout(done, 20)));
    const copies = m.root.querySelectorAll<HTMLCanvasElement>('.vw-under');
    return { m, copies };
  };

  it('is drawn small, once, before its picture and only there', async () => {
    const { m, copies } = await show();
    const [copy] = copies;
    expect(copies).toHaveLength(1);
    expect(copy?.nextElementSibling?.tagName).toBe('IMG');
    expect(copy?.getAttribute('aria-hidden')).toBe('true');
    expect([copy?.width, copy?.height]).toEqual([1024, 768]);
    expect(make).toHaveBeenCalledTimes(1);
    expect(transfer).toHaveBeenCalledTimes(1);
    expect(close).toHaveBeenCalledTimes(1);
    m.unmount();
  });

  it('is not made for a small picture', async () => {
    natural = { w: 900, h: 600 };
    const { m, copies } = await show();
    expect(make).not.toHaveBeenCalled();
    expect(copies[0]?.width).toBe(0);
    m.unmount();
  });

  it('is left out under a see-through picture, where it would show', async () => {
    alpha = 128;
    const { m, copies } = await show();
    expect(transfer).not.toHaveBeenCalled();
    expect(copies[0]?.width).toBe(0);
    expect(close).toHaveBeenCalledTimes(1);
    m.unmount();
  });
});

// A phone showed black squares while a picture was zoomed: whatever its layer is painted with must
// stay as it is until the hands are still, and only then follow the new scale.
describe('a picture under the hands', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it('is not painted again until it is still, while its pins keep their size at every step', () => {
    const camera = new Camera();
    const inset = { top: 0, right: 0, bottom: 0, left: 0 };
    camera.setContent({ w: 1000, h: 1000 });
    camera.setView({ w: 400, h: 400 }, inset);
    const layer = { key: 'a', src: 'a.png', alt: '', w: 1000, h: 1000 };
    const m = mount(
      <Stage
        camera={camera}
        panes={[{ key: 'p', layers: [layer] }]}
        inset={inset}
        content={{ w: 1000, h: 1000 }}
        touchSwipe={false}
      />,
    );
    const [picture, pins] = m.root.querySelectorAll<HTMLElement>('.vw-world');
    if (!picture || !pins) throw new Error('no picture');
    const painted = (el: HTMLElement) => [el.style.getPropertyValue('--inv'), el.dataset.px];
    const before = painted(picture);
    const placed = picture.style.transform;

    act(() => camera.pinch(10, 200, 200, 0, 0));
    act(() => void vi.advanceTimersByTime(50));

    expect(picture.style.transform).not.toBe(placed);
    expect(painted(picture)).toEqual(before);
    expect(painted(pins)).not.toEqual(before);

    act(() => void vi.advanceTimersByTime(2000));

    expect(painted(picture)).toEqual(painted(pins));
    m.unmount();
  });
});
