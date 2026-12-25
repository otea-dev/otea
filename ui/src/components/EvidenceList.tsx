import type { ReactNode } from 'react';
import { t } from '../i18n/i18n.ts';
import type { Evidence } from '../types.ts';
import { EvidenceViewer } from './evidence/EvidenceViewer.tsx';
import { freedWords, isFreed } from './evidence/Freed.tsx';
import { OpenFile } from './evidence/ImageViews.tsx';
import { READ_AT } from './evidence/reader-pick.ts';

type EvidenceListProps = {
  evidence: Evidence[];
  canWrite: boolean;
  // What may be done with a file, under it.
  act?: (file: Evidence) => ReactNode;
};

// On the item's page a picture is a button to the reader, which shows it whole.
const readWhole = (file: Evidence) =>
  window.dispatchEvent(new CustomEvent(READ_AT, { detail: { evidence: file.id } }));

// The files attached as proof, oldest first, each read in the viewer for its kind (an image shown,
// a recording or a voice note played, a diff or a log as lines, a document formatted). The server
// hands files only to a signed-in browser, so a read-only one lists their names and kinds.
export function EvidenceList({ evidence, canWrite, act }: EvidenceListProps) {
  return (
    <OpenFile.Provider value={readWhole}>
      <ul className="evidence">
        {evidence.map((entry) =>
          canWrite ? (
            <li key={entry.id} className="evidence-entry evidence-file" data-ev-ids={entry.id}>
              <EvidenceViewer evidence={entry} />
              {act?.(entry)}
            </li>
          ) : (
            <li key={entry.id} className="evidence-entry" data-ev-ids={entry.id}>
              <div className="evidence-text">
                <span className="t-cap">{t(`evidence.kind.${entry.kind}`)}</span>
                <span className="evidence-name">{entry.filename}</span>
                {entry.caption ? <span className="t-small">{entry.caption}</span> : null}
                {isFreed(entry) ? <span className="t-small">{freedWords(entry)}</span> : null}
              </div>
            </li>
          ),
        )}
      </ul>
    </OpenFile.Provider>
  );
}
