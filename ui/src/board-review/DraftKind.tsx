import { useApp } from '../app/context.tsx';
import { boardDraftKind, useBoards } from '../board-studio/home/boards-store.ts';
import { t } from '../i18n/i18n.ts';

// «Tablero nuevo» or «Cambia uno en uso»: what the draft an agent handed in on a request is, said on
// the phone where the request shows (Te toca's row, the assistant's chips), and nowhere else: the
// desk goes on to Studio from the same request. Nothing for a request with no draft handed in.
export function DraftKind({ item }: { item: string }) {
  const app = useApp();
  useBoards(app.version);
  const kind = app.phone ? boardDraftKind(item) : null;
  if (!kind) return null;
  return (
    <span className={kind === 'change' ? 'br-chip you' : 'br-chip'} data-board-draft={kind}>
      {t(kind === 'change' ? 'br.kind.change' : 'br.kind.new')}
    </span>
  );
}
