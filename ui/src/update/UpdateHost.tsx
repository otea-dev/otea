import { useEffect, useRef } from 'react';
import { t } from '../i18n/i18n.ts';
import { toast } from '../kit/pop/toast.tsx';
import { currentView, follow, holdCapsule, openWindow, setView, useUpdate } from './store.ts';
import { desktopUpdate, isNewReady, shortVersion } from './view.ts';
import { WhatsNewDialog } from './WhatsNewDialog.tsx';

// How long the row waits for the capsule to be over, whatever happens to it: past the longest a
// notice can wait (30 s) and stand (20 s).
const CAPSULE_MAX_MS = 60_000;

// The one place the desktop's update is said in the window: the capsule (a notice nobody asked for,
// by the rules of those: it never takes the place of an undo or an error), once for a version, and
// the window «Qué hay de nuevo». The row and Configuración read the same view. There is no bridge
// in a browser or on the phone, so there nothing happens.
export function UpdateHost() {
  const view = useUpdate();
  useEffect(() => follow(), []);
  // What this page has said: a version once, the update's confirmation once.
  const said = useRef(new Set<string>());

  useEffect(() => {
    const bridge = desktopUpdate();
    if (!view || !bridge) return;
    if (isNewReady(view) && !view.told && !said.current.has(`new:${view.next}`)) {
      const { next } = view;
      said.current.add(`new:${next}`);
      holdCapsule(true);
      const release = () => holdCapsule(false);
      const stale = window.setTimeout(release, CAPSULE_MAX_MS);
      toast({
        news: true,
        // «Lista» only when it is: an app that cannot apply it itself says it is out, to download.
        msg: t(view.phase === 'ready' ? 'update.capsule' : 'update.capsuleLink', {
          version: shortVersion(next),
        }),
        action: { label: t('update.see'), run: () => openWindow({ of: 'next', done: false }) },
        // Said only while it is true: the version is still the one that is ready.
        valid: () => {
          const now = currentView();
          return isNewReady(now) && now.next === next;
        },
        over: () => {
          window.clearTimeout(stale);
          release();
        },
      });
      // Kept in main, so it is said once for this version, also after the app starts again.
      void bridge.told(next).then(setView, () => {});
    }
    if (view.updated && !said.current.has('done')) {
      said.current.add('done');
      toast({
        news: true,
        msg: t('update.done', { version: shortVersion(view.current) }),
        action: { label: t('update.doneSee'), run: () => openWindow({ of: 'now', done: true }) },
      });
      void bridge.confirmed().then(setView, () => {});
    }
  }, [view]);

  return <WhatsNewDialog />;
}
