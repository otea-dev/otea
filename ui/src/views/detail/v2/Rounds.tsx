import type { ReactNode } from 'react';
import { t } from '../../../i18n/i18n.ts';
import { Seg } from '../../../kit/index.ts';
import { type PhoneRound, roundTagWord } from '../phone-review.ts';

// The rounds of the step under review on the computer, as the phone's segment has them: Ronda 3 · 2 ·
// 1 and Comparar, over the same reading (`phoneRounds`). Nothing is counted or marked here.

export type RoundPick = number | 'compare';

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
  );
}
