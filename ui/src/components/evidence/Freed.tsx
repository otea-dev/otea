import { useState } from 'react';
import { postRestore } from '../../api.ts';
import { useAppIfAny } from '../../app/context.tsx';
import { language, t } from '../../i18n/i18n.ts';
import { Button } from '../../kit/Button.tsx';
import { sizeLabel } from '../../projects.ts';
import type { Evidence } from '../../types.ts';
import { MarkNotes } from '../mark/MarkNotes.tsx';

// A file freed to save disk space (src/app/disk.ts): its entry stands, the file is away. Wherever a
// file would be drawn, this says so and when, and until when the trash keeps it, and keeps what is
// known of it: never a broken picture. The desk can bring it back while it waits there.
//
// A file whose stored bytes are no longer the ones handed in stands the same way, saying that:
// there is nothing to draw as the file.

export const isFreed = (entry: Pick<Evidence, 'freedAt' | 'changed'>): boolean =>
  entry.freedAt !== undefined || entry.changed === true;

export function dayOf(iso: string): string {
  return new Date(iso).toLocaleDateString(language(), {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

// While it waits in the trash, the days of use left and never a date: they only count while Otea
// looks.
export const freedWords = (
  entry: Pick<Evidence, 'freedAt' | 'trashDaysLeft' | 'changed'>,
): string => {
  if (entry.changed) return t('evidence.changed');
  const date = dayOf(entry.freedAt ?? '');
  const left = entry.trashDaysLeft;
  if (left === undefined) return t('evidence.freed', { date });
  return left === 0
    ? t('evidence.freedDue', { date })
    : t('evidence.freedTrash', { date, count: left });
};

export function Restore({ evidence }: { evidence: Evidence }) {
  const app = useAppIfAny();
  const [busy, setBusy] = useState(false);
  // What went wrong, or that another program holds the file (it comes back on its own).
  const [error, setError] = useState<string>();
  if (evidence.trashDaysLeft === undefined || !app?.session.canConfigure || app.phone) return null;
  return (
    <>
      <span>
        <Button
          size="sm"
          disabled={busy}
          onClick={() => {
            setBusy(true);
            setError(undefined);
            postRestore({ evidence: evidence.id }).then(
              ({ restored }) => {
                setBusy(false);
                if (restored.held > 0) setError(t('space.held', { count: restored.held }));
              },
              (failure: unknown) => {
                setBusy(false);
                setError(failure instanceof Error ? failure.message : String(failure));
              },
            );
          }}
        >
          {t('evidence.restore')}
        </Button>
      </span>
      {error ? (
        <span className="action-error t-small" role="alert">
          {error}
        </span>
      ) : null}
    </>
  );
}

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
      {/* The picture is away; what the person marked on it stands. */}
      {evidence.marks ? <MarkNotes marks={evidence.marks} name={evidence.filename} /> : null}
      <Restore evidence={evidence} />
    </div>
  );
}
