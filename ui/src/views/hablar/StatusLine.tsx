import { useState } from 'react';
import type { AssistantView } from '../../../../src/core/assistant.ts';
import { freeAssistantPost } from '../../api.ts';
import { useApp } from '../../app/context.tsx';
import { momentParts } from '../../format.ts';
import { t } from '../../i18n/i18n.ts';
import { announce, Button, cleared, toast } from '../../kit/index.ts';

// The line under Talk's title: where the assistant stands, and, while a session holds the post and
// does not listen, who holds it (its session) and since when it did not (D-54862d, rc11 u8: a name
// stayed with a session that never waited again, and the desk said only «conectado»). Everything
// but the tap is what the server says (`assistantView`, read once as `app.assistant`). The person
// on the desk frees the post in two taps, the second saying what it does; a phone never does.
export function StatusLine({
  status,
  working: said,
}: {
  status: AssistantView;
  // Whether the assistant works, as `assistantWorks` reads it (the one reading the mark's words
  // share); absent, only what the server says (`acting`).
  working?: boolean;
}) {
  const app = useApp();
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  // Out of its wait and not at work: a session that holds the post and does not listen. One that
  // acted lately is working on what reached it (the server says it: `acting`), never «sin escuchar».
  const working = said ?? (status.state === 'connected' && status.acting === true);
  const quiet = status.state === 'connected' && !working;
  const { heardAt } = status;
  const quietWords =
    heardAt === undefined
      ? null
      : heardAt === null
        ? t('hablar.status.neverHeard')
        : quietSince(heardAt, app.now);
  const parts = [
    t(working ? 'hablar.status.working' : `hablar.status.${status.state}`, { name: status.name }),
    ...(quiet && status.session !== undefined
      ? [t('hablar.status.session', { session: status.session })]
      : []),
    ...(quiet && quietWords !== null ? [quietWords] : []),
  ];
  const free = () => {
    if (busy) return;
    setBusy(true);
    freeAssistantPost().then(
      ({ freed }) => {
        setBusy(false);
        setAsking(false);
        // The strip above says the post is free: only a reader of the screen is told.
        announce(t('hablar.free.done', { name: freed }));
        cleared('free');
      },
      (error: unknown) => {
        setBusy(false);
        toast({
          msg: t('hablar.free.failed', {
            message: error instanceof Error ? error.message : String(error),
          }),
          fail: 'free',
        });
      },
    );
  };
  return (
    // `data-quiet`: the sentence has more to say than the state, and the phone gives it a line.
    <p
      className="hb-status"
      data-state={status.state}
      data-quiet={quiet && quietWords !== null ? '' : undefined}
    >
      <span>{parts.join(' · ')}</span>
      {quiet && app.session.canConfigure ? (
        asking ? (
          <>
            <span className="hb-status-ask">{t('hablar.free.ask')}</span>
            <Button size="sm" variant="primary" disabled={busy} onClick={free}>
              {t('hablar.free.yes')}
            </Button>
            <Button size="sm" variant="quiet" disabled={busy} onClick={() => setAsking(false)}>
              {t('hablar.free.no')}
            </Button>
          </>
        ) : (
          <Button size="sm" variant="quiet" onClick={() => setAsking(true)}>
            {t('hablar.free')}
          </Button>
        )
      ) : null}
    </p>
  );
}

function quietSince(iso: string, now: number): string {
  const { day, time } = momentParts(iso, now);
  return day
    ? t('hablar.status.quietSinceOn', { day, time })
    : t('hablar.status.quietSince', { time });
}
