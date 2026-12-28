import { useEffect, useRef } from 'react';
import { useApp } from '../app/context.tsx';
import { t } from '../i18n/i18n.ts';
import { toast } from '../kit/pop/toast.tsx';
import { workersOf } from '../listening.ts';
import { useReadNews } from '../report/news.tsx';
import type { Route } from '../selection.ts';
import { agentCounts, agentRows } from '../shell/topbar-model.ts';
import { askCut, unseenCut } from './Cut.tsx';
import { currentView, follow, holdCapsule, openWindow, setView, useUpdate } from './store.ts';
import { desktopUpdate, isNamed, isNewReady, readUpdateView, shortVersion } from './view.ts';
import { WhatsNewDialog } from './WhatsNewDialog.tsx';

// The fields the person wrote in. What a field came with (a setting, a draft kept on the device) is
// still there after a restart and is no reason to ask.
const written = new WeakSet<EventTarget>();
const noteWritten = (event: Event) => {
  if (event.target) written.add(event.target);
};

// Whether something the person typed is still on the page: a restart would lose it.
function somethingTyped(): boolean {
  const fields = document.querySelectorAll<HTMLElement>(
    'textarea, input, [contenteditable="true"]',
  );
  return [...fields].some((field) => {
    if (!written.has(field)) return false;
    if (field instanceof HTMLTextAreaElement) return field.value.trim() !== '';
    if (field instanceof HTMLInputElement)
      return ['text', 'search', 'url', 'email'].includes(field.type) && field.value.trim() !== '';
    return (field.textContent ?? '').trim() !== '';
  });
}

// How long the row waits for the capsule to be over, whatever happens to it: past the longest a
// notice can wait (30 s) and stand (20 s).
const CAPSULE_MAX_MS = 60_000;

// Where the card of what the person reported stands: Your turn and the assistant's whole view.
const cardInSight = (route: Route) =>
  route.view === 'toca' || (route.view === 'hablar' && !route.topic);

// The one place the desktop's update is said in the window: the capsule (a notice nobody asked for,
// by the rules of those: it never takes the place of an undo or an error), once for a version, and
// the window «Qué hay de nuevo». The row and Configuración read the same view. There is no bridge
// in a browser or on the phone, so there nothing happens.
export function UpdateHost() {
  const view = useUpdate();
  const app = useApp();
  const { phone } = app;
  // The app's bridge, or in a browser the server's routes; a phone has neither.
  useEffect(() => follow({ phone }), [phone]);
  // What this page has said: a version once, the update's confirmation once.
  const said = useRef(new Set<string>());
  const appNow = useRef(app);
  appNow.current = app;
  const news = useReadNews(app.version);
  // The «restart now?» under way has its answer.
  const answered = useRef(false);

  // The newer one a tap asked for is downloaded, some time after the tap. It restarts by itself only
  // when the person sees the page, has nothing typed and no agent works (known: the agents have been
  // read); else the window stands as the tap found it, with what there is to know, and the button.
  useEffect(() => {
    if (view?.restarting !== 'confirm') {
      answered.current = false;
      return;
    }
    if (answered.current) return;
    answered.current = true;
    const { agents, all, now, feed } = appNow.current;
    const working = agentCounts(agentRows(workersOf(agents), all, now, feed)).holding;
    const idle = Array.isArray(agents) && working === 0;
    const untouched = () => document.visibilityState !== 'hidden' && !somethingTyped();
    const go = idle && untouched();
    const answer = (yes: boolean) => {
      void desktopUpdate()?.answerRestart?.(yes);
      if (!yes) openWindow({ of: 'next', done: false });
    };
    // Nor over agents' processes the person has not been shown: the window lists them. The list
    // takes seconds, so the page is looked at again when it comes.
    const cut = go ? askCut() : undefined;
    if (cut) void cut.then((list) => answer(untouched() && !unseenCut(list)));
    else answer(go);
  }, [view]);

  useEffect(() => {
    document.addEventListener('input', noteWritten, true);
    return () => document.removeEventListener('input', noteWritten, true);
  }, []);

  useEffect(() => {
    const bridge = desktopUpdate();
    if (!view || !bridge) return;
    if (isNewReady(view) && !view.told && !said.current.has(`new:${view.next}`)) {
      const { next } = view;
      said.current.add(`new:${next}`);
      const capsule = () => {
        holdCapsule(true);
        const release = () => holdCapsule(false);
        const stale = window.setTimeout(release, CAPSULE_MAX_MS);
        toast({
          news: true,
          // «Lista» only when it is: an app that cannot apply it itself, or the npm package's desk,
          // says it is out.
          msg: isNamed(view)
            ? t(view.phase === 'ready' ? 'update.capsule' : 'update.capsuleLink', {
                version: shortVersion(next),
              })
            : t('update.capsuleNew'),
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
      };
      if (bridge.claimsTold) {
        // The server keeps what was told, the same for every tab: only the call that told it first
        // says it here.
        void bridge.told(next).then(
          (raw) => {
            setView(raw);
            if (readUpdateView(raw)?.claimed !== false) capsule();
          },
          () => {},
        );
      } else {
        capsule();
        // Kept in main, so it is said once for this version, also after the app starts again.
        void bridge.told(next).then(setView, () => {});
      }
    }
    // A tap on «Restart and update» (in the tray too) found a newer one: the window says it.
    if (view.restarting === 'newer' && !said.current.has(`restart:${view.next}`)) {
      said.current.add(`restart:${view.next}`);
      openWindow({ of: 'next', done: false });
    }
    // «Updated» and what the version brings of the person's own reports are one moment, never two:
    // it waits to know. With something of theirs the card says the version (in sight on Your turn and
    // the assistant's view, report/news.tsx); elsewhere the one notice says that and takes them there.
    if (view.updated && news !== undefined && !said.current.has('done')) {
      said.current.add('done');
      const version = shortVersion(view.current);
      if (!news)
        toast({
          news: true,
          msg: t('update.done', { version }),
          action: { label: t('update.doneSee'), run: () => openWindow({ of: 'now', done: true }) },
        });
      else if (!cardInSight(appNow.current.route))
        toast({
          news: true,
          msg: t('report.news.updated', { version }),
          action: { label: t('report.news.go'), run: () => appNow.current.go({ view: 'toca' }) },
        });
      void bridge.confirmed().then(setView, () => {});
    }
  }, [view, news]);

  return <WhatsNewDialog />;
}
