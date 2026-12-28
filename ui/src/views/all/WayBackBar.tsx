import { useEffect, useState } from 'react';
import { projectIdOf } from '../../base.ts';
import { t } from '../../i18n/i18n.ts';
import { IconButton } from '../../kit/Button.tsx';
import { Icon } from '../../kit/Icon.tsx';
import { PROJECTS_HASH, type Route } from '../../selection.ts';
import type { ProjectOverview } from '../../types.ts';
import { forgetWayBack, type WayBack, wayBack } from './prefs.ts';

// The way back to every project's Te toca from the project you opened something of from it. It stands
// until you take it, close it, or reach the list by another road.

export function useWayBack(
  project: string | undefined,
  route: Route,
  // The projects as the desk has them, so a way back never leads to one that was deleted.
  projects?: readonly Pick<ProjectOverview, 'id'>[],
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
  const kept = closed || onList ? undefined : wayBack(project);
  const from = kept && projectIdOf(kept.from);
  const gone = !!from && !!projects && !projects.some((each) => each.id === from);
  // Then this project's own list is the way.
  return { back: kept && gone ? { ...kept, from: PROJECTS_HASH } : kept, close };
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
