import { useEffect, useRef, useState } from 'react';
import { useApp } from '../app/context.tsx';
import { projectPage } from '../base.ts';
import { t, useLanguage } from '../i18n/i18n.ts';
import { Button } from '../kit/Button.tsx';
import { readKept, restoreKept } from './api.ts';
import { clearProjectGone, forgetProjectMemory, useProjectGone } from './gone.ts';

// The page of a project that was deleted (here, in another window, or in a terminal): it says so,
// says whether it can come back (kept at least 30 days) if it can tell, and leads to another project or to the start. It
// replaces the project's screen, which would only read errors.
export function ProjectGone() {
  useLanguage();
  const gone = useProjectGone();
  const phone = useApp().phone;
  // What the computer's list of kept projects says of it: kept (with its days), not kept, or not known
  // yet (the phone may not read it, and a failed read says nothing).
  const [kept, setKept] = useState<{ name: string; daysLeft: number } | 'none'>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const main = useRef<HTMLButtonElement>(null);
  const link = useRef<HTMLAnchorElement>(null);
  const id = gone?.id;

  useEffect(() => {
    if (id === undefined) return;
    forgetProjectMemory(id);
    let current = true;
    // Kept, or gone for good: the computer's own list says which (this page's project no longer answers).
    if (!phone) {
      readKept().then(
        (all) => {
          const mine = all.find((each) => each.id === id);
          if (current) setKept(mine ? { name: mine.name, daysLeft: mine.daysLeft } : 'none');
        },
        () => undefined,
      );
    }
    return () => {
      current = false;
    };
  }, [id, phone]);

  const keptInfo = typeof kept === 'object' ? kept : undefined;
  // Kept: the computer says so, or this very page kept it a moment ago.
  const isKept = keptInfo !== undefined || (kept === undefined && gone?.kept === true);
  const isFinal = kept === 'none' || (kept === undefined && gone?.kept === false);
  const until = isKept ? 'kept' : undefined;
  // The way back is where the focus goes, once it is there; else the way out.
  // biome-ignore lint/correctness/useExhaustiveDependencies: moves when the page appears or the way back does
  useEffect(() => {
    if (id !== undefined) (main.current ?? link.current)?.focus();
  }, [id, until]);

  if (gone === undefined) return null;
  const name = gone.name ?? keptInfo?.name;
  const elsewhere = gone.next ? projectPage(gone.next) : '/';

  const restore = () => {
    setBusy(true);
    setError(undefined);
    restoreKept(gone.id).then(
      () => {
        clearProjectGone();
        window.location.assign(projectPage(gone.id));
      },
      (failure: unknown) => {
        setBusy(false);
        setError(
          t('prj.kept.failed', {
            why: failure instanceof Error ? failure.message : String(failure),
          }),
        );
      },
    );
  };

  return (
    <div className="prj-gone" role="alertdialog" aria-modal="true" aria-labelledby="prj-gone-title">
      <div className="prj-gone-card">
        <h1 id="prj-gone-title" className="display">
          {name === undefined ? t('prj.gone.untitled') : t('prj.gone.title', { name })}
        </h1>
        <p className="dek">
          {phone
            ? t('prj.gone.onComputer')
            : keptInfo
              ? keptInfo.daysLeft === 0
                ? t('prj.gone.keptLessDay')
                : t('prj.gone.keptLeft', { count: keptInfo.daysLeft })
              : isKept
                ? t('prj.gone.kept')
                : isFinal
                  ? t('prj.gone.final')
                  : t('prj.gone.onComputer')}
        </p>
        <div className="prj-gone-acts">
          {phone || !isKept ? null : (
            <Button ref={main} variant="primary" disabled={busy} onClick={restore}>
              {busy ? t('prj.gone.restoring') : t('prj.gone.restore')}
            </Button>
          )}
          <a className={phone || !isKept ? 'btn primary' : 'btn quiet'} href={elsewhere} ref={link}>
            {gone.next ? t('prj.gone.other') : t('prj.gone.start')}
          </a>
        </div>
        {error ? (
          <p className="action-error" role="alert">
            {error}
          </p>
        ) : null}
      </div>
    </div>
  );
}
