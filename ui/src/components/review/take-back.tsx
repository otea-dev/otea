// Taking back something the person proposed to add takes what hangs from it, their notes on it
// too, and nothing brings a note back: with words of theirs on it, it is asked first. Several taken
// back in one stroke are one question.

import { type ReactNode, useMemo, useState } from 'react';
import { hangingFrom, type ItemNote } from '../../../../src/core/board/notes.ts';
import { t } from '../../i18n/i18n.ts';
import { Button } from '../../kit/Button.tsx';
import { Dialog } from '../../kit/pop/Dialog.tsx';

type Takes = {
  left?: readonly ItemNote[] | undefined;
  onWithdraw?: ((note: number) => Promise<boolean>) | undefined;
};

type Ask = { title: string; answer: (yes: boolean) => void };
type Said = { title: string; count: number };

// What is being removed, by what it adds: one by its name, several boxes, or several things.
function titleOf(taken: readonly ItemNote[]): string {
  const added = taken.flatMap((n) => {
    const place = n.anchor?.place;
    if (place?.kind !== 'proposal') return [];
    if (place.op === 'add-node') return [{ box: true, name: place.label }];
    if (place.op !== 'add-edge') return [];
    const ends = `${place.fromName ?? place.from} → ${place.toName ?? place.to}`;
    return [{ box: false, name: place.label || ends }];
  });
  const [first, ...more] = added;
  if (first && more.length === 0) return t('live.takeBack.one', { name: first.name });
  const key = added.every((a) => a.box) ? 'live.takeBack.boxes' : 'live.takeBack.things';
  return t(key, { count: added.length });
}

// The review's notes, with a `onWithdraw` and an `onTakeBack` of several that ask first where words
// would go; and what asks.
export function useAskBeforeTakingBack<N extends Takes>(
  given: N | undefined,
): [(N & { onTakeBack?: (ids: readonly number[]) => Promise<boolean> }) | undefined, ReactNode] {
  const [ask, setAsk] = useState<Ask>();
  // What it says stands while it closes.
  const [said, setSaid] = useState<Said>({ title: '', count: 0 });
  const note = useMemo(() => {
    const take = given?.onWithdraw;
    if (!take) return given;
    const onTakeBack = async (ids: readonly number[]) => {
      const thread = given.left ?? [];
      const taken = thread.filter((n) => ids.includes(n.note));
      const words = new Set(
        taken
          .flatMap((own) => hangingFrom(own, thread))
          .filter((n) => !ids.includes(n.note) && n.text.trim() !== '')
          .map((n) => n.note),
      ).size;
      if (words) {
        const title = titleOf(taken);
        setSaid({ title, count: words });
        const yes = await new Promise<boolean>((answer) => setAsk({ title, answer }));
        setAsk(undefined);
        if (!yes) return false;
      }
      let went = true;
      for (const id of ids) went = (await take(id)) && went;
      return went;
    };
    return { ...given, onTakeBack, onWithdraw: (id: number) => onTakeBack([id]) };
  }, [given]);
  const answer = (yes: boolean) => ask?.answer(yes);
  return [
    note,
    <Dialog
      key="take-back"
      className="take-back"
      open={!!ask}
      label={said.title}
      onClose={() => answer(false)}
    >
      <h4 data-i="">{said.title}</h4>
      <p className="lede" data-i="">
        {t('live.takeBack.notes', { count: said.count })}
      </p>
      <div className="dbtns" data-i="">
        <Button size="sm" variant="text" onClick={() => answer(false)}>
          {t('live.takeBack.no')}
        </Button>
        <Button size="sm" onClick={() => answer(true)}>
          {t('live.takeBack.yes')}
        </Button>
      </div>
    </Dialog>,
  ];
}
