import { useCallback, useEffect, useState } from 'react';
import { PageSection as Section } from '../components/PageSection.tsx';
import { t, useLanguage } from '../i18n/i18n.ts';
import { Button } from '../kit/Button.tsx';
import { toast } from '../kit/pop/toast.tsx';
import { type Kept, readKept, restoreKept } from './api.ts';
import { openDialog } from './dialogs.ts';

const reason = (error: unknown) => (error instanceof Error ? error.message : String(error));

// What the computer keeps for 30 days after a delete, listed apart in Configuración of any project:
// how many days each has left, to bring it back whole, or to delete it now.
export function KeptProjects() {
  useLanguage();
  const [kept, setKept] = useState<Kept[]>();
  const [busy, setBusy] = useState<string>();
  const [error, setError] = useState<string>();
  const read = useCallback(() => {
    readKept().then(setKept, (failure: unknown) => setError(reason(failure)));
  }, []);

  useEffect(read, [read]);
  useEffect(() => {
    window.addEventListener('otea:kept-changed', read);
    return () => window.removeEventListener('otea:kept-changed', read);
  }, [read]);

  if (kept === undefined && error === undefined) return null;
  if (kept?.length === 0) return null;

  const restore = (each: Kept) => {
    setBusy(each.id);
    setError(undefined);
    restoreKept(each.id).then(
      (back) => {
        setBusy(undefined);
        read();
        toast({ msg: t('prj.kept.restored', { name: back.name }) });
        if (back.sameName.length > 0) {
          toast({
            msg: t('prj.kept.sameName', { name: back.name, id: back.id }),
          });
        }
        // What did not come back as it was: a folder that is gone, or another project's now.
        for (const path of back.paths) {
          if (path.result === 'gone') toast({ msg: t('prj.kept.gone', { path: path.path }) });
          if (path.result === 'taken') {
            toast({ msg: t('prj.kept.taken', { path: path.path, other: path.takenBy ?? '' }) });
          }
        }
      },
      (failure: unknown) => {
        setBusy(undefined);
        setError(t('prj.kept.failed', { why: reason(failure) }));
      },
    );
  };

  return (
    <Section name={t('prj.kept.section')} sub={t('prj.kept.sectionSub')}>
      <ul className="prj-kept">
        {(kept ?? []).map((each) => (
          <li key={each.id} className="prj-kept-row">
            <span className="prj-kept-name">
              <b>{each.name}</b>
              <span className="prj-dim">
                {each.unreadable
                  ? t('prj.kept.unreadable', { trash: each.conflict?.trash ?? '' })
                  : each.daysLeft === 0
                    ? t('prj.kept.lessThanDay')
                    : t('prj.kept.left', { count: each.daysLeft })}
              </span>
              {each.folderHeld ? <span className="prj-dim">{t('prj.kept.held')}</span> : null}
              {each.alsoLive ? (
                <span className="prj-dim">
                  {t('prj.kept.alsoLive', { trash: each.conflict?.trash ?? '' })}
                </span>
              ) : null}
              {each.dataMissing ? <span className="prj-dim">{t('prj.kept.dataGone')}</span> : null}
              {each.conflict && !each.alsoLive ? (
                <span className="prj-dim">
                  {t('prj.kept.twoFolders', {
                    home: each.conflict.home,
                    trash: each.conflict.trash,
                  })}
                </span>
              ) : null}
            </span>
            <span className="prj-kept-acts">
              {each.unreadable || each.alsoLive || each.dataMissing || each.conflict ? null : (
                <Button
                  size="sm"
                  variant="quiet"
                  disabled={busy === each.id}
                  onClick={() => restore(each)}
                >
                  {t('prj.kept.restore')}
                </Button>
              )}
              <Button
                size="sm"
                variant="text"
                disabled={busy === each.id || each.unreadable === true || each.alsoLive === true}
                onClick={() => openDialog({ kind: 'purge', id: each.id, name: each.name })}
              >
                {t('prj.kept.purge')}
              </Button>
            </span>
          </li>
        ))}
      </ul>
      {error ? (
        <p className="action-error" role="alert">
          {error}
        </p>
      ) : null}
    </Section>
  );
}
