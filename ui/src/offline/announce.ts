import { t } from '../i18n/i18n.ts';
import { toast } from '../kit/pop/toast.tsx';
import { type Flushed, titleOf } from './capture-queue.ts';

// The quiet notes of the installed app: a new version took over, and the queue went out.

// The toasts' host shows only what is sent once it is up: the note waits for the app to draw, and
// for the person to look (the page may have reloaded into the new version in the background).
const AFTER_DRAW_MS = 1200;

export function announceUpdated(): void {
  // Nothing on the page says a new version took over, so this stays a toast.
  const show = () => setTimeout(() => toast({ msg: t('offline.updated') }), AFTER_DRAW_MS);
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
  if (first) {
    const msg =
      out.made.length === 1
        ? t('offline.sentOne', { title: titleOf(first.capture), id: first.item })
        : t('offline.sentMany', { n: out.made.length });
    setTimeout(() => toast({ msg }), 0);
  }
  const [refused] = out.refused;
  if (refused) {
    const msg = t('offline.refused', { title: titleOf(refused) });
    // A refusal is a failure: it stays until it is closed.
    setTimeout(() => toast({ msg, fail: 'queue' }), out.made.length > 0 ? 2500 : 0);
  }
}
