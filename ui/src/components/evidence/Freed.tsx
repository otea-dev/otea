import { useState } from 'react';
import { postRestore } from '../../api.ts';
import { useAppIfAny } from '../../app/context.tsx';
import { language, t } from '../../i18n/i18n.ts';
import { Button } from '../../kit/Button.tsx';
import { sizeLabel } from '../../projects.ts';
import type { Evidence } from '../../types.ts';

// A file freed to save disk space (src/app/disk.ts): its entry stands, the file is away. Wherever a
// file would be drawn, this says so and when, and until when the trash keeps it, and keeps what is
// known of it: never a broken picture. The desk can bring it back while it waits there.

export const isFreed = (entry: Pick<Evidence, 'freedAt'>): boolean => entry.freedAt !== undefined;

export function dayOf(iso: string): string {
  return new Date(iso).toLocaleDateString(language(), {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

export const freedWords = (entry: Pick<Evidence, 'freedAt' | 'deletesAt'>): string => {
  const date = dayOf(entry.freedAt ?? '');
  return entry.deletesAt === undefined
    ? t('evidence.freed', { date })
    : t('evidence.freedTrash', { date, until: dayOf(entry.deletesAt) });
};

function Restore({ evidence }: { evidence: Evidence }) {
  const app = useAppIfAny();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  if (evidence.deletesAt === undefined || !app?.session.canConfigure || app.phone) return null;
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
              () => setBusy(false),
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
      <Restore evidence={evidence} />
    </div>
  );
}
