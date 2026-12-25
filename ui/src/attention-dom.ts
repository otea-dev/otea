import { type Attention, attentionFrame, attentionTitle, FAVICONS } from './attention.ts';
import { isDesktopApp } from './notify/offer.ts';

// The installed app's icon says the count too (the Badging API: a phone's home screen, a desktop's
// dock or taskbar), as the one thing a phone's title cannot carry. The same number the tab bar and
// `otea pending` give; where the browser has no badge it does nothing.
type Badging = {
  setAppBadge?: (count: number) => Promise<void>;
  clearAppBadge?: () => Promise<void>;
};

// In the desktop app on Windows the app draws the taskbar's number itself, and Electron answers this
// API by drawing one of its own in the same place: the icon said 13 in one colour and «9+» in
// another, whichever wrote last.
const drawsItsOwn = (agent: string): boolean => isDesktopApp(agent) && /\bWindows\b/.test(agent);

function badgeApp(count: number): void {
  if (drawsItsOwn(navigator.userAgent)) return;
  const app = navigator as Navigator & Badging;
  const done = count > 0 ? app.setAppBadge?.(count) : app.clearAppBadge?.();
  done?.catch(() => undefined);
}

// The tab carries the attention too: the title counts what waits for you, and the favicon swaps to
// the frame's file (a favicon is a file: it swaps, it does not animate). A desktop shell reads both
// off the page it hosts. `where`: the project open and whether this is the phone, for the title.
export function applyAttention(
  attention: Attention,
  where: { project?: string | undefined; phone?: boolean } = {},
): void {
  document.title = attentionTitle(attention, where);
  // The count as the page holds it, wherever the phone's bar is covered (an open sheet) and its
  // title says none: a probe or a shell reads this, never a default of 0 (batch rc11, u2, G3).
  document.documentElement.dataset.yours = String(attention.yours);
  badgeApp(attention.yours);
  const icon = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
  const href = FAVICONS[attentionFrame(attention)];
  if (icon && icon.getAttribute('href') !== href) icon.setAttribute('href', href);
}
