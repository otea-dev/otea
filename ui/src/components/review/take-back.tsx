// Taking back something the person proposed to add takes what hangs from it, their notes on it
// too, and nothing brings a note back: with words of theirs on it, it is asked first.

import { type ReactNode, useMemo, useState } from 'react';
import { hangingFrom, type ItemNote } from '../../../../src/core/board/notes.ts';
import { t } from '../../i18n/i18n.ts';
import { Button } from '../../kit/Button.tsx';
import { Dialog } from '../../kit/pop/Dialog.tsx';

type Takes = {
  left?: readonly ItemNote[] | undefined;
  onWithdraw?: ((note: number) => Promise<boolean>) | undefined;
};

type Ask = { count: number; answer: (yes: boolean) => void };

// The review's notes, with a `onWithdraw` that asks first where words would go; and what asks.
export function useAskBeforeTakingBack<N extends Takes>(
  given: N | undefined,
): [N | undefined, ReactNode] {
  const [ask, setAsk] = useState<Ask>();
  // What it says stands while it closes.
  const [count, setCount] = useState(0);
  const note = useMemo(() => {
    const take = given?.onWithdraw;
    if (!take) return given;
    const onWithdraw = async (id: number) => {
      const thread = given.left ?? [];
      const own = thread.find((n) => n.note === id);
      const words = own ? hangingFrom(own, thread).filter((n) => n.text.trim() !== '').length : 0;
      if (words) {
        setCount(words);
        const yes = await new Promise<boolean>((answer) => setAsk({ count: words, answer }));
        setAsk(undefined);
        if (!yes) return false;
      }
      return take(id);
    };
    return { ...given, onWithdraw };
  }, [given]);
  const title = t('live.takeBack.title');
  const answer = (yes: boolean) => ask?.answer(yes);
  return [
    note,
    <Dialog
      key="take-back"
      className="take-back"
      open={!!ask}
      label={title}
      onClose={() => answer(false)}
    >
      <h4 data-i="">{title}</h4>
      <p className="lede" data-i="">
        {t('live.takeBack.notes', { count })}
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
