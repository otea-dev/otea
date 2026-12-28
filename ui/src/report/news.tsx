// «Esta versión incluye algo que reportaste»: what the server says this version brings of the
// person's own reports, read once for the card and for the update's own moment (UpdateHost), so
// they never say two things. The server keeps what was told, for every tab, the app and the phone.
import { type ReactNode, useEffect, useSyncExternalStore } from 'react';
import type { ReportNews } from '../../../src/core/reports.ts';
import { fetchReportNews, tellReportNews } from '../api.ts';
import { t } from '../i18n/i18n.ts';
import { Button } from '../kit/Button.tsx';
import { openWindow, useUpdate } from '../update/store.ts';

// Undefined: not read yet.
let news: ReportNews | undefined;
const watching = new Set<() => void>();
let reading = 0;

function take(next: ReportNews): void {
  news = next;
  for (const tell of watching) tell();
}

const watch = (tell: () => void) => {
  watching.add(tell);
  return () => {
    watching.delete(tell);
  };
};

const useNews = (): ReportNews | undefined =>
  useSyncExternalStore(
    watch,
    () => news,
    () => news,
  );

async function read(): Promise<void> {
  const mine = ++reading;
  // No answer, or not one, is nothing to say.
  const next = await fetchReportNews(new AbortController().signal).catch(() => null);
  if (mine === reading) take(next && Array.isArray(next.reports) ? next : null);
}

// Reads it, and again with each change of the project (told on another device, a look that found
// something).
export function useReadNews(version: number): ReportNews | undefined {
  // biome-ignore lint/correctness/useExhaustiveDependencies: read again on each change
  useEffect(() => {
    void read();
  }, [version]);
  return useNews();
}

// The card, or null where there is nothing to say. It is in the page's flow, never over it.
export function useReportNote(): ReactNode {
  const said = useNews();
  const update = useUpdate();
  if (!said) return null;
  const words = update?.current === said.version && update.now.state === 'ok';
  const told = () => {
    reading += 1;
    take(null);
    void tellReportNews(said.reports.map((each) => each.number)).catch(() => {});
  };
  return (
    <aside className="repnews" aria-label={t('report.news.title')}>
      <div className="rn-head">
        <small>Otea {said.version}</small>
        <b>{t('report.news.title')}</b>
      </div>
      <ul>
        {said.reports.map((each) => (
          <li className="rn-item" key={each.number}>
            {each.title}
          </li>
        ))}
      </ul>
      <div className="pn-acts">
        {words ? (
          <Button
            variant="primary"
            size="sm"
            onClick={() => {
              told();
              openWindow({ of: 'now', done: false });
            }}
          >
            {t('report.news.see')}
          </Button>
        ) : null}
        <Button variant={words ? 'quiet' : 'primary'} size="sm" onClick={told}>
          {t('report.news.ok')}
        </Button>
      </div>
    </aside>
  );
}

export function resetNews(): void {
  reading += 1;
  news = undefined;
}
