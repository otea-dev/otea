import { useState } from 'react';
import { setPaperwork } from '../api.ts';
import { t } from '../i18n/i18n.ts';
import { Button, toast } from '../kit/index.ts';
import type { ProjectSettings } from '../types.ts';
import { RemoteAddedNote } from './RemoteAddedNote.tsx';

type Mode = ProjectSettings['paperwork']['mode'];

const MODES = ['otea', 'agent'] as const;

// Configuración › You: who does the project's paperwork (the agent's copy, the checks, landing what
// you approve). Each choice says what it does, in words that are true of it; the same one-tap
// answer as Otea's offer in Te toca (app/paperwork.ts). Yours alone: an agent cannot change it.
export function PaperworkSetting({
  value,
  remoteAdded = [],
  canWrite,
  onChanged,
}: {
  value: Mode;
  // A remote added after Otea first saw a repository, said here where landing by Otea is turned on.
  remoteAdded?: ProjectSettings['paperwork']['remoteAdded'];
  canWrite: boolean;
  onChanged: () => void;
}) {
  const [picked, setPicked] = useState<Mode | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const shown = picked ?? value;
  const choose = (mode: Mode) => {
    if (busy || mode === shown) return;
    setBusy(true);
    setPaperwork(mode).then(
      () => {
        setPicked(mode);
        setBusy(false);
        onChanged();
      },
      (error: unknown) => {
        setBusy(false);
        toast({ msg: error instanceof Error ? error.message : String(error), fail: 'paperwork' });
      },
    );
  };
  return (
    <div className="aa-setting">
      <p className="pj-hint">{t('paperwork.text')}</p>
      <div className="aa-choices" role="radiogroup" aria-label={t('paperwork.aria')}>
        {MODES.map((mode) => (
          <Button
            key={mode}
            size="sm"
            variant={shown === mode ? 'primary' : 'quiet'}
            role="radio"
            aria-checked={shown === mode}
            data-mode={mode}
            disabled={!canWrite || busy}
            onClick={() => choose(mode)}
          >
            {t(`paperwork.${mode}`)}
          </Button>
        ))}
      </div>
      <p className="pj-hint" data-on="">
        {t(`paperwork.${shown}.says`)}
      </p>
      <p className="pj-hint">{t('paperwork.forNext')}</p>
      <RemoteAddedNote items={remoteAdded} canWrite={canWrite} onChanged={onChanged} />
    </div>
  );
}
