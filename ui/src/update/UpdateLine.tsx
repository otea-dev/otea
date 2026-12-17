import { t } from '../i18n/i18n.ts';
import { Button } from '../kit/Button.tsx';
import { openWindow, useUpdate } from './store.ts';
import { desktopUpdate, isNewReady } from './view.ts';

// What Configuración (and Preferencias › Acerca de) says of the update, in the one line of the
// version that runs (VersionLine: «Otea 0.11.0», the copy button, then this): only in the desktop
// app, which is the one place an update can be done. In a browser or on the phone there is no view,
// so this says nothing and offers nothing.

// The words after the version, in its line: that it is the latest, that a new one is on its way, or
// that looking did not work; and «Qué trajo esta versión». With a new version ready it says nothing
// here: the offer below it does (UpdateOffer).
export function UpdateStatus() {
  const view = useUpdate();
  if (!view || isNewReady(view)) return null;
  const coming = (view.phase === 'available' || view.phase === 'downloading') && view.next;
  return (
    <>
      <span className="ver-state" role="status">
        {coming
          ? t('update.cfg.fetching')
          : view.phase === 'failed'
            ? t('update.cfg.failed')
            : t('update.cfg.latest')}
      </span>
      <Button
        variant="text"
        size="sm"
        className="ver-what"
        onClick={() => openWindow({ of: 'now', done: false })}
      >
        {t('update.cfg.what')}
      </Button>
    </>
  );
}

// A new version ready (or only to download): said once, with «Ver qué cambió» and the move.
export function UpdateOffer() {
  const view = useUpdate();
  if (!isNewReady(view)) return null;
  const bridge = desktopUpdate();
  const ready = view.phase === 'ready';
  return (
    <div className="ver-new">
      <div className="ver-new-t">
        <b>{t('update.cfg.new', { version: view.next })}</b>
        <span className="ver-new-m">
          {t(view.npm ? 'update.cfg.npm' : ready ? 'update.cfg.ready' : 'update.cfg.link')}
        </span>
      </div>
      <Button variant="text" onClick={() => openWindow({ of: 'next', done: false })}>
        {t('update.see')}
      </Button>
      {view.npm ? null : ready ? (
        <Button
          variant="primary"
          disabled={view.restarting === 'waiting'}
          onClick={() => void bridge?.restart()}
        >
          {t(view.restarting === 'waiting' ? 'update.finishing' : 'update.restart')}
        </Button>
      ) : (
        <Button variant="primary" onClick={() => void bridge?.openRelease()}>
          {t('update.download')}
        </Button>
      )}
    </div>
  );
}
