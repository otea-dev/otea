import { useState } from 'react';
import { postComputerSwitch } from '../api.ts';
import { useApp } from '../app/context.tsx';
import { useWrite } from '../hooks.ts';
import { t } from '../i18n/i18n.ts';
import { Icon } from '../kit/Icon.tsx';
import { type ComputerRead, takeComputer, useComputer } from './store.ts';

// The one switch of the turns, in Configuración on the computer: one for the whole computer, off
// until the person turns it on.

export function TurnsSwitch({ read }: { read: ComputerRead }) {
  const app = useApp();
  const write = useWrite();
  const [asked, setAsked] = useState(false);
  const state = read.view?.state;
  const stands = state === 'on';
  // The tap shows at once, until the answer says what stands.
  const on = write.busy ? asked : stands;
  return (
    <>
      <button
        type="button"
        role="switch"
        aria-checked={on}
        className="ntog"
        data-guide="turns-switch"
        disabled={!app.session.canConfigure || state === undefined || state === 'unreadable'}
        onClick={() => {
          setAsked(!stands);
          write.run(async () => takeComputer(await postComputerSwitch(!stands)));
        }}
      >
        <span className="nsw" aria-hidden="true" />
        <span className="ntx">
          {t('computer.setting.switch')}
          <small>{t('computer.setting.hint')}</small>
        </span>
      </button>
      {state === undefined && read.failed ? (
        <p className="gnote nproblem" role="status">
          {t('computer.unreached')}
        </p>
      ) : null}
      {state === 'unreadable' ? (
        <p className="gnote nproblem" role="status">
          {t('computer.unreadable')}
        </p>
      ) : null}
      {write.error ? (
        <p className="gnote nproblem" role="alert">
          {write.error}
        </p>
      ) : null}
      {stands ? (
        <button type="button" className="plink" onClick={() => app.go({ view: 'computer' })}>
          <Icon name="right" />
          {t('computer.setting.see')}
        </button>
      ) : null}
    </>
  );
}

export function TurnsSetting() {
  return <TurnsSwitch read={useComputer(useApp().version)} />;
}
