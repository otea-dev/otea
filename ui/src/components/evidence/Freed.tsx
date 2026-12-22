import { language, t } from '../../i18n/i18n.ts';
import { sizeLabel } from '../../projects.ts';
import type { Evidence } from '../../types.ts';

// A file freed to save disk space (src/app/disk.ts): its entry stands, the file is gone. Wherever a
// file would be drawn, this says so and when, and keeps what is known of it: never a broken picture.

export const isFreed = (entry: Pick<Evidence, 'freedAt'>): boolean => entry.freedAt !== undefined;

export function dayOf(iso: string): string {
  return new Date(iso).toLocaleDateString(language(), {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

export const freedWords = (entry: Pick<Evidence, 'freedAt'>): string =>
  t('evidence.freed', { date: dayOf(entry.freedAt ?? '') });

export function Freed({ evidence }: { evidence: Evidence }) {
  return (
    <div className="ev-freed well" data-ev-ids={evidence.id}>
      <span className="ev-freed-name">{evidence.filename}</span>
      <span className="ev-freed-said">{freedWords(evidence)}</span>
      <span className="t-cap">
        {t('evidence.freedMeta', {
          size: sizeLabel(evidence.size),
          date: dayOf(evidence.createdAt),
        })}
      </span>
      {evidence.caption ? <span className="t-small">{evidence.caption}</span> : null}
    </div>
  );
}
