// What the app itself shows about dictation, on whatever screen: a way to stop a microphone that
// somehow has no box in sight (the controller's rule ends it first), the words heard for a box that
// is not there (offered until the person copies or discards them or the box takes them), the audio
// held while no box shows it, and, as a notice, speech that will not be written.
import { useEffect, useReducer, useState, useSyncExternalStore } from 'react';
import { t } from '../i18n/i18n.ts';
import { Button } from '../kit/Button.tsx';
import { toast } from '../kit/index.ts';
import { hearing, held, subscribeHearing, subscribeLost } from './hearing.ts';
import { onWords, takeWords, type Waiting, waitingWords } from './kept.ts';
import { inSight, watchSeats } from './seats.ts';

const SCROLLS = /auto|scroll|hidden|clip/;

// Some of it is in the window, and in every box it scrolls in.
function inView(element: Element): boolean {
  const box = element.getBoundingClientRect();
  if (box.width === 0 || box.height === 0) return true;
  const view = window.visualViewport;
  let top = view?.offsetTop ?? 0;
  let bottom = top + (view?.height ?? window.innerHeight);
  for (let at = element.parentElement; at && at !== document.body; at = at.parentElement) {
    const style = getComputedStyle(at);
    if (!SCROLLS.test(`${style.overflow} ${style.overflowY}`)) continue;
    const around = at.getBoundingClientRect();
    top = Math.max(top, around.top);
    bottom = Math.min(bottom, around.bottom);
  }
  return box.bottom > top && box.top < bottom;
}

// Read from the page, not from the seats: it holds even where they would be wrong.
const boxInSight = () =>
  [...document.querySelectorAll('.vc-strip:not([data-leaving])')].some(
    (strip) => inSight(strip) && inView(strip),
  );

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
  const kept = useSyncExternalStore(subscribeHearing, held, () => null);
  useEffect(() => subscribeLost(() => toast({ msg: t('voice.lost.words') })), []);
  const [, again] = useReducer((n: number) => n + 1, 0);
  const waiting = typeof window === 'undefined' ? [] : waitingWords();
  useEffect(() => onWords(again), []);
  // Another tab took them or threw them away.
  useEffect(() => {
    window.addEventListener('storage', again);
    return () => window.removeEventListener('storage', again);
  }, []);
  // Whether no box says it on screen. Kept as state: the page is rewritten often while a box speaks,
  // and the shell draws again only when the answer changes.
  const [away, setAway] = useState(false);
  // Only while there is something to say is the page watched. Scrolling changes nothing in the page,
  // so it is heard apart: the way to stop is there as soon as the box is gone from sight.
  useEffect(() => {
    if (!open && !kept) return;
    const look = () => setAway(!boxInSight());
    look();
    const unwatch = watchSeats(look);
    // A phone's keyboard shrinks what is seen without resizing the window.
    const view = window.visualViewport;
    window.addEventListener('scroll', look, true);
    view?.addEventListener('scroll', look);
    view?.addEventListener('resize', look);
    return () => {
      unwatch();
      window.removeEventListener('scroll', look, true);
      view?.removeEventListener('scroll', look);
      view?.removeEventListener('resize', look);
    };
  }, [open, kept]);
  const lost = open !== null && away;
  const unwritten = away ? kept : null;
  if (!lost && !unwritten && waiting.length === 0) return null;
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
      {unwritten ? (
        <section className="vc-left vc-held" aria-label={t('voice.left')}>
          <b>{t('voice.left')}</b>
          <p>{t('voice.held')}</p>
          <div className="vc-acts">
            <Button size="sm" onClick={unwritten.write}>
              {t('voice.retry')}
            </Button>
            <Button size="sm" variant="text" onClick={unwritten.discard}>
              {t('voice.discard')}
            </Button>
          </div>
        </section>
      ) : null}
      {waiting.map((each) => (
        <Offer key={each.box} {...each} />
      ))}
    </div>
  );
}
