import { useState } from 'react';
import { setAssistantAgents } from '../api.ts';
import { t } from '../i18n/i18n.ts';
import { Button, toast } from '../kit/index.ts';
import type { ProjectSettings } from '../types.ts';

type Mode = ProjectSettings['assistantAgents'];

const MODES = ['yes', 'ask', 'no'] as const;

// Configuración › You: whether the assistant may start agent sessions (workers, the refiner) on its
// own. Yes keeps what it always did, and it then says so in Talk each time; ask has it ask first, with
// one tap; no has it start none and hand over the text to paste into a session you open (D-83cf99).
export function AssistantAgentsSetting({
  value,
  canWrite,
  onChanged,
}: {
  value: Mode;
  canWrite: boolean;
  onChanged: () => void;
}) {
  const [picked, setPicked] = useState<Mode | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const shown = picked ?? value;
  const choose = (mode: Mode) => {
    if (busy || mode === shown) return;
    setBusy(true);
    setAssistantAgents(mode).then(
      () => {
        setPicked(mode);
        setBusy(false);
        onChanged();
      },
      (error: unknown) => {
        setBusy(false);
        toast({ msg: error instanceof Error ? error.message : String(error), fail: 'agents' });
      },
    );
  };
  return (
    <div className="aa-setting">
      <p className="pj-hint">{t('assistantAgents.text')}</p>
      <div className="aa-choices" role="radiogroup" aria-label={t('assistantAgents.aria')}>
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
            {t(`assistantAgents.${mode}`)}
          </Button>
        ))}
      </div>
      <p className="pj-hint" data-on="">
        {t(`assistantAgents.${shown}.says`)}
      </p>
      <p className="pj-hint">{t('assistantAgents.forNext')}</p>
    </div>
  );
}
