import { useState } from 'react';
import { createPortal } from 'react-dom';
import { agoText } from '../../../derive/when.ts';
import { t } from '../../../i18n/i18n.ts';
import { Button, Icon } from '../../../kit/index.ts';
import { anchorBelow } from '../../../kit/pop/anchors.ts';
import { Pop } from '../../../kit/pop/Pop.tsx';
import { OrbBand } from '../../../orb/OrbBand.tsx';
import { BottomSheet } from '../../../phone/BottomSheet.tsx';
import { type PhoneRound, roundTagWord } from '../phone-review.ts';

// The rounds of the step under review, one line on the computer and the phone over the same reading
// (`phoneRounds`): the round in front, the comparison with the one before it, and the earlier ones
// in a menu (a sheet on the phone). Nothing is counted or marked here.

// A round in front alone, or compared with the one before it. None: the newest one.
export type RoundPick = number | { compare: number };

export function roundInFront(rounds: readonly PhoneRound[], pick: RoundPick | null) {
  const n = typeof pick === 'object' ? pick?.compare : pick;
  const seen = rounds.find((r) => r.n === n) ?? rounds[0];
  // The one handed in before it: a number nobody handed in is passed over.
  const prior = seen && rounds.find((r) => r.n < seen.n);
  return { seen, prior, comparing: typeof pick === 'object' && pick !== null && !!prior };
}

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
  const { seen } = roundInFront(rounds, pick);
  if (turn !== 'human' || !newest || !seen || seen === newest) return undefined;
  return { n: seen.n, newest: newest.n };
}

// Which ends of the list have rows past them: the styles fade the rows out there.
function markEnds(list: HTMLElement): void {
  list.toggleAttribute('data-up', list.scrollTop > 1);
  list.toggleAttribute('data-down', list.scrollHeight - list.clientHeight - list.scrollTop > 1);
}

// The list under its button, ending above the decision bar with a scroll of its own; over the
// button where there is more room there.
function placeList(button: HTMLElement): (el: HTMLElement) => void {
  return (el) => {
    const list = el.querySelector<HTMLElement>('.rbar-list');
    const at = button.getBoundingClientRect();
    const bar = document.querySelector('.d-decide .iv2-bar')?.getBoundingClientRect();
    const floor = bar?.height ? bar.top : window.innerHeight;
    const below = floor - at.bottom - 6 - 8;
    const above = at.top - 6 - 8;
    // The surface's own padding and border.
    const edge = 14;
    const up = below < 200 && above > below;
    if (list) list.style.maxHeight = `${Math.max(88, (up ? above : below) - edge)}px`;
    anchorBelow(button, true)(el);
    if (up) el.style.top = `${at.top - 6 - el.offsetHeight}px`;
    if (list) markEnds(list);
  };
}

export function RoundsBar({
  rounds,
  pick,
  onPick,
  phone,
  back,
  now,
}: {
  // Newest first, two or more.
  rounds: readonly PhoneRound[];
  pick: RoundPick | null;
  onPick: (pick: RoundPick | null) => void;
  phone: boolean;
  // The way back to the newest round is said here: the decision bar does not say it.
  back: boolean;
  now: number;
}) {
  const [open, setOpen] = useState(false);
  const [button, setButton] = useState<HTMLButtonElement | null>(null);
  const [newest] = rounds;
  const { seen, prior, comparing } = roundInFront(rounds, pick);
  if (!newest || !seen || rounds.length < 2) return null;
  const alone = (n: number) => (n === newest.n ? null : n);
  const word =
    seen === newest && (seen.tag === null || seen.tag === 'yours')
      ? t('rounds.now')
      : roundTagWord(seen.tag);
  const rows = rounds.slice(1).map((r) => {
    const words = (
      <>
        <span>
          {t('bi.rounds.round', { n: r.n })}
          {r.tag ? ` · ${roundTagWord(r.tag)}` : ''}
        </span>
        <small>{agoText(r.verdictAt ?? r.at, now)}</small>
      </>
    );
    const choose = () => {
      setOpen(false);
      onPick(r.n);
    };
    return phone ? (
      <button
        key={r.n}
        type="button"
        className={r === seen ? 'mi on' : 'mi'}
        data-round={r.n}
        data-i=""
        aria-current={r === seen ? 'true' : undefined}
        onClick={choose}
      >
        {words}
      </button>
    ) : (
      <button
        key={r.n}
        type="button"
        role="menuitemradio"
        aria-checked={r === seen}
        className={r === seen ? 'mi on' : 'mi'}
        data-i=""
        onClick={choose}
        // The arrows focus without scrolling: the list brings the row into sight.
        onFocus={(e) => e.currentTarget.scrollIntoView?.({ block: 'nearest' })}
      >
        {words}
      </button>
    );
  });
  return (
    <div className="iv2-rounds" data-guide="compare" data-c>
      {/* The line's own name: the fold of the rounds is `compare` too, and has none. */}
      <fieldset className="rbar" aria-label={t('bi.rounds.title')} data-guide="round-bar">
        <p className="rbar-now" aria-live="polite">
          <b>{t('bi.rounds.round', { n: seen.n })}</b>
          <span> · </span>
          <small>{word}</small>
        </p>
        {prior ? (
          <Button
            size="sm"
            aria-pressed={comparing}
            onClick={() => onPick(comparing ? alone(seen.n) : { compare: seen.n })}
          >
            {comparing
              ? t('rounds.comparing', { a: prior.n, b: seen.n })
              : t('rounds.compareWith', { n: prior.n })}
          </Button>
        ) : null}
        <button
          ref={setButton}
          type="button"
          className="btn text sm rbar-more"
          aria-haspopup={phone ? 'dialog' : 'menu'}
          aria-expanded={open}
          // The phone has room for the short word alone; a screen reader hears the whole name.
          aria-label={phone ? t('rounds.earlierMenu') : undefined}
          onClick={() => setOpen((was) => !was)}
        >
          {t(phone ? 'rounds.earlierShort' : 'rounds.earlierMenu')}
          <Icon name="chevron" />
        </button>
      </fieldset>
      {back && seen !== newest ? (
        <Button variant="text" size="sm" className="rbar-back" onClick={() => onPick(null)}>
          {t('rounds.back')}
        </Button>
      ) : null}
      {phone ? (
        <BottomSheet
          open={open}
          label={t('rounds.earlierMenu')}
          title={t('rounds.earlierMenu')}
          className="rbar-sheet"
          from={() => button}
          onClose={() => setOpen(false)}
        >
          {rows}
        </BottomSheet>
      ) : (
        <Pop
          open={open}
          anchor={button}
          edge="top"
          place={button ? placeList(button) : 'below-right'}
          role="menu"
          label={t('rounds.earlierMenu')}
          className="rbar-menu"
          onClose={() => setOpen(false)}
        >
          <div className="rbar-list" onScroll={(e) => markEnds(e.currentTarget)}>
            {rows}
          </div>
        </Pop>
      )}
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
        {t('rounds.back')}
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
