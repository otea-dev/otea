import { type ReactNode, useEffect, useRef, useState } from 'react';
import { t } from '../../i18n/i18n.ts';
import { Button } from '../../kit/index.ts';
import type { PressHow } from './caution.ts';
import type { MoveChoice } from './moves.ts';
import { draftStore, readDraft } from './note-draft.ts';
import type { Pick } from './pick.ts';
import { useHeldKey } from './v2/DecisionBar.tsx';

// The options as buttons, a comment for the agent, and the ways on named for the pick («Elegir →
// Planificar», «Elegir y cerrar»), each of the same weight: the desk's moves and the phone's sheet
// draw the same form. A way stays off until an option is picked.

// `on`: the hand-in on screen when the option was picked or the comment begun; in a sheet, the one
// it was opened on.
export type PickMade = { option: string; comment: string; on: string | undefined };

export type KeptPick = { option: string | null; comment: string; of: string };

export function PickForm({
  pick,
  ways,
  handIn,
  holds,
  onChoose,
  says,
  kept,
  draftKey,
  children,
}: {
  pick: Pick;
  ways: readonly MoveChoice[];
  // The hand-in the page shows now.
  handIn: string | undefined;
  // In a form over the page, the hand-in it was opened on: every press goes on it, since what came
  // in under it was not seen.
  holds?: { on: string | undefined } | undefined;
  // False when the press is held to be asked about: nothing went, and what was begun stands.
  onChoose: (way: MoveChoice, made: PickMade, how: PressHow) => boolean | undefined;
  // The line that says what the way hovered or focused does (the first until one is).
  says: (way: MoveChoice, option: string | null) => ReactNode;
  // Where the option and the comment are left for the form drawn again (a sheet left to look at
  // the page).
  kept?: { current: KeptPick | null };
  // Where the comment of a refused pick stays on the device, so a reload keeps it.
  draftKey?: string;
  // Under the line: the send-back and the closes, a refusal.
  children?: ReactNode;
}) {
  // Which options these are: the words come back over others, the option picked does not.
  const of = JSON.stringify(pick.options);
  const [was] = useState(() => kept?.current ?? null);
  const [draft] = useState(() => (draftKey ? readDraft(draftStore(), draftKey) : ''));
  const [option, setOption] = useState<string | null>(was?.of === of ? was.option : pick.start);
  const [comment, setComment] = useState(was?.comment ?? draft);
  // Those the option was taken from, not those drawn later under it.
  const [optionOf, setOptionOf] = useState(of);
  useEffect(() => {
    if (kept) kept.current = { option, comment, of: optionOf };
  }, [kept, option, comment, optionOf]);
  const [pointed, setPointed] = useState<MoveChoice | null>(null);
  const shown = pointed ?? ways[0];
  const keys = useHeldKey();
  // What the person started deciding on, however long the comment takes: one press of a way
  // spends it, so after a refusal the next is made on what is shown then. Unused under `holds`.
  // Words given back are read against what is shown as they come back.
  const begun = useRef<{ on: string | undefined } | null>(was || draft ? { on: handIn } : null);
  const picked = useRef(was !== null && was.of === of);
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
                setOptionOf(of);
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
                const on = (holds ?? begun.current ?? { on: handIn }).on;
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
