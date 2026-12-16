import { t } from '../i18n/i18n.ts';
import { cleared, toast } from '../kit/pop/toast.tsx';
import { shortSaid } from '../views/detail/frame.ts';
import { type Flushed, titleOf } from './capture-queue.ts';

// The quiet notes of the installed app: a new version took over, and the queue went out.

// The toasts' host shows only what is sent once it is up: the note waits for the app to draw, and
// for the person to look (the page may have reloaded into the new version in the background).
const AFTER_DRAW_MS = 1200;

export function announceUpdated(): void {
  // Nothing on the page says a new version took over, so this stays a toast.
  const show = () =>
    setTimeout(() => toast({ msg: t('offline.updated'), news: true }), AFTER_DRAW_MS);
  if (document.visibilityState !== 'hidden') return void show();
  const once = () => {
    if (document.visibilityState === 'hidden') return;
    document.removeEventListener('visibilitychange', once);
    show();
  };
  document.addEventListener('visibilitychange', once);
}

export function announceFlushed(out: Flushed): void {
  const [first] = out.made;
  // The queue went out: what it could not send before no longer stands.
  if (first) cleared('queue');
  if (first) {
    const msg =
      out.made.length === 1
        ? t('offline.sentOne', { title: shortSaid(titleOf(first.capture), 24), id: first.item })
        : t('offline.sentMany', { n: out.made.length });
    setTimeout(() => toast({ msg, news: true }), 0);
  }
  const [refused] = out.refused;
  if (refused) {
    const msg = t('offline.refused', { title: shortSaid(titleOf(refused), 24) });
    // A refusal is a failure about the connection's queue: it stays until it is closed, the queue
    // next sends, or the connection is back. It is news too, so it never covers an undo.
    setTimeout(
      () => toast({ msg, fail: 'queue', link: true, news: true }),
      out.made.length > 0 ? 2500 : 0,
    );
  }
}
