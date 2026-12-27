import { useCallback } from 'react';
import { fetchRolePrompt } from '../api.ts';
import { useApp } from '../app/context.tsx';
import { useRemote } from '../hooks.ts';
import { t } from '../i18n/i18n.ts';
import { useCopy } from './AgentPrompt.tsx';

// The worker's text for a board nobody works, to copy into a new session: read before the tap, so
// the copy is the tap's own. The one button every surface that says «open an agent on this board»
// shows (Te espera, the item's page and the phone's).
export function WorkerCopy({
  board,
  className,
  short = false,
}: {
  board: string;
  className?: string;
  // Among several boards, each button says less, and its name says the board.
  short?: boolean;
}) {
  const load = useCallback(
    (signal: AbortSignal) => fetchRolePrompt('worker', { board }, signal),
    [board],
  );
  const prompt = useRemote(load, useApp().version, 'live');
  const text = prompt.status === 'ready' ? prompt.value.prompt : '';
  const [copied, copy] = useCopy(text);
  return (
    <button
      type="button"
      className={className ?? 'hb-te-dismiss'}
      disabled={text === ''}
      aria-label={short && !copied ? t('wboards.copyFor', { board }) : undefined}
      // Also on a row that opens something: the tap is the copy's alone.
      onClick={(event) => {
        event.stopPropagation();
        copy();
      }}
    >
      {copied ? t('hablar.te.worker.copied') : t(short ? 'wboards.copy' : 'hablar.te.worker.copy')}
    </button>
  );
}
