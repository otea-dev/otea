import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import { setLanguage } from '../../i18n/i18n.ts';
import type { Evidence } from '../../types.ts';
import { FileMeta } from './FileMeta.tsx';

afterEach(() => setLanguage('en'));

const diff = (caption: string | null): Evidence => ({
  id: 1,
  itemId: 'CAM-1',
  role: 'single',
  module: 'diff',
  kind: 'diff',
  filename: 'otea-branch-879ea8d.diff',
  contentType: 'text/x-diff',
  size: 10,
  sha256: '',
  caption,
  createdAt: '2026-01-01T00:00:00Z',
  actor: { kind: 'otea', name: 'otea' },
  channel: 'cli',
});

// D-1076af (n6): «as Otea computed it» stood under a diff on a desk in Spanish; Otea keeps the caption
// in English, the page says it in its language and leaves any other caption as it was written.
describe('the caption under Otea’s own diff', () => {
  const kept = 'git diff 6af07fc..879ea8d of main, as Otea computed it';

  it('is said in the language of the page', () => {
    setLanguage('es');
    expect(renderToStaticMarkup(<FileMeta evidence={diff(kept)} />)).toContain(
      'git diff 6af07fc..879ea8d de main, tal como lo calculó Otea',
    );
  });

  it('says Otea computed the same under a diff the agent attached, beside its caption', () => {
    setLanguage('es');
    const same = (caption: string) =>
      renderToStaticMarkup(
        <FileMeta
          evidence={{
            ...diff(caption),
            actor: { kind: 'agent', name: 'kit' },
            computed: { range: 'main...879ea8d', branch: 'cambio/x' },
          }}
        />,
      );
    const said = 'git diff main...879ea8d de cambio/x, tal como lo calculó Otea';
    expect(same('lo que cambié')).toContain('lo que cambié');
    expect(same('lo que cambié')).toContain(said);
    // The caption `handoff --commit` wrote says the same already: it is not said twice.
    const own = same('git diff main...cambio/x, as Otea computed it');
    expect(own).toContain(said);
    expect(own).not.toContain('as Otea computed it');
    // Any other words are whoever wrote them, though they end the same.
    expect(same('read it twice, as Otea computed it')).toContain(
      'read it twice, as Otea computed it',
    );
  });

  it('keeps an agent’s caption as the agent wrote it', () => {
    setLanguage('es');
    expect(renderToStaticMarkup(<FileMeta evidence={diff('the cart, at 390 px')} />)).toContain(
      'the cart, at 390 px',
    );
  });
});
