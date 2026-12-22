import { vi } from 'vitest';

// Web Animations as far as what stays on an element: a `forwards` fill keeps its last frame on it
// after it ends, until the animation is cancelled. `finished` settles only when the test says so.

export function fakeAnimations() {
  const all: { el: Element; last: Keyframe | undefined; holds: boolean; cancelled: boolean }[] = [];
  const had = Object.getOwnPropertyDescriptor(Element.prototype, 'getAnimations');
  const animationsOf = new WeakMap<Element, Animation[]>();
  vi.spyOn(Element.prototype, 'animate').mockImplementation(function (this: Element, kf, options) {
    const fill = typeof options === 'object' ? options.fill : undefined;
    const one = {
      el: this as Element,
      last: (kf as Keyframe[]).at(-1),
      holds: fill === 'forwards' || fill === 'both',
      cancelled: false,
    };
    all.push(one);
    let drop: (why: Error) => void = () => undefined;
    const finished = new Promise<Animation>((_, reject) => {
      drop = reject;
    });
    finished.catch(() => undefined);
    const animation = {
      cancel: () => {
        one.cancelled = true;
        drop(new Error('cancelled'));
      },
      finished,
    } as unknown as Animation;
    animationsOf.set(this, [...(animationsOf.get(this) ?? []), animation]);
    return animation;
  });
  Object.defineProperty(Element.prototype, 'getAnimations', {
    configurable: true,
    value(this: Element) {
      return animationsOf.get(this) ?? [];
    },
  });
  return {
    // Something still holds it unseen, once every animation has run out.
    unseen: (el: Element | null) =>
      all.some((a) => a.el === el && a.holds && !a.cancelled && a.last?.opacity === 0),
    restore: () => {
      if (had) Object.defineProperty(Element.prototype, 'getAnimations', had);
      else Reflect.deleteProperty(Element.prototype, 'getAnimations');
    },
  };
}
