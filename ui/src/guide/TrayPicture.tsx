import { t } from '../i18n/i18n.ts';
import { GuideMark } from './GuideMark.tsx';

// A drawing of where Otea stays when its window is closed, for the one moment whose thing is not on
// the page: the system's tray, with Otea's icon and the three entries of its menu. It is the guide's
// own picture (it says so to a screen reader), set at the corner of the window where the tray lies on
// this system (the top right on a Mac, the bottom right elsewhere); the real tray is the system's.
export function TrayPicture() {
  const mac = /Mac/i.test(navigator.userAgent);
  return (
    <div
      className="gd-tray"
      data-guide="tray"
      data-at={mac ? 'top' : 'bottom'}
      role="img"
      aria-label={t('guide.tray.picture')}
    >
      <div className="gd-tray-menu">
        <span>{t('guide.tray.open')}</span>
        <span>{t('guide.tray.switch')}</span>
        <i />
        <span className="gd-tray-quit">{t('guide.tray.quit')}</span>
      </div>
      <div className="gd-tray-bar">
        <GuideMark size={18} />
      </div>
    </div>
  );
}
