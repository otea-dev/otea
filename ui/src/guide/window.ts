import { useEffect, useState } from 'react';

// What only the desktop app's window knows, for the on-screen guide: whether the person closed it to
// the system tray (desktop/src/main.ts keeps a yes or a no and the page's bridge `oteaDesktopWindow`
// says it, only on the desk's own page). A browser, the phone and a page of another site have no
// bridge: the answer is «no» and the guide offers nothing of the tray there. The answer is a
// boolean and nothing else is read from it.

export type WindowBridge = { closedToTray(): Promise<boolean> };

export const windowBridge = (): WindowBridge | undefined => {
  if (typeof window === 'undefined') return undefined;
  const bridge = (window as { oteaDesktopWindow?: unknown }).oteaDesktopWindow;
  return bridge !== null &&
    typeof bridge === 'object' &&
    typeof (bridge as WindowBridge).closedToTray === 'function'
    ? (bridge as WindowBridge)
    : undefined;
};

export type WindowFacts = { trayClosed: boolean; desktopApp: boolean };

// Asked when the page opens and each time the window comes back into sight (the window shown again
// from the tray), never on a clock.
export function useWindowFacts(): WindowFacts {
  const [facts, setFacts] = useState<WindowFacts>(() => ({
    trayClosed: false,
    desktopApp: windowBridge() !== undefined,
  }));
  useEffect(() => {
    const bridge = windowBridge();
    if (!bridge) return;
    let alive = true;
    const ask = () => {
      if (document.visibilityState === 'hidden') return;
      bridge
        .closedToTray()
        .then((closed) => {
          if (alive) setFacts({ trayClosed: closed === true, desktopApp: true });
        })
        .catch(() => undefined);
    };
    ask();
    document.addEventListener('visibilitychange', ask);
    window.addEventListener('focus', ask);
    return () => {
      alive = false;
      document.removeEventListener('visibilitychange', ask);
      window.removeEventListener('focus', ask);
    };
  }, []);
  return facts;
}
