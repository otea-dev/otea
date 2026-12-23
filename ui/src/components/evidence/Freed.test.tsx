import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import { setLanguage } from '../../i18n/i18n.ts';
import type { Evidence, LayoutEntry } from '../../types.ts';
import { EvidenceList } from '../EvidenceList.tsx';
import { type ReviewApi, ReviewContext } from '../review/context.tsx';
import { ItemBody } from '../review/ItemBody.tsx';
import type { ReviewItem } from '../review/model.ts';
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

  it('says how long the trash keeps it, and only the first once it is deleted', () => {
    setLanguage('es');
    const waiting = { ...freed, trashDaysLeft: 4 };
    const html = renderToStaticMarkup(<EvidenceList evidence={[waiting]} canWrite />);
    expect(html).toContain('Archivo liberado el 3 may 2026; se borra tras 4 días de uso');
    expect(html).toContain('en la papelera hasta entonces');
    const gone = renderToStaticMarkup(<EvidenceList evidence={[freed]} canWrite />);
    expect(gone).not.toContain('se borra');
  });

  it('says a file that is not the one handed in the same way, never drawing it', () => {
    setLanguage('es');
    const changed: Evidence = { ...freed, changed: true };
    delete changed.freedAt;
    const entry = { id: 'shots', module: 'images', variant: 'gallery' } as LayoutEntry;
    const html = renderToStaticMarkup(
      <EvidenceModule entry={entry} evidence={[changed]} canWrite onRead={() => undefined} />,
    );
    expect(html).toContain('Este no es el archivo que se entregó');
    expect(html).not.toContain('liberado');
    expect(html).not.toContain('<img');
  });

  it('is said in the review reader with one full stop before the round it is of', () => {
    setLanguage('es');
    const changed: Evidence = { ...freed, changed: true };
    delete changed.freedAt;
    const item = { after: changed, round: 2 } as unknown as ReviewItem;
    // The notice asks the review nothing.
    const html = renderToStaticMarkup(
      <ReviewContext.Provider value={{} as ReviewApi}>
        <ItemBody item={item} compact={false} />
      </ReviewContext.Provider>,
    );
    expect(html).toContain('pide el archivo otra vez. De la ronda 2.');
  });

  it('says it in the list of files, signed in or not', () => {
    for (const canWrite of [true, false]) {
      const html = renderToStaticMarkup(<EvidenceList evidence={[freed]} canWrite={canWrite} />);
      expect(html).toContain('File freed on May 3, 2026');
      expect(html).not.toContain('<img');
    }
  });
});
