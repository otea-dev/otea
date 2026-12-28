import { type ReactNode, useState } from 'react';
import { createPortal } from 'react-dom';
import { t } from '../../../i18n/i18n.ts';
import { Button, Seg } from '../../../kit/index.ts';
import { OrbBand } from '../../../orb/OrbBand.tsx';
import { type PhoneRound, roundTagWord } from '../phone-review.ts';

// The rounds of the step under review on the computer, as the phone's segment has them: Ronda 3 · 2 ·
// 1 and Comparar, over the same reading (`phoneRounds`). Nothing is counted or marked here.

export type RoundPick = number | 'compare';

// The round the person has in front, kept while the item stands as it did: another hand-in, or a
// send-back from elsewhere, puts the page back on the newest one. One for the desk and the phone.
export function useRoundPick(
  item: { id: string; handIn?: string | undefined; turn: string },
  newest: number | undefined,
): [RoundPick | null, (pick: RoundPick | null) => void] {
  const stands = `${item.id}:${item.handIn ?? ''}:${item.turn}:${newest ?? ''}`;
  const [held, setHeld] = useState<{ stands: string; pick: RoundPick } | null>(null);
  if (held && held.stands !== stands) setHeld(null);
  return [
    held?.stands === stands ? held.pick : null,
    (pick) => setHeld(pick === null ? null : { stands, pick }),
  ];
}

// An earlier round in front while the review waits: there is no move to make from it, for every
// move is made on what the newest round handed in.
export function awayFrom(
  rounds: readonly PhoneRound[],
  pick: RoundPick | null,
  turn: string,
): { n: number; newest: number } | undefined {
  const [newest] = rounds;
  if (turn !== 'human' || !newest || typeof pick !== 'number' || pick === newest.n)
    return undefined;
  return rounds.some((r) => r.n === pick) ? { n: pick, newest: newest.n } : undefined;
}

export function RoundTabs({
  rounds,
  pick,
  onPick,
}: {
  // Newest first, two or more.
  rounds: readonly PhoneRound[];
  pick: RoundPick;
  onPick: (pick: RoundPick) => void;
}) {
  const [newest, before] = rounds;
  if (!newest || !before) return null;
  const word = (main: string, small: string): ReactNode => (
    <>
      {main}
      <small>{small}</small>
    </>
  );
  return (
    <div className="iv2-rounds" data-guide="compare">
      {/* The tabs' own name: the fold of the rounds is `compare` too, and has none. */}
      <div data-guide="round-tabs">
        <Seg
          well
          label={t('bi.rounds.title')}
          value={String(pick)}
          onChange={(value) => onPick(value === 'compare' ? 'compare' : Number(value))}
          options={[
            ...rounds.map((r) => ({
              value: String(r.n),
              label: word(t('bi.rounds.round', { n: r.n }), roundTagWord(r.tag)),
            })),
            { value: 'compare', label: word(t('phone.r.compare'), `${before.n} → ${newest.n}`) },
          ]}
        />
      </div>
    </div>
  );
}

// In the decision bar's place (the page's own row where there is none).
export function AwayMoves({
  away,
  dock,
  onSee,
}: {
  away: { n: number; newest: number };
  dock: HTMLElement | null;
  onSee: () => void;
}) {
  const body = (
    <>
      <p className="iv2-b-acting">{t('rounds.away', { n: away.n })}</p>
      <Button variant="primary" data-see="" onClick={onSee}>
        {t('rounds.see', { n: away.newest })}
      </Button>
    </>
  );
  return dock ? (
    createPortal(
      <OrbBand className="decide iv2-bar">
        <div className="iv2-bar-in iv2-bar-away">{body}</div>
      </OrbBand>,
      dock,
    )
  ) : (
    <div className="actions">{body}</div>
  );
}
