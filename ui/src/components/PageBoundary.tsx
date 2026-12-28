import { Component, type ReactNode } from 'react';
import { reportFault } from '../faults.ts';
import { t } from '../i18n/i18n.ts';
import { CrashReport } from '../report/CrashReport.tsx';

// The last net, round the whole page: a part that throws with no net of its own would take the
// page with it and leave it blank. It touches nothing the device keeps, so what was typed and kept
// is there after the reload.
export class PageBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  override componentDidCatch(error: unknown): void {
    reportFault(error);
  }

  override render(): ReactNode {
    if (!this.state.failed) return this.props.children;
    return (
      <main className="page-failed" role="alert" data-page-failed>
        <h1>{t('crash.title')}</h1>
        <p>{t('crash.body')}</p>
        <button type="button" className="btn primary" onClick={() => window.location.reload()}>
          {t('crash.reload')}
        </button>
        <CrashReport />
      </main>
    );
  }
}
