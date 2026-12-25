import { useEffect, useState } from 'react';
import { t } from '../i18n/i18n.ts';
import { Button } from '../kit/Button.tsx';
import { askCut, hasCut, useLook } from './Cut.tsx';
import { checkedLabel } from './look.ts';
import { RestartNewer } from './RestartNewer.tsx';
import { lookForUpdates, openWindow, useLookError, useLooking, useUpdate } from './store.ts';
import { desktopUpdate, isNamed, isNewReady, isOffered, type UpdateView } from './view.ts';

// What Configuración (and Preferencias › Acerca de) says of the update, in the one line of the
// version that runs (VersionLine: «Otea 0.11.0», the copy button, then this): only in the desktop
// app, which is the one place an update can be done. In a browser or on the phone there is no view,
// so this says nothing and offers nothing.

// The words after the version, in its line: that it is the latest, that a new one is on its way, or
// that looking did not work; and «Qué trajo esta versión». With a new version ready it says nothing
// here: the offer below it does (UpdateOffer).
export function UpdateStatus() {
  const view = useUpdate();
  const asking = useLooking();
  const lookError = useLookError();
  const now = useMinute();
  if (!view) return null;
  const ready = isNewReady(view);
  const coming = (view.phase === 'available' || view.phase === 'downloading') && view.next;
  const looking = asking || view.looking === true || view.phase === 'checking';
  // What failed: a version that was found and did not download (the look answered), or a look that did
  // not answer (the source said so, or its answer never came back).
  const downloadFailed = view.phase === 'failed' && view.next !== undefined;
  const failed =
    view.lookFailed === true || lookError || (view.phase === 'failed' && !downloadFailed);
  // Only what is true: a look in progress, a download on its way or one that failed, a look that did
  // not answer, or the latest version with the time of the look that said so. Nothing is claimed of
  // a version no look has answered, and «the latest» is never said after one that failed.
  let said: string | undefined;
  // While a tap downloads a newer one, the offer below says it (UpdateOffer).
  if (view.restarting === 'newer') said = undefined;
  else if (looking) said = t('update.look.looking');
  else if (coming) said = t('update.coming', { version: coming });
  else if (ready) said = undefined;
  else if (downloadFailed && !lookError) {
    said = `${t('update.cfg.downloadFailed', { version: view.next ?? '' })} ${t(view.look ? 'update.look.retryDownload' : 'update.look.retryLater')}`;
  } else if (failed)
    said = `${t('update.cfg.failed')}${view.look ? ` ${t('update.look.again')}` : ''}`;
  else if (view.phase === 'none' && view.checkedAt !== undefined) {
    const when = checkedLabel(view.checkedAt, now);
    if (when) said = `${t('update.cfg.latest')} · ${when}`;
  }
  const far = !looking && coming && view.restarting !== 'newer' ? view.percent : undefined;
  return (
    <>
      {view.look ? (
        <Button
          variant="quiet"
          size="sm"
          className="ver-look"
          disabled={looking || !!coming || view.restarting !== undefined}
          aria-busy={looking}
          onClick={() => void lookForUpdates()}
        >
          {t('update.look')}
        </Button>
      ) : null}
      {/* Its own row, as tall as one line whatever it says: the words come and go without moving the
          line above or what is under it. */}
      <span className="ver-sub">
        <span className="ver-state" role="status">
          {said}
        </span>
        {/* How far it is, outside what a reader is told of: it would hear a hundred numbers. */}
        {far === undefined ? null : (
          <span className="ver-far" aria-hidden="true">
            {far}%
          </span>
        )}
        {ready ? null : (
          <Button
            variant="text"
            size="sm"
            className="ver-what"
            onClick={() => openWindow({ of: 'now', done: false })}
          >
            {t('update.cfg.what')}
          </Button>
        )}
      </span>
    </>
  );
}

// The clock the line's «checked at» is read against: it moves once a minute, so «just now» does not
// stay on the screen for an hour.
function useMinute(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

const restartLabel = (restarting: UpdateView['restarting']) =>
  restarting === 'checking'
    ? 'update.restart.checking'
    : restarting === 'waiting'
      ? 'update.finishing'
      : 'update.restart';

// A new version ready (or only to download): said once, with «Ver qué cambió» and the move.
export function UpdateOffer() {
  const view = useUpdate();
  const { looking, look } = useLook();
  // This line lists nothing: with agents' processes to cut, the window opens and lists them.
  const restart = async () => {
    const asked = await look(askCut);
    if (!asked) return;
    if (asked.read && hasCut(asked.read)) openWindow({ of: 'next', done: false });
    else await desktopUpdate()?.restart();
  };
  if (!isOffered(view)) return null;
  const bridge = desktopUpdate();
  const ready = view.phase === 'ready';
  if (view.restarting === 'newer') {
    return (
      <div className="ver-new">
        <RestartNewer view={view} />
      </div>
    );
  }
  return (
    <div className="ver-new">
      <div className="ver-new-t">
        <b>
          {isNamed(view) ? t('update.cfg.new', { version: view.next }) : t('update.cfg.newUnnamed')}
        </b>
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
          disabled={looking || view.restarting !== undefined}
          onClick={() => void restart()}
        >
          {t(looking ? 'update.restart.reading' : restartLabel(view.restarting))}
        </Button>
      ) : (
        <Button variant="primary" onClick={() => void bridge?.openRelease()}>
          {t('update.download')}
        </Button>
      )}
    </div>
  );
}
