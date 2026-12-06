import { useEffect, useState } from 'react';
import { fetchProjectSettings, setMergeCheck } from '../api.ts';
import { useApp } from '../app/context.tsx';
import { t } from '../i18n/i18n.ts';
import { Button, toast } from '../kit/index.ts';

// Under the warning «the project has no check command»: when the project's own files say how it checks
// itself (a lockfile and a check or test script, src/app/check-suggestion.ts), the desk offers that
// command, and one tap confirms it. It is never set without that tap, and only from this computer's
// desk (a phone or an agent cannot set it).
export function CheckOffer() {
  const app = useApp();
  const [suggested, setSuggested] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const canConfigure = app.session.canConfigure;
  useEffect(() => {
    if (!canConfigure) return;
    const abort = new AbortController();
    fetchProjectSettings(abort.signal).then(
      ({ mergeCheck }) => setSuggested(mergeCheck.command === null ? mergeCheck.suggested : null),
      () => {
        // No offer; Settings still has the field.
      },
    );
    return () => abort.abort();
  }, [canConfigure]);
  if (suggested === null) return null;
  return (
    <span className="check-offer" data-check-offer="">
      <Button
        size="sm"
        variant="primary"
        disabled={busy}
        onClick={() => {
          setBusy(true);
          setMergeCheck({ command: suggested }).then(
            () => {
              setSuggested(null);
              toast({ msg: t('mergeCheck.saved', { command: suggested }) });
            },
            (error: unknown) => {
              setBusy(false);
              toast({ msg: error instanceof Error ? error.message : String(error) });
            },
          );
        }}
      >
        {t('mergeCheck.use', { command: suggested })}
      </Button>
    </span>
  );
}
