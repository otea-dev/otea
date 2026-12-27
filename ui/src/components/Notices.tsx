import { type ReactNode, useState } from 'react';
import { t } from '../i18n/i18n.ts';
import { Button } from '../kit/Button.tsx';

// The notices over a list, one at a time: the first that is due stands, the others wait behind «y N
// avisos más» and are all there on a tap. They stay drawn (a note that has yet to be seen is not seen while
// hidden), so none is lost. A notice that is not due draws nothing and takes no slot.
export type Notice = { key: string; due: boolean; node: ReactNode };

export function Notices({
  list,
  compact,
}: {
  list: readonly Notice[];
  // Work waits under them: each takes as little height as it can.
  compact: boolean;
}) {
  const [all, setAll] = useState(false);
  const due = list.filter((each) => each.due);
  return (
    <div className="notices" data-compact={compact || undefined}>
      {list.map((each) => (
        <div key={each.key} hidden={each.due && !all && each !== due[0]}>
          {each.node}
        </div>
      ))}
      {due.length > 1 ? (
        <Button variant="text" size="sm" aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? t('wboards.fewer') : t('notices.more', { count: due.length - 1 })}
        </Button>
      ) : null}
    </div>
  );
}
