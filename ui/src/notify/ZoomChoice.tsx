import { useEffect, useState } from 'react';
import { t } from '../i18n/i18n.ts';
import { desktopPrefs } from './desktop-prefs.ts';

type Move = 'in' | 'out' | 'reset';

// The desktop app's zoom (its Window section): the value, a step each way and the way back to
// 100 %. Only the app has one: a browser zooms on its own, and an app older than this page says
// nothing, so nothing is drawn.
export function ZoomChoice() {
  const [percent, setPercent] = useState<number | null>(null);
  useEffect(() => {
    const prefs = desktopPrefs();
    if (!prefs?.zoom || !prefs.moveZoom) return undefined;
    let live = true;
    prefs
      .zoom()
      .then((value) => live && setPercent(value))
      .catch(() => undefined);
    // The keys and the wheel change it while this page is open.
    const off = prefs.onZoom?.((value) => live && setPercent(value));
    return () => {
      live = false;
      off?.();
    };
  }, []);
  if (percent === null) return null;
  return <ZoomRow percent={percent} onMove={(move) => void makeMove(move, setPercent)} />;
}

function makeMove(move: Move, set: (percent: number) => void): Promise<void> {
  return (
    desktopPrefs()
      ?.moveZoom?.(move)
      .then(set)
      .catch(() => undefined) ?? Promise.resolve()
  );
}

export function ZoomRow({ percent, onMove }: { percent: number; onMove: (move: Move) => void }) {
  return (
    <div className="nzoom">
      <div className="nzoom-words">
        <span className="nzoom-label">{t('zoom.label')}</span>
        <small className="nzoom-hint">{t('zoom.hint')}</small>
      </div>
      <div className="nzoom-ctl">
        <button
          type="button"
          className="nzoom-step"
          aria-label={t('zoom.out')}
          disabled={percent <= 50}
          onClick={() => onMove('out')}
        >
          −
        </button>
        <output className="nzoom-value" aria-live="polite">
          {percent} %
        </output>
        <button
          type="button"
          className="nzoom-step"
          aria-label={t('zoom.in')}
          disabled={percent >= 300}
          onClick={() => onMove('in')}
        >
          +
        </button>
        <button
          type="button"
          className="plink nzoom-reset"
          disabled={percent === 100}
          onClick={() => onMove('reset')}
        >
          {t('zoom.reset')}
        </button>
      </div>
    </div>
  );
}
