// In the button's place after «Restart and update» found a newer version: what it is doing, how far
// it is, and a way to stop. Used by the window «What is new» and by Settings' offer.
import { t } from '../i18n/i18n.ts';
import { Button } from '../kit/Button.tsx';
import { desktopUpdate, type UpdateView } from './view.ts';

export function RestartNewer({ view }: { view: UpdateView & { next: string } }) {
  const bridge = desktopUpdate();
  return (
    <div className="wn-newer">
      <p className="wn-warn" role="status">
        {t('update.restart.newer', { version: view.next })}
      </p>
      <progress
        max={100}
        value={view.percent}
        aria-label={t('update.restart.progress', { version: view.next })}
      />
      <Button variant="text" onClick={() => void bridge?.cancelRestart?.()}>
        {t('update.restart.cancel')}
      </Button>
    </div>
  );
}
