// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import type { Evidence } from '../../../types.ts';
import type { Kind, ReviewItem } from '../model.ts';
import { shownIn } from './shown.ts';

const file = (id: number) => ({ id, filename: `home-${id}.png` }) as Evidence;
const item = (kind: Kind, sizes: number[] = [7]): ReviewItem => ({
  key: 'k',
  kind,
  title: 't',
  after: file(sizes[0] as number),
  change: 'new',
  round: 1,
  ...(kind === 'picture'
    ? { pairs: sizes.map((id) => ({ after: file(id), how: 'none' as const })) }
    : {}),
});
const urlOf = (e: Evidence) => `/f/${e.id}`;

function view(html: string): HTMLElement {
  const el = document.createElement('section');
  el.innerHTML = html;
  for (const img of el.querySelectorAll('img')) {
    const drawn = !img.hasAttribute('data-pending');
    Object.defineProperty(img, 'complete', { value: drawn });
    Object.defineProperty(img, 'naturalWidth', { value: drawn ? 100 : 0 });
  }
  return el;
}
const layer = (id: number, extra = '', opacity = 1) =>
  `<div class="vw-layer" style="opacity: ${opacity}"><img class="vw-img" src="/f/${id}" ${extra}></div>`;

afterEach(() => {
  document.body.innerHTML = '';
});

describe('what of a file the person has in front of them', () => {
  it('counts a capture of several sizes by the sizes drawn', () => {
    const sizes = item('picture', [7, 8, 9]);
    expect(shownIn(view(layer(7) + layer(8, 'data-pending')), sizes, urlOf)).toEqual([7]);
    // The other round's picture, or one faded out under it, is not this one.
    expect(shownIn(view(layer(5) + layer(8, '', 0)), sizes, urlOf)).toEqual([]);
  });

  it('counts nothing while a view waits or says it failed', () => {
    for (const html of [
      '<p class="rv-wait">Abriendo…</p>',
      '<div class="vw-wait" role="status">Abriendo…</div><p>text</p>',
      '<p role="alert">No se pudo abrir</p><p>text</p>',
      '',
    ]) {
      expect(shownIn(view(html), item('code'), urlOf), html).toEqual([]);
    }
    expect(shownIn(view('<pre>+ a line</pre>'), item('code'), urlOf)).toEqual([7]);
  });

  it('takes a recording’s or a PDF’s own word for it', () => {
    for (const kind of ['video', 'pdf'] as const) {
      expect(shownIn(view('<div>loading</div>'), item(kind), urlOf)).toEqual([]);
      expect(shownIn(view('<div data-shown="false">x</div>'), item(kind), urlOf)).toEqual([]);
      expect(shownIn(view('<div data-shown="true">x</div>'), item(kind), urlOf)).toEqual([7]);
    }
  });
});
