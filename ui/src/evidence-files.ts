import { createContext, useCallback, useContext, useSyncExternalStore } from 'react';
import { evidenceFileUrl } from './api.ts';
import { drawnUrl, drawnVersion, watchDrawn } from './components/mark/drawn.ts';
import type { Evidence } from './types.ts';

// Where a piece of evidence's file loads from: the server's file of a stored item, unless a view
// says otherwise. Studio's preview draws sample items, whose files live beside their preset. A
// picture marked after it was stored loads from a copy with its numbers drawn (components/mark).
export type FileUrl = (
  evidence: Pick<Evidence, 'id' | 'filename'> & Partial<Pick<Evidence, 'marks'>>,
) => string;

export const EvidenceFiles = createContext<FileUrl>(({ id }) => evidenceFileUrl(id));

export function useFileUrl(): FileUrl {
  const stored = useContext(EvidenceFiles);
  const drawn = useSyncExternalStore(watchDrawn, drawnVersion, drawnVersion);
  // biome-ignore lint/correctness/useExhaustiveDependencies: another once a copy was drawn
  return useCallback((evidence) => drawnUrl(stored(evidence), evidence), [stored, drawn]);
}
