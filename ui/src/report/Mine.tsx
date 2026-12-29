import type { MyReport, MyReports } from '../../../src/core/reports.ts';
import { language, t } from '../i18n/i18n.ts';

// «Mis reportes»: the person's own, one line each, newest first. What could not be read now is said
// as that, with when it was last read, never as how things stand.

const stateSaid = ({ state, version }: MyReport): string =>
  version && state === 'done'
    ? t('report.state.doneIn', { version })
    : version && state === 'in_progress'
      ? t('report.state.plannedFor', { version })
      : t(`report.state.${state}`);

const when = (at: number) =>
  new Date(at).toLocaleString(language(), {
    day: 'numeric',
    month: 'long',
    hour: 'numeric',
    minute: '2-digit',
  });

export function Mine({ mine }: { mine: MyReports | undefined }) {
  if (!mine || !('reports' in mine)) return null;
  return (
    <div className="rep-mine">
      {mine.outcome !== 'ok' && mine.at !== null ? (
        <p className="rep-stale" role="status">
          {t(mine.outcome === 'offline' ? 'report.mine.offline' : 'report.mine.unread', {
            when: when(mine.at),
          })}
        </p>
      ) : null}
      <ul>
        {mine.reports.map((report) => (
          <li className="rm-row" key={report.number} data-state={report.state}>
            <i aria-hidden="true" />
            {/* Its whole text is its tip while it is cut (kit/Tooltip). */}
            <span className="rep-title clamp">{report.title}</span>
            <span className="rep-state">{stateSaid(report)}</span>
            {report.reply ? <p className="rep-reply">{report.reply}</p> : null}
          </li>
        ))}
      </ul>
    </div>
  );
}
