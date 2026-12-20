import { t } from '../i18n/i18n.ts';
import { Button } from '../kit/Button.tsx';
import { useUpdate } from '../offline/use-updater.ts';

// The installed app stayed in front while a new version downloaded and took over: the page is the old
// one. One quiet line over Te toca and Asistente says so, with the one tap that brings the page into
// it (the page reloads by itself only when the app goes hidden, never while the person types). It is
// no toast, badge or count, and it takes no room when there is nothing to say.
export function UpdateReady() {
  const { view, now } = useUpdate();
  if (view.state !== 'ready') return null;
  return (
    <div className="upd-ready" role="status">
      <span>{t('version.new')}</span>
      <Button variant="text" size="sm" onClick={now}>
        {t('version.update')}
      </Button>
    </div>
  );
}
