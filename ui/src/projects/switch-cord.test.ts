// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { isProjectSwitch, onLeaving } from './switch-cord.ts';

// The cord crosses the screen when the page you go to is another project's, and at no other load.

const at = (path: string) => `http://localhost:4400${path}`;

describe('leaving a page', () => {
  it('is a change of project only between two projects', () => {
    expect(isProjectSwitch(at('/p/shop/#/'), at('/p/blog/#/hablar'))).toBe(true);
    expect(isProjectSwitch(at('/p/shop/#/'), at('/p/shop/#/hablar'))).toBe(false);
    expect(isProjectSwitch(at('/p/shop/'), at('/pair'))).toBe(false);
    expect(isProjectSwitch(at('/'), at('/p/shop/'))).toBe(false);
    expect(isProjectSwitch(at('/p/shop/'), undefined)).toBe(false);
  });

  it('keeps the transition for another project and skips it for any other load', () => {
    const skip = vi.fn();
    const leave = (url: string) =>
      onLeaving(
        { viewTransition: { skipTransition: skip }, activation: { entry: { url } } },
        at('/p/shop/'),
      );
    leave(at('/p/blog/'));
    expect(skip).not.toHaveBeenCalled();
    leave(at('/p/shop/#/hablar'));
    expect(skip).toHaveBeenCalledTimes(1);
  });
});
