import { useEffect, useState } from 'react';
import { postGuideOn } from '../api.ts';
import { useApp } from '../app/context.tsx';
import { t } from '../i18n/i18n.ts';

// The one switch of the on-screen guides, in Preferences and on the guide's page: the server's answer
// (it is the person's, kept for this computer) with the tap shown at once until that answer comes.
export function GuideSwitch({ hint = true }: { hint?: boolean }) {
  const app = useApp();
  const server = app.guide?.on;
  const [asked, setAsked] = useState<boolean | undefined>(undefined);
  // What the server says takes over as soon as it says it (another tab, or the box's «Apagar»).
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new answer from the server ends the wait
  useEffect(() => setAsked(undefined), [server]);
  const on = asked ?? server ?? true;
  const canWrite = app.session.canWrite && app.guide !== undefined;
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      className="ntog gs-sw"
      disabled={!canWrite}
      onClick={() => {
        setAsked(!on);
        void postGuideOn(!on).catch(() => setAsked(undefined));
      }}
    >
      <span className="nsw" aria-hidden="true" />
      <span className="ntx">
        {t('guide.page.switch')}
        {hint ? (
          <small className="gs-sw-hint">{t(on ? 'guide.page.hintOn' : 'guide.page.hintOff')}</small>
        ) : null}
      </span>
    </button>
  );
}
