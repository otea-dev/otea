// @vitest-environment happy-dom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mount } from '../../test-dom.tsx';
import { Camera } from './camera.ts';
import { Stage } from './Stage.tsx';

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
