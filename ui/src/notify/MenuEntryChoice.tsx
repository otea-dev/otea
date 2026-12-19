import { useEffect, useState } from 'react';
import { t } from '../i18n/i18n.ts';
import { desktopPrefs, type MenuEntry } from './desktop-prefs.ts';

// The Linux AppImage's «add Otea to the applications menu» (its Window section): a switch whose
// state is what the app read from the disk, never a guess. Only an AppImage has it: anywhere else
// the app answers `unavailable` (or has no such call) and nothing is drawn. The person's own
// launcher of that name is never touched: it is said, with no switch.
export function MenuEntryChoice() {
  const [entry, setEntry] = useState<MenuEntry | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const prefs = desktopPrefs();
    if (!prefs?.menuEntry || !prefs.setMenuEntry) return undefined;
    let live = true;
    prefs
      .menuEntry()
      .then((answer) => live && setEntry(answer))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);
  if (!entry || entry.state === 'unavailable') return null;
  const on = entry.state === 'present';
  const change = (next: boolean) => {
    setFailed(false);
    void desktopPrefs()
      ?.setMenuEntry?.(next)
      .then((answer) => {
        setEntry(answer);
        setFailed(!answer.ok);
      })
      .catch(() => setFailed(true));
  };
  if (entry.state === 'foreign') {
    return (
      <p className="gnote" role="status">
        {t('menuEntry.taken')}
      </p>
    );
  }
  return (
    <div className="nchoices">
      <button
        type="button"
        role="switch"
        aria-checked={on}
        className="ntog"
        onClick={() => change(!on)}
      >
        <span className="nsw" aria-hidden="true" />
        <span className="ntx">
          {t('menuEntry.label')}
          <small>{t('menuEntry.hint')}</small>
        </span>
      </button>
      {failed ? (
        <p className="gnote nproblem" role="status">
          {t('menuEntry.failed')}
        </p>
      ) : null}
    </div>
  );
}
