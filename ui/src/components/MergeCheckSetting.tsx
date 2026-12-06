import { type FormEvent, useState } from 'react';
import { setMergeCheck } from '../api.ts';
import { t } from '../i18n/i18n.ts';
import { Button, toast } from '../kit/index.ts';
import type { ProjectSettings } from '../types.ts';

type Check = ProjectSettings['mergeCheck'];

// Configuración › You: the command Otea runs, in a clean worktree of its own, on the merge of main
// into work you approved, before your approval may carry over that merge instead of asking you again
// (src/app/merge-check.ts). With none set, no approval carries over a merge: you review it again.
export function MergeCheckSetting({
  value,
  canWrite,
  onChanged,
}: {
  value: Check;
  canWrite: boolean;
  onChanged: () => void;
}) {
  const [command, setCommand] = useState(value.command ?? '');
  const [seconds, setSeconds] = useState(String(value.timeoutSeconds));
  const [busy, setBusy] = useState(false);
  const save = (next: { command: string | null; timeoutSeconds?: number }) => {
    setBusy(true);
    setMergeCheck(next).then(
      () => {
        setBusy(false);
        onChanged();
      },
      (error: unknown) => {
        setBusy(false);
        toast({ msg: error instanceof Error ? error.message : String(error) });
      },
    );
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const wait = Number(seconds);
    save({
      command: command.trim() === '' ? null : command.trim(),
      ...(Number.isFinite(wait) && wait >= 1 ? { timeoutSeconds: wait } : {}),
    });
  };
  const clear = () => {
    setCommand('');
    save({ command: null });
  };
  return (
    <form className="tp-setting mc-setting" onSubmit={submit}>
      <p className="pj-hint">{t('mergeCheck.text')}</p>
      <label className="t-label" htmlFor="merge-check-command">
        {t('mergeCheck.command')}
      </label>
      <input
        id="merge-check-command"
        className="pj-input"
        value={command}
        placeholder="npm ci && npm test"
        spellCheck={false}
        disabled={!canWrite || busy}
        onChange={(event) => setCommand(event.target.value)}
      />
      <label className="t-label" htmlFor="merge-check-seconds">
        {t('mergeCheck.seconds')}
      </label>
      <input
        id="merge-check-seconds"
        className="pj-input mc-seconds"
        inputMode="numeric"
        value={seconds}
        disabled={!canWrite || busy}
        onChange={(event) => setSeconds(event.target.value)}
      />
      {value.command === null && value.suggested !== null && canWrite ? (
        <div className="pj-form-actions" data-suggested="">
          <Button
            size="sm"
            variant="primary"
            disabled={busy}
            onClick={() => save({ command: value.suggested })}
          >
            {t('mergeCheck.use', { command: value.suggested })}
          </Button>
          <span className="pj-hint">{t('mergeCheck.suggested')}</span>
        </div>
      ) : null}
      <div className="pj-form-actions">
        <Button
          type="submit"
          variant="primary"
          size="sm"
          disabled={
            !canWrite ||
            busy ||
            (command.trim() === (value.command ?? '') && Number(seconds) === value.timeoutSeconds)
          }
        >
          {t('mergeCheck.save')}
        </Button>
        {value.command === null ? null : (
          <Button size="sm" variant="quiet" disabled={!canWrite || busy} onClick={clear}>
            {t('mergeCheck.clear')}
          </Button>
        )}
      </div>
      <p className="pj-hint" data-on="">
        {value.command === null ? t('mergeCheck.none') : t('mergeCheck.set')}
      </p>
    </form>
  );
}
