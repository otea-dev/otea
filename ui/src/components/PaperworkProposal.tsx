import { useState } from 'react';
import { confirmSameProject, fetchProjectSettings, setPaperwork } from '../api.ts';
import { useApp } from '../app/context.tsx';
import { waitedText } from '../derive/when.ts';
import { useRemote } from '../hooks.ts';
import { t } from '../i18n/i18n.ts';
import { Button, toast } from '../kit/index.ts';

// Otea's offer to do the project's paperwork, as a row of Te toca (a question for you): what it
// would do and what it would not, and two taps, each the person's own. «Not now» is not asked
// again; the setting stays in Settings, where the same choice can be made later (app/paperwork.ts).
// Never on the phone's own taps: the setting is the desk's, so the buttons are there only for a
// session that may write at the computer.
// A proposal of checks that waits for the person's answer (an agent's, or Otea's own from the
// repository's files): the row says who proposes and each command as it would run; the page where
// it is accepted exactly as seen, or declined, is Settings › Checks, one tap away.
export function ChecksProposalRow({
  entry,
  now,
}: {
  entry: { by?: string | undefined; text?: string | undefined; since: string | null };
  now: number;
}) {
  return (
    <>
      <div className="main-c">
        <div className="t" data-leaf="" data-title="">
          <span className="tt">
            {t('checks.proposal.text', { who: entry.by ?? 'Otea', commands: entry.text ?? '' })}
          </span>
        </div>
        <div className="m" data-leaf="">
          <span className="bd">
            <span className="bdc">{t('checks.proposal.kind')}</span>
          </span>
        </div>
      </div>
      <div className="a" data-leaf="">
        {t('checks.proposal.look')}
      </div>
      <div className="age" data-leaf="">
        {waitedText(entry.since, now)}
      </div>
    </>
  );
}

export function PaperworkProposalRow({ since, now }: { since: string | null; now: number }) {
  const app = useApp();
  const [busy, setBusy] = useState(false);
  // A remote Otea was never told about is said here, where it is turned on, with its one tap.
  const settings = useRemote(fetchProjectSettings, app.version, 'live');
  const added = (settings.status === 'ready' && settings.value.paperwork?.remoteAdded) || [];
  const same = (checkout: string) => {
    if (busy) return;
    setBusy(true);
    confirmSameProject(checkout).then(
      () => setBusy(false),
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
        <div className="m pw-sub" data-leaf="">
          <span className="bd">
            <span className="bdc">{t('paperwork.proposal.kind')}</span>
          </span>
          <span className="mpt">
            <span className="sep">·</span>
            <span>
              {/* What there is to confirm comes first, each with its tap right under its own words. */}
              {added.map((each) => (
                <span key={each.checkout} className="pw-remote-line">
                  <b>{t('paperwork.remote.title')}.</b>{' '}
                  {t('paperwork.remote.text', { remote: each.remote })}
                  {may ? (
                    <span className="pw-acts">
                      <Button
                        size="sm"
                        variant="quiet"
                        disabled={busy}
                        onClick={(event) => {
                          event.stopPropagation();
                          same(each.checkout);
                        }}
                      >
                        {t('paperwork.remote.yes')}
                      </Button>
                    </span>
                  ) : null}
                </span>
              ))}
              <span className="pw-remote-line">
                {t('paperwork.proposal.text')}
                {may ? '' : ` ${t('paperwork.proposal.atDesk')}.`}
                {may ? (
                  <span className="pw-acts">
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
                  </span>
                ) : null}
              </span>
            </span>
          </span>
        </div>
      </div>
      <div className="a pw-answer" data-leaf="" />
      <div className="age" data-leaf="">
        {waitedText(since, now)}
      </div>
    </>
  );
}
