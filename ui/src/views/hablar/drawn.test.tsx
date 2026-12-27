// @vitest-environment happy-dom
import { act } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { setLanguage } from '../../i18n/i18n.ts';
import { type Mounted, mount, press, settle } from '../../test-dom.tsx';
import { Answer } from './Answer.tsx';

// A drawing in the assistant's reply: Otea's own canvas where Otea reads the block, the Mermaid
// library for the Mermaid it does not, and the source with a plain line where nothing can draw it.

const library: string[] = [];
vi.mock('./diagram.ts', async (original) => ({
  ...(await original<typeof import('./diagram.ts')>()),
  look: () => '',
  watchLook: () => () => undefined,
  drawnAlready: (code: string) =>
    library.includes(code) && !code.includes('broken') ? '<svg data-library></svg>' : undefined,
  drawDiagram: (code: string) => {
    library.push(code);
    return code.includes('broken')
      ? Promise.reject(new Error('unreadable'))
      : Promise.resolve('<svg data-library></svg>');
  },
}));
vi.mock('../../app/context.tsx', async (original) => {
  const known = new Set<string>();
  return {
    ...(await original<typeof import('../../app/context.tsx')>()),
    useAppPick: (pick: (app: unknown) => unknown) => pick({ openItem: () => undefined }),
    useKnownItems: () => known,
  };
});

let page: Mounted | undefined;
beforeEach(() => {
  setLanguage('es');
  library.length = 0;
  vi.stubGlobal('IntersectionObserver', undefined);
});
afterEach(() => {
  page?.unmount();
  page = undefined;
  vi.unstubAllGlobals();
  setLanguage('en');
});

const fence = (lang: string, code: string) => `Mira:\n\n\`\`\`${lang}\n${code}\n\`\`\`\n`;
const flow = (extra: object = {}) =>
  JSON.stringify({
    format: 1,
    title: 'Entrar',
    view: 'flow',
    nodes: [
      { id: 'a', label: 'Escribes la clave', ...extra },
      { id: 'b', label: 'Se comprueba' },
    ],
    edges: [{ id: 'ab', from: 'a', to: 'b' }],
  });

// The canvas is a chunk of its own: wait for what is expected rather than for a time.
async function until(check: () => boolean) {
  const limit = Date.now() + 5000;
  while (!check() && Date.now() < limit) {
    await act(() => new Promise((resolve) => setTimeout(resolve, 10)));
  }
  await settle();
}

const draw = async (text: string, check: () => boolean) => {
  page = mount(<Answer text={text} />);
  await until(check);
  return page.root;
};
const boxes = () => [...(page?.root.querySelectorAll('.dl-box') ?? [])].map((b) => b.textContent);
const unread = () => page?.root.querySelector('.hb-unread')?.textContent ?? '';

describe('a drawing in a reply', { timeout: 40_000 }, () => {
  // The canvas chunk is transformed once, outside the first test's time.
  beforeAll(() => import('../../diagram-live/Said.tsx'), 60_000);
  it('draws a diagram block with its boxes and opens it large', async () => {
    const root = await draw(fence('diagram', flow()), () => boxes().length === 2);
    expect(boxes().join(' ')).toContain('Escribes la clave');
    expect(root.textContent).not.toContain('"nodes"');
    const open = root.querySelector<HTMLButtonElement>('.hb-drawn-open');
    expect(open?.getAttribute('aria-label')).toBe('Abrir en grande el diagrama: Entrar');
    await press(open);
    await until(() => !!document.querySelector('.dg-dialog .dl-box'));
    const dialog = document.querySelector('.dg-dialog');
    expect(dialog?.querySelector('input[type="search"]')).not.toBeNull();
    // Nothing is reviewed there: no note, proposal or approval.
    expect(dialog?.querySelector('textarea')).toBeNull();
  });

  it('draws the Mermaid Otea reads with its own canvas, not the library', async () => {
    await draw(fence('mermaid', 'flowchart LR\n  a[Uno] --> b[Dos]'), () => boxes().length === 2);
    expect(boxes().join(' ')).toContain('Dos');
    expect(library).toEqual([]);
  });

  it('leaves any other Mermaid to the library', async () => {
    const root = await draw(
      fence('mermaid', 'pie\n  "a": 1'),
      () => !!page?.root.querySelector('.hb-diagram'),
    );
    expect(library).toEqual(['pie\n  "a": 1']);
    expect(root.querySelector('.hb-drawn')).toBeNull();
  });

  it('shows the source and says so for a block nothing can draw', async () => {
    await draw(fence('diagram', '{ "view": "flow", "nodes": ['), () => unread() !== '');
    expect(unread()).toContain('"view": "flow"');
    expect(unread()).toContain('No se pudo dibujar');
    page?.unmount();
    await draw(fence('mermaid', 'pie broken'), () => unread() !== '');
    expect(unread()).toContain('pie broken');
  });

  it('says it is drawing while the block is still being written', () => {
    page = mount(<Answer text={'```diagram\n{ "view": "flow",'} writing />);
    expect(page.root.textContent).toContain('Dibujando');
    expect(page.root.textContent).not.toContain('No se pudo');
    expect(page.root.textContent).not.toContain('"view"');
  });

  it('asks the project for a box’s picture, and nothing outside it', async () => {
    const nodes = [
      { id: 'a', label: 'Dentro', image: 'shots/a.png' },
      { id: 'b', label: 'Fuera', image: 'https://example.com/b.png' },
    ];
    const root = await draw(
      fence(
        'diagram',
        JSON.stringify({ format: 1, nodes, edges: [{ id: 'ab', from: 'a', to: 'b' }] }),
      ),
      () => boxes().length === 2,
    );
    const asked = [...root.querySelectorAll('img')].map((img) => img.getAttribute('src'));
    expect(asked).toHaveLength(1);
    expect(asked[0]).toContain('/api/assistant/picture?path=shots%2Fa.png');
    expect(root.innerHTML).not.toContain('example.com');
    expect(boxes().join(' ')).toContain('Fuera');
  });

  it('holds the room of a drawing far from the screen, and draws it there once it is near', async () => {
    const seen: ((entries: { isIntersecting: boolean }[]) => void)[] = [];
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(tell: (typeof seen)[number]) {
          seen.push(tell);
        }
        observe() {}
        disconnect() {}
      },
    );
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(340);
    const stage = () => page?.root.querySelector<HTMLElement>('.dl-still-stage');
    page = mount(<Answer text={fence('diagram', flow())} />);
    await until(() => !!stage()?.style.height);
    const held = stage()?.style.height;
    expect(Number.parseFloat(held ?? '')).toBeGreaterThan(100);
    expect(boxes()).toEqual([]);
    act(() => {
      for (const tell of seen) tell([{ isIntersecting: true }]);
    });
    await until(() => boxes().length === 2);
    expect(stage()?.style.height).toBe(held);
    vi.restoreAllMocks();
  });

  it('says how to see the whole of a drawing that does not fit a narrow message', async () => {
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(180);
    const root = await draw(fence('diagram', flow()), () => boxes().length === 2);
    const more = root.querySelector<HTMLElement>('.dl-more');
    expect(more?.textContent).toBe('Aquí se ve una parte: tócalo para verlo completo');
    // Shown from its start at a size that reads, never shrunk into the message.
    const width = root.querySelector<HTMLElement>('.dl-still-stage')?.style.width ?? '';
    expect(Number.parseFloat(width)).toBeGreaterThan(180);
    vi.restoreAllMocks();
  });
});
