import { useEffect, useState } from 'react';
import { t } from '../../i18n/i18n.ts';
import { IconButton } from '../../kit/Button.tsx';
import { Icon } from '../../kit/Icon.tsx';
import type { Route } from '../../selection.ts';
import { forgetWayBack, type WayBack, wayBack } from './prefs.ts';

// The way back to «Te toca, en todos» from the project you opened something of from it. It stands
// until you take it, close it, or reach the list by another road.

export function useWayBack(
  project: string | undefined,
  route: Route,
): { back: WayBack | undefined; close: () => void } {
  const [closed, setClosed] = useState(false);
  const onList = route.view === 'projects' && !route.list;
  // Whichever project's list it is: the way back names the project you left for, not this one.
  useEffect(() => {
    if (onList) forgetWayBack();
  }, [onList]);
  const close = () => {
    forgetWayBack();
    setClosed(true);
  };
  return { back: closed || onList ? undefined : wayBack(project), close };
}

export function WayBackBar({ back, close }: { back: WayBack; close: () => void }) {
  return (
    <nav className="back-bar" aria-label={t('all.back.aria')}>
      <a className="btn quiet sm" href={back.from}>
        <Icon name="left" />
        {t('all.back')}
      </a>
      <IconButton aria-label={t('all.back.close')} data-tip={t('all.back.close')} onClick={close}>
        <Icon name="x" />
      </IconButton>
    </nav>
  );
}
