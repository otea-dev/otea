import { useApp } from '../app/context.tsx';
import { useWorkspace } from '../app/workspace.ts';
import { t } from '../i18n/i18n.ts';
import { Icon } from '../kit/Icon.tsx';
import { openReport, useReports, type Where } from './flow.ts';

// «Enviar comentario», over Preferencias: the rail's button and the phone's row in Panel. There only
// while this computer is invited.

export function useInvited(): boolean {
  const state = useReports(useApp().version);
  return state?.available === true && state.invited;
}

// Where the person is, as a report of an error names it.
export function useWhere(): () => Where {
  const app = useApp();
  return () => ({
    view: app.route.view,
    item: app.route.item !== undefined,
    width: window.innerWidth,
    height: window.innerHeight,
  });
}

function Entry() {
  const where = useWhere();
  const folded = useWorkspace().folded;
  if (!useInvited()) return null;
  return (
    <button
      type="button"
      className="rep-btn"
      data-guide="report"
      aria-label={folded ? t('report.send') : undefined}
      data-tip={folded ? t('report.send') : undefined}
      onClick={() => void openReport(where())}
    >
      <Icon name="send" />
      <span className="lb">{t('report.send')}</span>
    </button>
  );
}

// The phone has no rail: nothing is read for a button nobody sees.
export function ReportEntry() {
  return useApp().phone ? null : <Entry />;
}
