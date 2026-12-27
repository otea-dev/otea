// @vitest-environment happy-dom
import { act, createRef, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StoryStep } from '../../../../src/core/diagram-forms.ts';
import { setLanguage } from '../../i18n/i18n.ts';
import { type Mounted, mount } from '../../test-dom.tsx';
import type { CanvasHandle } from '../DiagramCanvas.tsx';
import { StoryBar } from './StoryBar.tsx';
import { StoryLayer } from './StoryLayer.tsx';
import { useStory } from './useStory.ts';

const less = vi.hoisted(() => ({ motion: false }));
vi.mock('../../motion/reduced.ts', () => ({ reduced: () => less.motion }));

const edges = [{ id: 'e1', from: 'a', to: 'b' }];
const story: StoryStep[] = [
  { id: '1', say: 'You type it.', edges: ['e1'], carries: 'password' },
  { id: '2', say: 'It becomes a fingerprint.', nodes: ['b'], becomes: 'hash' },
];

const canvas = createRef<CanvasHandle>() as { current: CanvasHandle | null };
canvas.current = {
  boxRect: () => ({ x: 0, y: 0, w: 100, h: 40 }),
  whole: () => ({ x: 0, y: 0, w: 100, h: 40 }),
  show: () => true,
  keep: () => () => {},
} as unknown as CanvasHandle;

function Page({ steps }: { steps: StoryStep[] | undefined }) {
  const player = useStory(steps, edges, 'file');
  return (
    <div className="dl-root">
      <div className="dl-view">
        <div className="dl-world">
          {['a', 'b'].map((id) => (
            <div key={id} className="dl-box" data-id={id} />
          ))}
          {player.on ? (
            <StoryLayer story={player} canvas={canvas} form={undefined} drawing={0} />
          ) : null}
        </div>
      </div>
      <StoryBar story={player} />
    </div>
  );
}

// A place that stops playing the story, and plays it again.
function Room() {
  const [steps, setSteps] = useState<StoryStep[] | undefined>(story);
  return (
    <>
      <Page steps={steps} />
      <button type="button" onClick={() => setSteps(undefined)}>
        narrow
      </button>
      <button type="button" onClick={() => setSteps(story)}>
        wide
      </button>
    </>
  );
}

let page: Mounted;
let animate: ReturnType<typeof vi.fn>;

beforeEach(() => {
  setLanguage('es');
  less.motion = false;
  vi.useFakeTimers();
  animate = vi.fn(() => ({ pause() {}, play() {}, cancel() {}, playState: 'running' }));
  HTMLElement.prototype.animate = animate as unknown as HTMLElement['animate'];
});
afterEach(() => {
  page.unmount();
  vi.useRealTimers();
  Reflect.deleteProperty(document, 'visibilityState');
});

const open = (steps: StoryStep[] | undefined = story) => {
  page = mount(<Page steps={steps} />);
};
const wait = (ms: number) => act(() => vi.advanceTimersByTime(ms));
const named = (name: string) =>
  [...page.root.querySelectorAll('button')].find(
    (b) => b.textContent?.trim() === name || b.getAttribute('aria-label') === name,
  );
const press = (name: string) => {
  const button = named(name);
  if (!button) throw new Error(`no button ${name}`);
  act(() => button.click());
  wait(20);
};
const count = () => page.root.querySelector('.ds-count')?.textContent;
const chips = () => [...page.root.querySelectorAll('.ds-chip')].map((c) => c.textContent);
const said = () => page.root.querySelector('[role="status"]')?.textContent;

describe('the story player', () => {
  it('is not there on a drawing with no story', () => {
    open([]);
    expect(page.root.querySelector('button')).toBeNull();
    expect(page.root.querySelector('[role="status"]')).toBeNull();
  });

  it('does not start by itself', () => {
    open();
    wait(120_000);
    expect(named('Reproducir')).toBeDefined();
    expect(count()).toBeUndefined();
    expect(page.root.querySelector('[data-story]')).toBeNull();
  });

  it('stops at the end, and goes again only when asked', () => {
    open();
    press('Reproducir');
    expect(count()).toBe('Paso 1 de 2');
    wait(15_000);
    expect(count()).toBe('Paso 2 de 2');
    wait(120_000);
    expect(count()).toBe('Paso 2 de 2');
    press('Ver otra vez');
    expect(count()).toBe('Paso 1 de 2');
  });

  it('shows the same picture going back as it did going forward', () => {
    open();
    press('Reproducir');
    const first = [count(), said(), chips()];
    press('Paso siguiente');
    press('Paso anterior');
    expect([count(), said(), chips()]).toEqual(first);
    // Moving by hand leaves it standing.
    wait(60_000);
    expect(count()).toBe('Paso 1 de 2');
  });

  it('gives a step reached by hand its whole time, not what was left of the one before', () => {
    open([...story, { id: '3', say: 'It is kept.', nodes: ['a'] }]);
    press('Reproducir');
    let near = 0;
    // How long the first step stands.
    while (count() === 'Paso 1 de 3') {
      wait(100);
      near += 100;
    }
    press('Salir del recorrido');
    press('Reproducir');
    wait(near - 500);
    expect(count()).toBe('Paso 1 de 3');
    press('Paso siguiente');
    press('Seguir');
    wait(1_000);
    expect(count()).toBe('Paso 2 de 3');
  });

  it('is left when its place no longer plays it', () => {
    page = mount(<Room />);
    press('Reproducir');
    press('narrow');
    expect(page.root.querySelector('[data-told], [data-story]')).toBeNull();
    press('wide');
    expect(count()).toBeUndefined();
  });

  it('pauses when the page is hidden', () => {
    open();
    press('Reproducir');
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    wait(60_000);
    expect(count()).toBe('Paso 1 de 2');
    expect(named('Seguir')).toBeDefined();
  });

  it('with less motion, moves nothing and still shows before and after', () => {
    less.motion = true;
    open();
    press('Reproducir');
    press('Paso siguiente');
    expect(animate).not.toHaveBeenCalled();
    expect(chips()).toContain('passwordhash');
    expect(said()).toContain('password');
    expect(said()).toContain('hash');
  });

  // Its height places it over the box: the two-line height on one name covered the box's title.
  it('draws a change with no name before as a one-line label, the size it is placed by', () => {
    less.motion = true;
    open([{ id: '1', say: 'It is hashed.', nodes: ['b'], becomes: 'hash' }]);
    press('Reproducir');
    expect(chips()).toEqual(['hash']);
    expect(page.root.querySelector('.ds-chip')?.getAttribute('data-kind')).toBe('one');
  });

  it('leaves the drawing as it was', () => {
    open();
    press('Reproducir');
    expect(page.root.querySelector('[data-told]')).not.toBeNull();
    press('Salir del recorrido');
    expect(page.root.querySelector('[data-told], [data-story]')).toBeNull();
    expect(named('Reproducir')).toBe(document.activeElement);
  });
});
