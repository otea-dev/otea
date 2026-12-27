import { useCallback, useEffect, useRef, useState } from 'react';
import { useApp } from '../app/context.tsx';
import {
  browserStore,
  dismissHint,
  hintDismissed,
  hintSeen,
  isStandalone,
  knownInstalled,
  noteHintSeen,
  noteInstalled,
  platformOf,
} from '../home-screen.ts';
import { type PlainKey, t } from '../i18n/i18n.ts';
import { Button } from '../kit/index.ts';
import { type InstallOffer, installOffer } from './install-offer.ts';
import { canPromptInstall, onInstallPrompt, promptInstall } from './register.ts';

// The phone's first open in the browser: a quiet note in the header of Te toca, «Instalar Otea en tu
// inicio», in the page's own flow (it was a card over the page's foot, over the rows and the
// composer: field study 5). With the browser's own prompt it installs in one tap; elsewhere it
// gives this browser's steps. Dismissed once, it stays gone on this browser (Preferencias offers it
// again); inside the installed app it never shows, and a phone on its side has no room for it (it is
// not counted as seen there, so it comes on the next open). On iPhone it says notifications need
// Otea on the Home Screen.

const STEPS: Record<Exclude<InstallOffer, 'none' | 'prompt'>, PlainKey> = {
  ios: 'install.ios',
  android: 'install.android',
  other: 'install.other',
};

export type InstallBannerViewProps = {
  offer: InstallOffer;
  onInstall: () => void;
  onDismiss: () => void;
  // The install button found no browser prompt: say so above the steps.
  manual?: boolean;
  // The banner is on screen (it has a height): it shows once.
  onSeen?: () => void;
  // Work waits under it: only its title and buttons, the steps on a tap.
  compact?: boolean;
};

export function InstallBannerView({
  offer,
  onInstall,
  onDismiss,
  manual = false,
  onSeen,
  compact = false,
}: InstallBannerViewProps) {
  const box = useRef<HTMLElement>(null);
  const [open, setOpen] = useState(false);
  const short = compact && !open && !manual;
  const shown = offer !== 'none';
  // Only a banner with a height counts as seen: a screen that hides it (a phone on its side) leaves
  // it at 0, and it is still due on the next open.
  useEffect(() => {
    const el = box.current;
    if (!shown || !el) return;
    const measure = () => {
      if (el.offsetHeight > 0) onSeen?.();
    };
    measure();
    const seen = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    seen?.observe(el);
    return () => seen?.disconnect();
  }, [shown, onSeen]);
  if (!shown) return null;
  return (
    <aside
      ref={box}
      className="install-banner"
      data-compact={short || undefined}
      aria-labelledby="install-banner-title"
    >
      <h2 id="install-banner-title">{t('install.title')}</h2>
      {manual ? <p role="status">{t('install.manual')}</p> : null}
      {short ? null : (
        <>
          <p>{offer === 'prompt' ? t('install.prompt') : t(STEPS[offer])}</p>
          {offer === 'ios' ? <p className="install-note">{t('install.iosPair')}</p> : null}
          {offer === 'ios' ? <p className="install-note">{t('install.iosPush')}</p> : null}
          {offer === 'prompt' ? null : <p className="install-note">{t('install.again')}</p>}
        </>
      )}
      <div className="install-acts">
        {offer === 'prompt' ? (
          <Button size="sm" variant="primary" onClick={onInstall}>
            {t('install.install')}
          </Button>
        ) : short ? (
          <Button size="sm" variant="primary" onClick={() => setOpen(true)}>
            {t('install.how')}
          </Button>
        ) : null}
        <Button size="sm" variant="quiet" onClick={onDismiss}>
          {offer === 'prompt' ? t('install.later') : t('home.dismiss')}
        </Button>
      </div>
    </aside>
  );
}

export function InstallBanner() {
  return useInstallBanner();
}

// The banner to show, or null where there is none. Nothing to offer where there is no browser (a
// page drawn to markup).
export function useInstallBanner(compact = false) {
  const app = useApp();
  const browser = typeof window !== 'undefined';
  // Dismissed by the person, or already on screen on an earlier load: either way it is not due.
  // What this load shows is decided once, so the banner stays while it is read.
  const [dismissed, setDismissed] = useState(
    () => browser && (hintDismissed(browserStore()) || hintSeen(browserStore())),
  );
  const noteSeen = useCallback(() => noteHintSeen(browserStore()), []);
  const [canPrompt, setCanPrompt] = useState(canPromptInstall);
  const standalone = browser && isStandalone(window.matchMedia, navigator);
  const [installed, setInstalled] = useState(() => browser && knownInstalled(browserStore()));
  useEffect(() => onInstallPrompt(() => setCanPrompt(canPromptInstall())), []);
  // Running installed, or installed just now: the browser tab never offers it again.
  useEffect(() => {
    if (standalone) noteInstalled(browserStore());
    const done = () => {
      noteInstalled(browserStore());
      setInstalled(true);
    };
    window.addEventListener('appinstalled', done);
    return () => window.removeEventListener('appinstalled', done);
  }, [standalone]);
  // The browser had no prompt to open after all: the banner stays, with this browser's steps.
  const [byHand, setByHand] = useState(false);
  if (!browser) return null;
  const platform = platformOf(navigator.userAgent, navigator.maxTouchPoints);
  const offer = installOffer({
    phone: app.phone,
    standalone,
    installed,
    platform,
    canPrompt,
    dismissed,
  });
  const dismiss = () => {
    dismissHint(browserStore());
    setDismissed(true);
  };
  if (offer === 'none') return null;
  return (
    <InstallBannerView
      offer={offer === 'prompt' && byHand ? platform : offer}
      compact={compact}
      manual={byHand}
      onInstall={() => {
        void promptInstall().then((opened) => {
          if (opened) dismiss();
          else setByHand(true);
        });
      }}
      onDismiss={dismiss}
      onSeen={noteSeen}
    />
  );
}
