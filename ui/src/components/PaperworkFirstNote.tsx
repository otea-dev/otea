import { type ReactNode, useCallback, useState } from 'react';
import { fetchPaperwork, setPaperwork } from '../api.ts';
import { useApp } from '../app/context.tsx';
import { useRemote } from '../hooks.ts';
import { t } from '../i18n/i18n.ts';
import { Button, toast } from '../kit/index.ts';

// A project made now has Otea prepare each agent's folder, run the checks the person accepts and land
// what they approve (app/paperwork.ts). `otea init` and `otea start` said it before anything ran; this
// says it once on the desk, where the person looks next, and how to change it. A note, no row of Your
// turn and no number: it counts in nothing. Only the desk that may write answers it, and the answer is
// kept on the server, so no other tab or restart says it again.
//
// The note to show, null when there is none to say, undefined while that is not read yet (so what
// stands behind it, over the conversation, never comes for an instant and goes). `wanted` off: this
// place shows no note, and nothing is asked.
export function usePaperworkNote(wanted = true): ReactNode | undefined {
  const app = useApp();
  // Only the desk that may write can be told: a phone or a reading page asks the server nothing.
  const may = wanted && !app.phone && app.session.canWrite;
  const load = useCallback(
    (signal: AbortSignal) => (may ? fetchPaperwork(signal) : Promise.resolve(null)),
    [may],
  );
  const paperwork = useRemote(load, app.version, 'live');
  const [busy, setBusy] = useState(false);
  const [left, setLeft] = useState(false);
  if (!may || left) return null;
  // (nothing in hand is the answer of a place that did not ask: `wanted` has just come on)
  if (paperwork.status === 'loading' || (paperwork.status === 'ready' && paperwork.value === null))
    return undefined;
  // (a page that cannot read it says nothing: it never fails because of a note)
  if (paperwork.status !== 'ready' || !(paperwork.value?.firstNote === true)) return null;
  const answer = (then?: () => void) => {
    if (busy) return;
    setBusy(true);
    setPaperwork('told').then(
      () => {
        setBusy(false);
        setLeft(true);
        then?.();
      },
      (error: unknown) => {
        setBusy(false);
        toast({ msg: error instanceof Error ? error.message : String(error), fail: 'paperwork' });
      },
    );
  };
  return (
    <aside className="phonenote paperwork-card" aria-label={t('paperwork.first.title')}>
      <div className="pn-words">
        <b>{t('paperwork.first.title')}</b>
        <span>{t('paperwork.first.text')}</span>
      </div>
      <div className="pn-acts">
        <Button variant="primary" size="sm" disabled={busy} onClick={() => answer()}>
          {t('paperwork.first.ok')}
        </Button>
        <Button
          variant="quiet"
          size="sm"
          disabled={busy}
          onClick={() =>
            answer(() => {
              window.location.hash = '#/settings';
            })
          }
        >
          {t('paperwork.first.change')}
        </Button>
      </div>
    </aside>
  );
}

export function PaperworkFirstNote() {
  return usePaperworkNote() ?? null;
}
