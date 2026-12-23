import { useState } from 'react';
import { postAgentsMax } from '../api.ts';
import { t } from '../i18n/i18n.ts';
import { Icon, toast } from '../kit/index.ts';
import { useSaved } from '../saved.ts';

// The most agents the assistant may have at work at once, said and changed in one line: 1 to 9, and
// past 9 no limit. The same line in Settings and at the foot of the agents' menu.

const MOST = 9;

export function stepMax(max: number | null, by: 1 | -1): number | null {
  if (max === null) return by === -1 ? MOST : null;
  const next = max + by;
  return next > MOST ? null : Math.max(1, next);
}

export function AgentsMax({ max, canChange }: { max: number | null; canChange: boolean }) {
  const [shown, save] = useSaved(max);
  const [busy, setBusy] = useState(false);
  const step = (by: 1 | -1) => {
    const next = stepMax(shown, by);
    setBusy(true);
    postAgentsMax(next).then(
      () => {
        save(next);
        setBusy(false);
      },
      (error: unknown) => {
        setBusy(false);
        toast({ msg: error instanceof Error ? error.message : String(error), fail: 'agents' });
      },
    );
  };
  return (
    <div className="link-max">
      <span aria-live="polite">
        {shown === null ? t('link.max.none') : t('link.max.upTo', { max: shown })}
      </span>
      {canChange ? (
        <span className="link-step">
          <button
            type="button"
            aria-label={t('link.max.less')}
            disabled={busy || shown === 1}
            onClick={() => step(-1)}
          >
            <Icon name="minus" />
          </button>
          <button
            type="button"
            aria-label={t('link.max.more')}
            disabled={busy || shown === null}
            onClick={() => step(1)}
          >
            <Icon name="plus" />
          </button>
        </span>
      ) : null}
    </div>
  );
}
