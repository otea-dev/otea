import { t } from '../i18n/i18n.ts';
import { openWindow, rowShown, useCapsule, useUpdate } from './store.ts';
import { isNamed, isNewReady, shortVersion } from './view.ts';

// The row over Preferencias, in the rail's foot, once the capsule has said it and is over: the new
// version is ready (or only to download). It stays until the person updates, also after the app
// starts again. It is no count and waits for nothing: it adds to no badge, title or number. With
// the rail folded only its icon stands. Always in the page (so it can grow and close in place); its
// button is out of the tab order and the screen reader's reach while it is closed.
export function UpdateRow() {
  const view = useUpdate();
  const capsule = useCapsule();
  const shown = rowShown(view, capsule);
  const next = isNewReady(view) ? view.next : undefined;
  const named = !!view && isNamed(view);
  if (!view && !shown) return null;
  return (
    <div className="rail-update" data-show={shown || undefined} inert={!shown}>
      <div>
        <button
          type="button"
          className="ru-btn"
          aria-label={
            next
              ? named
                ? t('update.row.label', { version: shortVersion(next) })
                : t('update.row.labelNew')
              : undefined
          }
          data-tip={t('update.row.title')}
          onClick={() => openWindow({ of: 'next', done: false })}
        >
          <svg className="ic" viewBox="0 0 18 18" aria-hidden="true">
            <circle cx="9" cy="9" r="7.2" />
            <path d="M9 12.3V6M6.4 8.4L9 5.8l2.6 2.6" />
          </svg>
          <span className="ru-words">
            <b>{t('update.row.title')}</b>
            <small>
              {!next
                ? ''
                : !named
                  ? t('update.row.unnamed')
                  : t(
                      view?.npm
                        ? 'update.row.npm'
                        : view?.phase === 'link'
                          ? 'update.row.link'
                          : 'update.row.ready',
                      { version: shortVersion(next) },
                    )}
            </small>
          </span>
        </button>
      </div>
    </div>
  );
}
