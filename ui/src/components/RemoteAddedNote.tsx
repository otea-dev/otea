import { useState } from 'react';
import { confirmSameProject } from '../api.ts';
import { t } from '../i18n/i18n.ts';
import { Button, toast } from '../kit/index.ts';

// A remote added after Otea first saw the repository: Otea pushes nothing there until the person says
// it is the same project (a copy of it would look the same). Said where Otea's landing is turned on,
// with the one tap, or the one command for a terminal, that settles it, so the first approval never
// stops on it by surprise (src/app/repos.ts `remotesAddedLater`).
type Added = { repo: string; checkout: string; remote: string };

export function RemoteAddedNote({
  items,
  canWrite,
  onChanged,
}: {
  items: readonly Added[];
  canWrite: boolean;
  onChanged: () => void;
}) {
  const [busy, setBusy] = useState(false);
  if (items.length === 0) return null;
  const confirm = (checkout: string) => {
    if (busy) return;
    setBusy(true);
    confirmSameProject(checkout).then(
      () => {
        setBusy(false);
        onChanged();
      },
      (error: unknown) => {
        setBusy(false);
        toast({
          msg: t('paperwork.remote.failed', {
            message: error instanceof Error ? error.message : String(error),
          }),
          fail: 'paperwork',
        });
      },
    );
  };
  return (
    <div className="pw-remote" role="note" aria-label={t('paperwork.remote.title')}>
      <p className="pj-hint pw-remote-title">{t('paperwork.remote.title')}</p>
      {items.map((each) => (
        <div key={each.checkout} className="pw-remote-item">
          <p className="pj-hint">{t('paperwork.remote.text', { remote: each.remote })}</p>
          {canWrite ? (
            <Button
              size="sm"
              variant="primary"
              disabled={busy}
              onClick={() => confirm(each.checkout)}
            >
              {t('paperwork.remote.yes')}
            </Button>
          ) : null}
          <p className="pj-hint">
            {t('paperwork.remote.orCommand', { checkout: each.checkout })}{' '}
            <code>otea repos add --name {each.repo}</code>
          </p>
        </div>
      ))}
    </div>
  );
}
