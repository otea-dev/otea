import { describe, expect, it } from 'vitest';
import { type NotifyPlace, notifyOffer } from './offer.ts';

const phone: NotifyPlace = {
  target: 'device',
  key: 'BKEY',
  desktopApp: false,
  hasPush: true,
  platform: 'android',
  standalone: false,
  permission: 'default',
  browserNotices: false,
};

describe('notifyOffer', () => {
  it.each<[string, Partial<NotifyPlace>, ReturnType<typeof notifyOffer>]>([
    [
      'offers the desktop app its own notifications, on this computer',
      { target: 'desktop', key: null, desktopApp: true },
      'desktop',
    ],
    [
      'points a plain browser on this computer to the phone: that is where they arrive',
      { target: 'desktop', key: null },
      'on-phone',
    ],
    // D-7dd254 (real-n2): on the npm install nothing on the computer said an agent was waiting.
    // localhost is a secure context: the desk's own tab can show them, while it is open.
    [
      'offers the browser on this computer its own notifications, where it can show them',
      { target: 'desktop', key: null, browserNotices: true },
      'browser',
    ],
    [
      'says when they were blocked in the browser on this computer',
      { target: 'desktop', key: null, browserNotices: true, permission: 'denied' },
      'browser-blocked',
    ],
    [
      'keeps the desktop app on the system’s own notifications, whatever the browser can do',
      { target: 'desktop', key: null, desktopApp: true, browserNotices: true },
      'desktop',
    ],
    ['offers push to a phone on HTTPS', {}, 'push'],
    [
      'explains a phone on the local network’s plain HTTP needs HTTPS',
      { key: null },
      'needs-https',
    ],
    [
      'explains an iPhone needs Otea on its home screen first',
      { platform: 'ios', hasPush: false },
      'needs-home-screen',
    ],
    [
      'offers push to an iPhone with Otea on its home screen',
      { platform: 'ios', standalone: true },
      'push',
    ],
    ['says when this browser cannot receive them', { hasPush: false }, 'unsupported'],
    ['says when they were blocked', { permission: 'denied' }, 'blocked'],
  ])('%s', (_, over, offer) => {
    expect(notifyOffer({ ...phone, ...over })).toBe(offer);
  });
});
