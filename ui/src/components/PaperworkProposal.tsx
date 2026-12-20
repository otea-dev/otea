import { useState } from 'react';
import { setPaperwork } from '../api.ts';
import { useApp } from '../app/context.tsx';
import { waitedText } from '../derive/when.ts';
import { t } from '../i18n/i18n.ts';
import { Button, toast } from '../kit/index.ts';

// Otea's offer to do the project's paperwork, as a row of Te toca (a question for you): what it
// would do and what it would not, and two taps, each the person's own. «Not now» is not asked
// again; the setting stays in Settings, where the same choice can be made later (app/paperwork.ts).
// Never on the phone's own taps: the setting is the desk's, so the buttons are there only for a
// session that may write at the computer.
export function PaperworkProposalRow({ since, now }: { since: string | null; now: number }) {
  const app = useApp();
  const [busy, setBusy] = useState(false);
  const answer = (mode: 'otea' | 'dismiss') => {
    if (busy) return;
    setBusy(true);
    setPaperwork(mode).then(
      () => setBusy(false),
      (error: unknown) => {
        setBusy(false);
        toast({ msg: error instanceof Error ? error.message : String(error), fail: 'paperwork' });
      },
    );
  };
  const may = app.session.canWrite && !app.phone;
  return (
    <>
      <div className="main-c">
        <div className="t" data-leaf="" data-title="">
          <span className="tt">{t('paperwork.proposal.title')}</span>
        </div>
        <div className="m" data-leaf="">
          <span className="bd">
            <span className="bdc">{t('paperwork.proposal.kind')}</span>
          </span>
          <span className="mpt">
            <span className="sep">·</span>
            <span>{t('paperwork.proposal.text')}</span>
          </span>
        </div>
      </div>
      <div className="a pw-answer" data-leaf="">
        {may ? (
          <>
            <Button
              size="sm"
              variant="primary"
              disabled={busy}
              onClick={(event) => {
                event.stopPropagation();
                answer('otea');
              }}
            >
              {t('paperwork.proposal.yes')}
            </Button>
            <Button
              size="sm"
              variant="quiet"
              disabled={busy}
              onClick={(event) => {
                event.stopPropagation();
                answer('dismiss');
              }}
            >
              {t('paperwork.proposal.later')}
            </Button>
          </>
        ) : (
          t('paperwork.proposal.atDesk')
        )}
      </div>
      <div className="age" data-leaf="">
        {waitedText(since, now)}
      </div>
    </>
  );
}
