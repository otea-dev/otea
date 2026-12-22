// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { inkPublished } from './publish-motion.ts';

// The route of a board just published is inked from end to end, once.

let asked: { el: Element; kf: Keyframe[] }[] = [];
beforeEach(() => {
  asked = [];
  vi.spyOn(Element.prototype, 'animate').mockImplementation(function (this: Element, kf) {
    asked.push({ el: this, kf: kf as Keyframe[] });
    return { cancel: () => {}, finished: new Promise(() => undefined) } as unknown as Animation;
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
  document.body.innerHTML = '';
});

function editor() {
  document.body.innerHTML = `
    <div class="se"><div class="se-nameline"><input class="se-bigname" value="Cambios" /></div>
    <svg class="se-route"><path data-ink="" />
      <g class="se-stop" data-key="a"><circle r="5" /></g>
      <g class="se-stop" data-key="b"><circle r="5" /></g>
    </svg></div>`;
  return document.querySelector<HTMLElement>('.se') as HTMLElement;
}
const inked = () => asked.filter((a) => a.kf.some((k) => 'strokeDashoffset' in k));

describe('publishing a board', () => {
  it('inks its route, lights its steps and underlines its name', () => {
    inkPublished(editor());
    expect(inked().map((a) => a.el.tagName)).toEqual(['path']);
    expect(document.querySelectorAll('.o-node-ring')).toHaveLength(2);
    expect(document.querySelectorAll('.o-underline')).toHaveLength(1);
  });

  it('published twice in a row, draws it once', () => {
    const root = editor();
    inkPublished(root);
    inkPublished(root);
    expect(document.querySelectorAll('.o-node-ring')).toHaveLength(2);
    expect(document.querySelectorAll('.o-underline')).toHaveLength(1);
  });

  it('only lights the route with motion reduced', () => {
    localStorage.setItem('otea.motion', 'reduced');
    inkPublished(editor());
    expect(inked()).toEqual([]);
    expect(document.querySelectorAll('.o-node-ring, .o-underline')).toHaveLength(0);
    expect(asked.map((a) => a.el.getAttribute('class'))).toEqual(['se-route']);
  });
});
