import type { NotifyPrefs } from '../../../src/core/notify/planner.ts';
import type { Platform } from '../home-screen.ts';

// What Preferencias › Avisos offers here. Notifications reach the phone (Web Push, which browsers
// allow only on HTTPS, and on iPhone only to an app on the home screen) and the desktop app (the
// system's own notifications). A plain browser on this computer is neither: it says where they
// come (the phone).

// GET /api/notify: whose notices, the key to subscribe with, and what they are told.
export type NotifyView = {
  target: 'device' | 'desktop';
  key: string | null;
  subscribed: boolean;
  // Lost without the device choosing it (its push service said gone, or the phone found it lost).
  lost?: boolean;
  prefs: NotifyPrefs;
};

export type NotifyPlace = {
  // Whose notices the server says these are (GET /api/notify).
  target: 'device' | 'desktop';
  // The key to subscribe with: given only to a paired device on HTTPS.
  key: string | null;
  // Running in the desktop app (Electron).
  desktopApp: boolean;
  // This browser has Web Push (PushManager on a service worker).
  hasPush: boolean;
  platform: Platform;
  // Opened from the home screen.
  standalone: boolean;
  permission: NotificationPermission | 'unknown';
  // This page can show notifications itself: a secure context with the Notification API (localhost
  // is one), outside the desktop app. A plain browser on the computer that runs Otea qualifies.
  browserNotices: boolean;
};

export type NotifyOffer =
  | 'desktop'
  // A browser on the computer that runs Otea shows them itself, while a tab of the desk is open
  // (D-7dd254); blocked says the browser refuses them.
  | 'browser'
  | 'browser-blocked'
  // A plain browser that cannot show them gets none itself: one line says where they arrive.
  | 'on-phone'
  | 'push'
  | 'needs-https'
  | 'needs-home-screen'
  | 'unsupported'
  | 'blocked';

export function notifyOffer(place: NotifyPlace): NotifyOffer | null {
  if (place.target === 'desktop') {
    if (place.desktopApp) return 'desktop';
    if (!place.browserNotices) return 'on-phone';
    return place.permission === 'denied' ? 'browser-blocked' : 'browser';
  }
  if (place.key === null) return 'needs-https';
  // Safari on iPhone has Web Push only for an app added to the home screen.
  if (place.platform === 'ios' && !place.standalone) return 'needs-home-screen';
  if (!place.hasPush) return 'unsupported';
  return place.permission === 'denied' ? 'blocked' : 'push';
}

export const isDesktopApp = (userAgent: string): boolean => /\bElectron\//.test(userAgent);
