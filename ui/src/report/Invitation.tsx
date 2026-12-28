import { type FormEvent, useEffect, useId, useRef, useState } from 'react';
import type { InvitationResult } from '../../../src/core/reports.ts';
import { removeReportsInvitation, saveReportsInvitation } from '../api.ts';
import { useApp } from '../app/context.tsx';
import { PageSection } from '../components/PageSection.tsx';
import { t } from '../i18n/i18n.ts';
import { Button } from '../kit/Button.tsx';
import { Icon } from '../kit/Icon.tsx';
import { refreshReports, takeReports, useReports } from './flow.ts';

// The invitation's row in Preferences: a code to paste, or whose invitation this computer has. Only
// on the computer's signed-in desk, and only while there is a service to send to.

type Said = Exclude<InvitationResult['outcome'], 'saved'> | 'local';

export function Invitation() {
  const app = useApp();
  const state = useReports(app.version);
  const [typing, setTyping] = useState(false);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<{ of: Said; wait?: number | undefined }>();
  const id = useId();
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (typing) field.current?.focus();
  }, [typing]);
  if (!app.session.canConfigure || !state?.available) return null;

  const accept = (event: FormEvent) => {
    event.preventDefault();
    if (busy || !code.trim()) return;
    setBusy(true);
    setSaid(undefined);
    saveReportsInvitation(code.trim())
      .then(
        async (result) => {
          if (result.outcome === 'saved') {
            setTyping(false);
            setCode('');
            await refreshReports();
          } else
            setSaid({
              of: result.outcome,
              wait: 'retryAfter' in result ? result.retryAfter : undefined,
            });
        },
        () => setSaid({ of: 'local' }),
      )
      .finally(() => setBusy(false));
  };
  const remove = () => {
    removeReportsInvitation().then(takeReports, () => setSaid({ of: 'local' }));
  };

  return (
    <PageSection name={t('report.invite.sec')} stack>
      {state.invited ? (
        <div className="rep-invited">
          <p>{t('report.invite.for', { name: state.name })}</p>
          <Button variant="text" size="sm" onClick={remove}>
            {t('report.invite.remove')}
          </Button>
        </div>
      ) : (
        <>
          {state.revoked ? <p className="rep-gone">{t('report.invite.gone')}</p> : null}
          {typing ? (
            <form className="rep-code" onSubmit={accept}>
              <label className="visually-hidden" htmlFor={id}>
                {t('report.invite.label')}
              </label>
              <input
                ref={field}
                id={id}
                value={code}
                placeholder="XXXX-XXXX-XXXX-…"
                autoComplete="off"
                autoCapitalize="characters"
                spellCheck={false}
                maxLength={100}
                aria-invalid={said ? true : undefined}
                aria-describedby={said ? `${id}-said` : undefined}
                onChange={(event) => {
                  setCode(event.target.value);
                  setSaid(undefined);
                }}
              />
              <Button type="submit" variant="quiet" disabled={busy || !code.trim()}>
                {t(busy ? 'report.invite.checking' : 'report.invite.accept')}
              </Button>
            </form>
          ) : (
            <button type="button" className="plink" onClick={() => setTyping(true)}>
              <Icon name="send" />
              {t('report.invite.have')}
            </button>
          )}
        </>
      )}
      {said ? (
        <p className="rep-said" id={`${id}-said`} role="alert">
          {t(`report.invite.${said.of}`)}
          {said.wait ? ` ${t('report.wait.minutes', { n: Math.ceil(said.wait / 60) })}` : ''}
        </p>
      ) : null}
    </PageSection>
  );
}
