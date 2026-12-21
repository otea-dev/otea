import { useEffect } from 'react';
import { useApp } from '../../app/context.tsx';
import { connectIntent, useConnectWanted } from '../../assistant/connect-intent.ts';
import { waitingWords } from '../../assistant-waiting.ts';
import { ConnectSteps } from '../../components/ConnectSteps.tsx';
import type { AssistantWaiting } from '../../conversation.ts';
import { t } from '../../i18n/i18n.ts';
import { Icon } from '../../kit/Icon.tsx';
import { Button } from '../../kit/index.ts';

// The assistant is away: the connection stands alone as one quiet line over the conversation (a dot,
// one sentence, «Conectar»), opening to the three steps that bring it back. What waits for the person
// is no part of it: «Te espera» is its own strip beside it. The line is also where «Conectar asistente»
// (the buttons) leads: it opens at once for them.
//
// Once the text was copied the piece stays up until the state says connected, so the third step can
// say it did (from `app.assistant`, never a timer); «Listo» puts it away then.

export type AwayState = {
  since: string | null | undefined;
  waiting: AssistantWaiting;
  name: string | undefined;
};

export function ConnectStrip({
  away,
  armed,
  open,
  onOpen,
  onCopied,
  onDone,
}: {
  away: AwayState;
  armed: boolean;
  // Whether the steps are open is the page's to say: Te toca's list and the steps are never open
  // together (top-layer.ts).
  open: boolean;
  onOpen: (open: boolean) => void;
  onCopied: () => void;
  onDone: () => void;
}) {
  const app = useApp();
  const wanted = useConnectWanted();
  // «Conectar asistente» leads straight to the steps.
  useEffect(() => {
    if (wanted && connectIntent.take()) onOpen(true);
  }, [wanted, onOpen]);
  const live = !!app.assistant && app.assistant.state !== 'offline';
  const sentence =
    live && app.assistant
      ? t(`hablar.status.${app.assistant.state}`, { name: app.assistant.name })
      : away.waiting.count > 0
        ? t('hablar.away.short', { what: waitingWords(away.waiting) })
        : t('hablar.away.shortNone');
  return (
    <section
      className="hb-away"
      data-enter="fade"
      data-open={open || undefined}
      data-live={live || undefined}
    >
      <div className="hb-away-head">
        <button
          type="button"
          className="hb-away-toggle"
          aria-expanded={open}
          onClick={() => onOpen(!open)}
        >
          <i aria-hidden="true" />
          <span className="hb-away-line">
            <span className="hb-away-full">{sentence}</span>
            {/* the narrowest phones: the sentence without the count, which fits one line */}
            <span className="hb-away-brief" aria-hidden="true">
              {live ? sentence : t('hablar.away.shortNone')}
            </span>
          </span>
          {live ? null : <span className="hb-away-act">{t('connect.s.act')}</span>}
          <Icon name="chevron" />
        </button>
      </div>
      {open ? (
        <div className="hb-away-body">
          <ConnectSteps
            mode="away"
            name={away.name}
            since={away.since}
            waiting={away.waiting}
            armed={armed}
            onCopied={onCopied}
          />
          {live && armed ? (
            <Button variant="quiet" className="cs-done" onClick={onDone}>
              {t('connect.s.done')}
            </Button>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
