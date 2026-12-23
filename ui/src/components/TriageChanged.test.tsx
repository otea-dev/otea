import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import { setLanguage } from '../i18n/i18n.ts';
import type { Evidence } from '../types.ts';
import { Delivered, Figures } from './Triage.tsx';

afterEach(() => setLanguage('en'));

const changed = (id: number, kind: Evidence['kind'], filename: string): Evidence => ({
  id,
  itemId: 'PIE-3',
  role: 'single',
  module: null,
  kind,
  filename,
  contentType: kind === 'image' ? 'image/png' : 'text/x-diff',
  size: 40,
  sha256: 'x',
  caption: null,
  createdAt: '2026-01-01T00:00:00Z',
  actor: { kind: 'agent', name: 'quill' },
  channel: 'cli',
  changed: true,
});

// A changed file has nothing to draw: the card says so where it stands, never a broken picture that
// offers to try again, and never a diff that is simply not there.
describe('a changed file on a Triage card', () => {
  it('says so in the place of its picture', () => {
    const html = renderToStaticMarkup(
      <Figures shown={[changed(1, 'image', 'shot.png')]} blind={new Set()} />,
    );
    expect(html).toContain('not the file that was handed in');
    expect(html).not.toContain('<img');
  });

  it('says so in the place of its diff', () => {
    const html = renderToStaticMarkup(
      <Delivered
        round={{
          figures: [],
          fields: [],
          files: [changed(2, 'diff', 'run.diff')],
          gate: undefined,
          pending: false,
        }}
      />,
    );
    expect(html).toContain('not the file that was handed in');
  });
});
