import { useCallback, useSyncExternalStore } from 'react';
import { providedUpdater, type UpdateView, watchUpdater } from './updater.ts';

const IDLE: UpdateView = { state: 'idle' };

// «Update now» for the screens: the installed app's own updater, or, where there is none (the
// local network over plain HTTP, the desktop app, a browser with no worker), a plain reload, which
// is all a page that nothing keeps needs to get the server's version.
export function useUpdate(): { view: UpdateView; now: () => void } {
  const view = useSyncExternalStore(
    (listener) => {
      let off = providedUpdater()?.subscribe(listener);
      const stop = watchUpdater(() => {
        off?.();
        off = providedUpdater()?.subscribe(listener);
        listener();
      });
      return () => {
        off?.();
        stop();
      };
    },
    () => providedUpdater()?.view() ?? IDLE,
    () => IDLE,
  );
  const now = useCallback(() => {
    const updater = providedUpdater();
    if (updater) void updater.now();
    else window.location.reload();
  }, []);
  return { view, now };
}
