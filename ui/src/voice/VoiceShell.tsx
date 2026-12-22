// What the app itself shows about dictation, on whatever screen: a way to stop a microphone that
// somehow has no box in sight (the controller's rule ends it first), and the words heard for a box
// that is not there, offered until the person copies or discards them or the box takes them.
import { useEffect, useReducer, useState, useSyncExternalStore } from 'react';
import { t } from '../i18n/i18n.ts';
import { Button } from '../kit/Button.tsx';
import { hearing, subscribeHearing } from './hearing.ts';
import { onWords, takeWords, type Waiting, waitingWords } from './kept.ts';
import { inSight, watchSeats } from './seats.ts';

// Read from the page, not from the seats: it holds even where they would be wrong.
const boxInSight = () =>
  [...document.querySelectorAll('.vc-bubble:not([data-leaving])')].some(inSight);

function Offer({ box, words }: Waiting) {
  const [copied, setCopied] = useState(false);
  return (
    <section className="vc-left" aria-label={t('voice.left')}>
      <b>{t('voice.left')}</b>
      <p>{words}</p>
      <div className="vc-acts">
        <Button
          size="sm"
          onClick={() =>
            void navigator.clipboard?.writeText(words).then(
              () => setCopied(true),
              () => setCopied(false),
            )
          }
        >
          {t(copied ? 'voice.copied' : 'voice.copy')}
        </Button>
        <Button size="sm" variant="text" onClick={() => void takeWords(box)}>
          {t('voice.discard')}
        </Button>
      </div>
    </section>
  );
}

export function VoiceShell() {
  const open = useSyncExternalStore(subscribeHearing, hearing, () => null);
  const [, again] = useReducer((n: number) => n + 1, 0);
  const waiting = typeof window === 'undefined' ? [] : waitingWords();
  useEffect(() => onWords(again), []);
  // Another tab took them or threw them away.
  useEffect(() => {
    window.addEventListener('storage', again);
    return () => window.removeEventListener('storage', again);
  }, []);
  // Only while there is something to say is the page watched.
  useEffect(() => (open ? watchSeats(again) : undefined), [open]);
  const lost = open !== null && !boxInSight();
  if (!lost && waiting.length === 0) return null;
  return (
    <div className="vc-shell">
      {lost ? (
        <div className="vc-fallback">
          <p role="status">{t('voice.listening')}</p>
          <Button size="sm" onClick={() => open.stop()}>
            {t('voice.stop')}
          </Button>
        </div>
      ) : null}
      {waiting.map((each) => (
        <Offer key={each.box} {...each} />
      ))}
    </div>
  );
}
