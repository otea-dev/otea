import { isDesktopApp } from './offer.ts';

// The desk's own notifications, in the browser tab on the computer that runs Otea (D-7dd254). The npm
// install has no desktop app, and nothing on the computer said an agent was waiting: two questions
// sat 45 minutes. localhost is a secure context, so the Notification API works there. The tab listens
// to the stream the desktop app listens to (/api/notify/stream: the same notices, the person's own
// choices of Preferencias › Avisos), and shows each as a notification while the tab is out of view.
// It covers only that: with every tab of Otea closed nothing arrives (the phone and the desktop app
// are for that), and the copy says so.

export const ON_KEY = 'otea.browserNotices';
export const ASKED_KEY = 'otea.browserNotices.asked';

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

// What the browser gives, injected so the rules can be tested without one.
export type BrowserEnv = {
  // The page has the Notification API.
  supported: boolean;
  // A secure context (https, or localhost).
  secure: boolean;
  // Running in the desktop app (Electron): it shows the system's notifications itself.
  electron: boolean;
  permission: NotificationPermission | 'unknown';
  requestPermission: () => Promise<NotificationPermission>;
  storage: Store;
};

const nothing: Store = {
  getItem: () => null,
  setItem: () => undefined,
  removeItem: () => undefined,
};

export function browserEnv(): BrowserEnv {
  const supported = typeof window !== 'undefined' && 'Notification' in window;
  let storage: Store = nothing;
  try {
    storage = window.localStorage;
  } catch {
    // Blocked site data: the choice is not kept.
  }
  return {
    supported,
    secure: typeof window !== 'undefined' && window.isSecureContext === true,
    electron: typeof navigator !== 'undefined' && isDesktopApp(navigator.userAgent),
    permission: supported ? Notification.permission : 'unknown',
    requestPermission: () => Notification.requestPermission(),
    storage,
  };
}

// Whether this page can show them itself: a secure page that has them, never the desktop app.
export function browserNoticesAvailable(env: BrowserEnv): boolean {
  return env.supported && env.secure && !env.electron;
}

const flag = (store: Store, key: string): boolean => {
  try {
    return store.getItem(key) !== null;
  } catch {
    return false;
  }
};

// Whether the person turned them on in this browser.
export function readOn(store: Store): boolean {
  try {
    return store.getItem(ON_KEY) === 'on';
  } catch {
    return false;
  }
}

// The preference changed in this page: the listener that follows the stream looks again.
export const CHANGED = 'otea-browser-notices';
export const announceBrowserNotices = (): void => {
  window.dispatchEvent(new Event(CHANGED));
};

export function turnOffBrowser(store: Store): void {
  try {
    store.removeItem(ON_KEY);
  } catch {
    // Nothing kept to drop.
  }
}

// Asks the browser (from the tap that turns them on: it asks only then) and keeps the choice only
// when it allows them.
export async function turnOnBrowser(env: BrowserEnv): Promise<'on' | 'blocked' | 'failed'> {
  let permission: NotificationPermission;
  try {
    permission = await env.requestPermission();
  } catch {
    return 'failed';
  }
  if (permission === 'denied') return 'blocked';
  if (permission !== 'granted') return 'failed';
  try {
    env.storage.setItem(ON_KEY, 'on');
  } catch {
    return 'failed';
  }
  return 'on';
}

// A notice the server tells, already in words (the same the desktop app reads).
export type BrowserNotice = { title: string; body: string; tag: string; url: string };

// A place of the desk, as a notice's url: its own project and a hash route. Anything else is the
// desk's front page, never another site.
const PLACE = /^(?:\/p\/[a-z0-9-]+)?\/#\//;

export function parseNotice(data: string): BrowserNotice | undefined {
  try {
    const { title, body, tag, url } = JSON.parse(data) as Partial<
      Record<keyof BrowserNotice, unknown>
    >;
    if (typeof title !== 'string' || typeof body !== 'string') return undefined;
    return {
      title,
      body,
      tag: typeof tag === 'string' ? tag : '',
      url: typeof url === 'string' && PLACE.test(url) ? url : '/#/',
    };
  } catch {
    return undefined;
  }
}

// A notice is shown while the tab is out of view (hidden, or another window has the focus): in view,
// the desk says it itself and a notification would only repeat it.
export function noticeToShow(
  notice: BrowserNotice | undefined,
  view: { hidden: boolean; focused: boolean },
): BrowserNotice | undefined {
  return notice && (view.hidden || !view.focused) ? notice : undefined;
}

// The one-time offer: something waited for the person while the tab was hidden, they have not turned
// them on, the browser has not blocked them, and they were not asked before.
export function promptDue(env: BrowserEnv, waitedHidden: boolean): boolean {
  return (
    waitedHidden &&
    browserNoticesAvailable(env) &&
    env.permission === 'default' &&
    !readOn(env.storage) &&
    !flag(env.storage, ASKED_KEY)
  );
}

export function markAsked(store: Store): void {
  try {
    store.setItem(ASKED_KEY, '1');
  } catch {
    // Asked again next time at worst.
  }
}

// Shows a notice as the browser's notification; a click brings the tab to the front, on the place.
export function showBrowserNotice(notice: BrowserNotice, go: (url: string) => void): void {
  const shown = new Notification(notice.title, {
    body: notice.body,
    ...(notice.tag ? { tag: notice.tag } : {}),
  });
  shown.onclick = () => {
    window.focus();
    go(notice.url);
    shown.close();
  };
}
