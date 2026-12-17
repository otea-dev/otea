import { useEffect, useRef, useState } from 'react';
import { useApp } from '../app/context.tsx';
import { projectPage } from '../base.ts';
import { t, useLanguage } from '../i18n/i18n.ts';
import { Button } from '../kit/Button.tsx';
import { type Kept, readKept, restoreKept } from './api.ts';
import { clearProjectGone, forgetProjectMemory, useProjectGone } from './gone.ts';
import { type Answer, type PageStanding, pageStanding } from './standing.ts';

// The page of a project that was deleted (here, in another window, or in a terminal): it says so,
// says whether it can come back (kept at least 30 days) if it can tell, and leads to another project or to the start. It
// replaces the project's screen, which would only read errors.
// The sentence for what is true of it; one per standing and reason.
function sayOf(standing: PageStanding, entry: Kept | undefined, phone: boolean): string {
  switch (standing.kind) {
    case 'unknown':
      return phone ? t('prj.gone.phone') : t('prj.gone.unknown');
    case 'finishing':
      return t('prj.gone.finishing');
    case 'blocked':
      return t(`prj.gone.blocked.${standing.why ?? 'two'}`);
    case 'nothing':
      return t('prj.gone.final');
    case 'kept':
      if (!entry) return t('prj.gone.kept');
      return entry.daysLeft === 0
        ? t('prj.gone.keptLessDay')
        : t('prj.gone.keptLeft', { count: entry.daysLeft });
  }
}

export function ProjectGone() {
  useLanguage();
  const gone = useProjectGone();
  const phone = useApp().phone;
  // What the computer's list of kept projects says of it: not read yet (the phone may not read it, and
  // a failed read says nothing), no entry (nothing is kept), or its entry.
  const [list, setList] = useState<'unread' | 'none' | Kept>('unread');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const main = useRef<HTMLButtonElement>(null);
  const link = useRef<HTMLAnchorElement>(null);
  const id = gone?.id;

  useEffect(() => {
    if (id === undefined) return;
    forgetProjectMemory(id);
    let current = true;
    // Once read, the list decides (this page's project no longer answers, the computer's list does).
    if (!phone) {
      readKept().then(
        (all) => {
          if (current) setList(all.find((each) => each.id === id) ?? 'none');
        },
        () => undefined,
      );
    }
    return () => {
      current = false;
    };
  }, [id, phone]);

  // What is true of it, from one function (standing.ts): the list when it has been read, else what this
  // very page's delete answered, else nothing is known.
  const answer: Answer = gone?.status
    ? {
        status: gone.status,
        held: gone.held,
        nothingKept: gone.nothingKept,
        conflict: gone.conflict,
      }
    : undefined;
  const standing = pageStanding(answer, list, phone);
  const entry = typeof list === 'object' ? list : undefined;
  const can = !phone && standing.recover;
  // The way back is where the focus goes, once it is there; else the way out.
  // biome-ignore lint/correctness/useExhaustiveDependencies: moves when the page appears or the way back does
  useEffect(() => {
    if (id !== undefined) (main.current ?? link.current)?.focus();
  }, [id, can]);

  if (gone === undefined) return null;
  const name = gone.name ?? entry?.name;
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
        <p className="dek">{sayOf(standing, entry, phone)}</p>
        <div className="prj-gone-acts">
          {can ? (
            <Button ref={main} variant="primary" disabled={busy} onClick={restore}>
              {busy ? t('prj.gone.restoring') : t('prj.gone.restore')}
            </Button>
          ) : null}
          <a className={can ? 'btn quiet' : 'btn primary'} href={elsewhere} ref={link}>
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
