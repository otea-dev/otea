import { useEffect, useRef } from 'react';
import { useApp } from '../app/context.tsx';
import { RETRY_MS } from '../hooks.ts';
import { language, t } from '../i18n/i18n.ts';
import { toast } from '../kit/pop/toast.tsx';
import { waitingCount } from '../pending.ts';
import {
  announceBrowserNotices,
  type BrowserEnv,
  browserEnv,
  CHANGED,
  markAsked,
  noticeToShow,
  parseNotice,
  promptDue,
  readOn,
  showBrowserNotice,
  turnOnBrowser,
} from './browser-notify.ts';

// The desk's tab as a place that notifies (D-7dd254). Mounted once by the shell. While the person has
// turned them on (Preferences › Notifications) and the browser allows them, it follows the stream of
// notices the desktop app follows (the server decides what and when, by the person's own choices)
// and shows each as the browser's notification while the tab is out of view. It also offers them
// once: the first time something waits for the person while the tab is hidden, a toast on their
// return asks, with a tap that turns them on. It covers only while a tab of Otea is open, and says so.
export function BrowserNotices() {
  const app = useApp();
  const waiting = waitingCount(app);
  // Something waited for them while the tab was hidden, and they have not been back since.
  const missed = useRef(false);
  const before = useRef(waiting);

  useEffect(() => {
    if (waiting > before.current && document.visibilityState === 'hidden') missed.current = true;
    before.current = waiting;
  }, [waiting]);

  // The one-time offer, on the return to the tab.
  useEffect(() => {
    const back = () => {
      if (document.visibilityState !== 'visible' || !missed.current) return;
      missed.current = false;
      const env: BrowserEnv = browserEnv();
      if (!promptDue(env, true)) return;
      markAsked(env.storage);
      toast({
        news: true,
        // Still worth asking only while the browser has not been asked.
        valid: () => browserEnv().permission === 'default',
        msg: t('notify.browserAsk'),
        action: {
          label: t('notify.browserAskOn'),
          run: () => {
            void turnOnBrowser(browserEnv()).then(announceBrowserNotices);
          },
        },
      });
    };
    document.addEventListener('visibilitychange', back);
    return () => document.removeEventListener('visibilitychange', back);
  }, []);

  // The stream, while they are on: closed the moment they are turned off, or the browser withdraws.
  useEffect(() => {
    let stream: EventSource | undefined;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const follow = () => {
      clearTimeout(retry);
      stream?.close();
      stream = undefined;
      const env = browserEnv();
      if (!readOn(env.storage) || env.permission !== 'granted' || env.electron) return;
      const source = new EventSource(`/api/notify/stream?lang=${language()}`);
      stream = source;
      source.addEventListener('notice', (event) => {
        const notice = noticeToShow(parseNotice((event as MessageEvent<string>).data), {
          hidden: document.visibilityState === 'hidden',
          focused: document.hasFocus(),
        });
        if (notice) showBrowserNotice(notice, (url) => window.location.assign(url));
      });
      // The browser retries a stream that dropped, but gives up on one an answer refused (as the
      // page's own, useLive).
      source.addEventListener('error', () => {
        if (source.readyState === EventSource.CLOSED) retry = setTimeout(follow, RETRY_MS);
      });
    };
    follow();
    window.addEventListener(CHANGED, follow);
    return () => {
      window.removeEventListener(CHANGED, follow);
      clearTimeout(retry);
      stream?.close();
    };
  }, []);
  return null;
}
