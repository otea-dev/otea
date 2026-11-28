import { useEffect } from 'react';
import { hashOf } from '../../selection.ts';
import { askForSection } from './focus-section.ts';
import { TocaView } from './TocaView.tsx';

// Atasco has no page of its own any more: it is a section of Te toca. An address that still names it
// (a push notice, a bookmark) is taken to Te toca, replacing its entry in the history, and the
// section is brought into view once the lanes have drawn.
export function AtascoRedirect({ item }: { item?: string | undefined }) {
  useEffect(() => {
    askForSection('sec:atasco');
    window.location.replace(hashOf({ view: 'toca', ...(item ? { item } : {}) }));
  }, [item]);
  return <TocaView />;
}
