// «Enviar comentario» on the page that failed (PageBoundary). It reads nothing of the app's state,
// which is gone: only the address, the invitation and the window's own state. Anything that fails
// here leaves the page as it was, with its reload.
import { Component, type ReactNode } from 'react';
import { usePhone } from '../hooks.ts';
import { t } from '../i18n/i18n.ts';
import { Button } from '../kit/Button.tsx';
import { routeFromHash } from '../selection.ts';
import { openReport, useFlow, useReports } from './flow.ts';
import { ReportWindow } from './ReportHost.tsx';

function Entry() {
  const phone = usePhone();
  const state = useReports(0);
  const flow = useFlow();
  const invited = state?.available === true && state.invited;
  const open = () => {
    const route = routeFromHash(window.location.hash);
    void openReport({
      view: route.view,
      item: route.item !== undefined,
      width: window.innerWidth,
      height: window.innerHeight,
    });
  };
  return (
    <>
      {invited ? (
        <Button variant="quiet" onClick={open}>
          {t('report.send')}
        </Button>
      ) : null}
      {invited || flow.open ? <ReportWindow version={0} phone={phone} /> : null}
    </>
  );
}

class Net extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  override render(): ReactNode {
    return this.state.failed ? null : this.props.children;
  }
}

export function CrashReport() {
  return (
    <Net>
      <Entry />
    </Net>
  );
}
