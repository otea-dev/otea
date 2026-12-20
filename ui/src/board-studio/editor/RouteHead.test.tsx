import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import { setLanguage } from '../../i18n/i18n.ts';
import { RouteHead } from './RouteHead.tsx';

afterEach(() => setLanguage('en'));

const html = (pair: boolean) => renderToStaticMarkup(<RouteHead id="r" pair={pair} />);

describe('the heading over the line of steps', () => {
  it('names the line and says a step can be pressed, in both languages', () => {
    for (const language of ['es', 'en'] as const) {
      setLanguage(language);
      const out = html(false);
      expect(out).toMatch(/<h2[^>]* id="r"[^>]*>[^<]+<\/h2>/);
      expect(out).toMatch(/<p[^>]*class="se-rhint"[^>]*>[^<]{20,}<\/p>/);
    }
  });

  it('says of a pair that the steps of either board can be pressed', () => {
    setLanguage('es');
    expect(html(true)).not.toBe(html(false));
  });
});
