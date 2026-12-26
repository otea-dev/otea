import { type MouseEvent, useState } from 'react';
import type { WorkerBoard } from '../../../src/core/pending.ts';
import { t } from '../i18n/i18n.ts';
import { hashOf } from '../selection.ts';
import { WorkerCopy } from './WorkerCopy.tsx';

// How many boards are named before «and N more», so many boards never fill the screen.
const SHOWN = 3;

// Its taps are its own: it often sits inside a row that opens something.
const still = (event: MouseEvent) => event.stopPropagation();

// The boards of the one «no agent» wait: each with how much waits on it, a way to it and, where the
// person starts the agents (`copy`), its worker's text.
export function WorkerBoards({ boards, copy }: { boards: readonly WorkerBoard[]; copy: boolean }) {
  const [all, setAll] = useState(false);
  const shown = all ? boards : boards.slice(0, SHOWN);
  const rest = boards.length - SHOWN;
  return (
    <ul className="wboards">
      {shown.map(({ board, items }) => (
        <li key={board}>
          <a href={hashOf({ view: 'board', board })} onClick={still} title={board}>
            {board}
          </a>
          <span className="wboards-n">{t('wboards.items', { count: items.length })}</span>
          {copy ? <WorkerCopy board={board} className="hb-te-dismiss wboards-copy" short /> : null}
        </li>
      ))}
      {rest > 0 ? (
        <li>
          <button
            type="button"
            className="wboards-more"
            aria-expanded={all}
            onClick={(event) => {
              still(event);
              setAll(!all);
            }}
          >
            {all ? t('wboards.fewer') : t('wboards.more', { count: rest })}
          </button>
        </li>
      ) : null}
    </ul>
  );
}
