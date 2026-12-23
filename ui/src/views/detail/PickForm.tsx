import { type ReactNode, useRef, useState } from 'react';
import { t } from '../../i18n/i18n.ts';
import { Button } from '../../kit/index.ts';
import type { PressHow } from './caution.ts';
import type { MoveChoice } from './moves.ts';
import type { Pick } from './pick.ts';
import { useHeldKey } from './v2/DecisionBar.tsx';

// The options as buttons, a comment for the agent, and the ways on named for the pick («Elegir →
// Planificar», «Elegir y cerrar»), each of the same weight: the desk's moves and the phone's sheet
// draw the same form. A way stays off until an option is picked.

// `on`: the hand-in on screen when the option was picked or the comment begun.
export type PickMade = { option: string; comment: string; on: string | undefined };

export function PickForm({
  pick,
  ways,
  handIn,
  onChoose,
  says,
  children,
}: {
  pick: Pick;
  ways: readonly MoveChoice[];
  // The hand-in the page shows now.
  handIn: string | undefined;
  // False when the press is held to be asked about: nothing went, and what was begun stands.
  onChoose: (way: MoveChoice, made: PickMade, how: PressHow) => boolean | undefined;
  // The line that says what the way hovered or focused does (the first until one is).
  says: (way: MoveChoice, option: string | null) => ReactNode;
  // Under the line: the send-back and the closes, a refusal.
  children?: ReactNode;
}) {
  const [option, setOption] = useState<string | null>(pick.start);
  const [comment, setComment] = useState('');
  const [pointed, setPointed] = useState<MoveChoice | null>(null);
  const shown = pointed ?? ways[0];
  const keys = useHeldKey();
  // What the person started deciding on, however long the comment takes: one press of a way
  // spends it, so after a refusal the next is made on what is shown then.
  const begun = useRef<{ on: string | undefined } | null>(null);
  const picked = useRef(false);
  const begin = () => {
    begun.current ??= { on: handIn };
  };
  return (
    <section className="qa pick" data-key="pick">
      <div className="margin-label">{t('pick.label')}</div>
      <div>
        <div className="opts">
          {pick.options.map((o) => (
            <button
              key={o.letter}
              type="button"
              className={option === o.letter ? 'opt on' : 'opt'}
              aria-pressed={option === o.letter}
              data-option={o.letter}
              data-rec={o.recommended ? '' : undefined}
              onClick={() => {
                // An option tapped is a decision on what is shown now.
                picked.current = true;
                begun.current = { on: handIn };
                setOption(o.letter);
              }}
            >
              <b>{o.letter}</b> · {o.name}
              {o.recommended ? <span className="opt-rec"> · {t('pick.recommended')}</span> : null}
            </button>
          ))}
        </div>
        <label className="free">
          {t('pick.comment')}
          <textarea
            placeholder={t('pick.placeholder')}
            rows={2}
            value={comment}
            onChange={(e) => {
              // Erased before any option was tapped, nothing is begun any more.
              if (e.target.value === '' && !picked.current) begun.current = null;
              else begin();
              setComment(e.target.value);
            }}
          />
        </label>
        <div className="actions pick-ways">
          {ways.map((way) => (
            <Button
              key={way.move.to}
              variant="primary"
              disabled={!option || !!way.blocked}
              data-move={way.move.to}
              onMouseEnter={() => setPointed(way)}
              onFocus={() => setPointed(way)}
              onClick={(e) => {
                if (!option) return;
                const on = begun.current ? begun.current.on : handIn;
                const made = { option, comment: comment.trim(), on };
                if (onChoose(way, made, { detail: e.detail, held: keys.held() }) !== false)
                  begun.current = null;
              }}
              {...keys.props}
            >
              {way.label}
            </Button>
          ))}
        </div>
        {option ? shown ? says(shown, option) : null : <p className="said">{t('pick.none')}</p>}
        {children}
      </div>
    </section>
  );
}
