import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import { setLanguage } from '../../i18n/i18n.ts';
import type { Evidence, LayoutEntry } from '../../types.ts';
import { EvidenceList } from '../EvidenceList.tsx';
import { EvidenceModule } from './EvidenceModule.tsx';

afterEach(() => setLanguage('en'));

// A file freed to save disk space says so, with when, wherever it was drawn: never a picture that
// does not load.
const freed: Evidence = {
  id: 7,
  itemId: 'CAM-5',
  role: 'single',
  module: 'shots',
  kind: 'image',
  filename: 'shot.png',
  contentType: 'image/png',
  size: 2048,
  sha256: 'a'.repeat(64),
  caption: null,
  createdAt: '2026-01-02T12:00:00Z',
  actor: { kind: 'agent', name: 'quill' },
  channel: 'cli',
  freedAt: '2026-05-03T12:00:00Z',
};

describe('a freed file on the item page', () => {
  it.each(['gallery', 'compare', undefined])('says it was freed, in a %s of images', (variant) => {
    setLanguage('es');
    const entry = { id: 'shots', module: 'images', variant } as LayoutEntry;
    const html = renderToStaticMarkup(
      <EvidenceModule entry={entry} evidence={[freed]} canWrite onRead={() => undefined} />,
    );
    expect(html).toContain('shot.png');
    expect(html).toContain('Archivo liberado el 3 may 2026');
    expect(html).not.toContain('<img');
    // Nothing of it is left to open in the reader.
    expect(html).not.toContain('ev-read');
  });

  it('says until when the trash keeps it, and only the first once it is deleted', () => {
    setLanguage('es');
    const waiting = { ...freed, deletesAt: '2026-05-10T12:00:00Z' };
    const html = renderToStaticMarkup(<EvidenceList evidence={[waiting]} canWrite />);
    expect(html).toContain('Archivo liberado el 3 may 2026; se borra el 10 may 2026');
    expect(html).toContain('en la papelera hasta entonces');
    const gone = renderToStaticMarkup(<EvidenceList evidence={[freed]} canWrite />);
    expect(gone).not.toContain('se borra');
  });

  it('says it in the list of files, signed in or not', () => {
    for (const canWrite of [true, false]) {
      const html = renderToStaticMarkup(<EvidenceList evidence={[freed]} canWrite={canWrite} />);
      expect(html).toContain('File freed on May 3, 2026');
      expect(html).not.toContain('<img');
    }
  });
});
