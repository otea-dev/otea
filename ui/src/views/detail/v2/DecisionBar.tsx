import {
  type ButtonHTMLAttributes,
  type ReactNode,
  type RefObject,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { t } from '../../../i18n/i18n.ts';
import { Icon } from '../../../kit/index.ts';
import { C } from '../../../motion/curves.ts';
import { reduced } from '../../../motion/reduced.ts';
import { ReviewNotices } from '../ReviewNotices.tsx';
import type { ReviewNotice } from '../review-notices.ts';

// The decision bar (desk, panel and the phone's dock): a flush band at the foot of the pane, always in
// sight. One short line of status centred above the two buttons («5 de 11 sin ver · 1 nota · 2 avisos»,
// or a lock and «Espera a CAM-9»), the buttons equal in width, Aprobar the clear primary. A press of
// Aprobar with something not seen is not answered with a paragraph: Aprobar asks in its own label
// («¿Aprobar igual?»), the status line becomes the reason («No revisaste 1 de 1 archivo · falta 1
// obligatorio»), a second, deliberate press confirms, and the question settles back after a few seconds
// or when the focus leaves. The sentence in full stands on hover and in a live region for a screen
// reader. Aprobar is never off for what was not seen; only a real block turns it off.

// How long a question in Aprobar's label stands before it settles back.
export const ASK_MS = 6000;

const capital = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

// A block's reason in the line: the whole of it (every item that holds it back), without the clause
// that only explains («, which hold it back» / «, que lo frenan») and without a second sentence.
export function shortReason(text: string): string {
  const sentence = text.split(/\.\s/)[0]?.replace(/\.$/, '') ?? text;
  return capital(sentence.replace(/,\s+(which|that|who|que|quien|quienes)\b.*$/i, ''));
}

// Keys held down: Enter repeats and each repeat clicks the focused button, which is no second press.
// The buttons of the bar spread `props`; a press reads `held()` to tell.
export function useHeldKey(): {
  props: Pick<ButtonHTMLAttributes<HTMLButtonElement>, 'onKeyDown' | 'onKeyUp' | 'onBlur'>;
  held: () => boolean;
} {
  const down = useRef(false);
  return {
    props: {
      onKeyDown: (e) => {
        if (e.repeat) down.current = true;
      },
      onKeyUp: () => {
        down.current = false;
      },
      onBlur: () => {
        down.current = false;
      },
    },
    held: () => down.current,
  };
}

// What was seen of the delivery: a thin segmented line along the band's top edge, one segment for each
// file up to ten (the lanes' dots drawn flat), a plain bar past that.
function Seen({ seen, total }: { seen: number; total: number }) {
  if (total <= 0) return null;
  if (total > 10)
    return (
      <span className="iv2-b-bar" aria-hidden="true">
        <i style={{ width: `${(100 * seen) / total}%` }} />
      </span>
    );
  return (
    <span className="iv2-b-segs" aria-hidden="true">
      {Array.from({ length: total }, (_, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: a fixed row of segments, one for each file
        <i key={i} data-on={i < seen ? '' : undefined} />
      ))}
    </span>
  );
}

// The line of status.
export function BarStatus({
  item,
  reason,
  refused,
  unseen,
  notes = 0,
  required = 0,
  asking,
  say,
  said,
  notices,
  extra,
}: {
  item: string;
  // Aprobar is off: what holds it back, in the page's own words.
  reason?: string | undefined;
  // The last move did not go, and why: ahead of everything, it is what was just done.
  refused?: string | undefined;
  // What the bar must say of the item before the counts (the draft it asked for is gone).
  say?: string | undefined;
  // How many files of the round are not opened yet, and how many there are.
  unseen?: { n: number; total: number; unshown?: number } | undefined;
  // Notes left while reviewing that go with no send-back.
  notes?: number | undefined;
  // Parts the step requires that nothing was attached to.
  required?: number | undefined;
  // While Aprobar asks: what was not done, short. It takes the line's place.
  asking?: string | undefined;
  // The sentence a press of Aprobar answered (what was not seen): for the hover and a screen reader.
  said?: string | undefined;
  notices: readonly ReviewNotice[];
  // A note that stands with the notices but is no `ReviewNotice` (a round that only merges main in).
  extra?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const id = useId();
  const count = notices.length + (extra ? 1 : 0);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('pointerdown', away);
      document.removeEventListener('keydown', key);
    };
  }, [open]);
  const left = unseen?.n ?? 0;
  const seen = unseen ? unseen.total - unseen.n : 0;
  // Files too large to show that were never had: said, and nothing is asked for them.
  const never = unseen?.unshown ?? 0;
  // The short pieces, and the whole of them said plainly.
  const short = [
    left > 0
      ? t('iv2.short.unseen', {
          n: left,
          total: unseen?.total ?? left,
          count: unseen?.total ?? left,
        })
      : null,
    never > 0 ? t('iv2.unshown', { count: never }) : null,
    required > 0 ? t('iv2.short.required', { count: required }) : null,
    notes > 0 ? t('iv2.short.notes', { count: notes }) : null,
  ].filter((piece): piece is string => piece !== null);
  const whole = [
    left > 0 ? t('iv2.whole.unseen', { n: left, total: unseen?.total ?? left, count: left }) : null,
    never > 0 ? t('iv2.unshown', { count: never }) : null,
    required > 0 ? t('iv2.whole.required', { count: required }) : null,
    notes > 0 ? t('iv2.whole.notes', { count: notes }) : null,
    count > 0 ? t('iv2.notices', { count }) : null,
  ]
    .filter((piece): piece is string => piece !== null)
    .join(', ');
  const spoken = refused ?? reason ?? said ?? say ?? whole;
  const allSeen =
    unseen && unseen.total > 0 && left === 0 && never === 0 && notes === 0 && required === 0;
  const line = refused ? (
    <span className="iv2-b-line" data-kind="left" title={refused}>
      <span className="iv2-b-text">{refused}</span>
    </span>
  ) : reason ? (
    <span className="iv2-b-line" data-kind="block" title={reason}>
      <Icon name="lock" />
      <span className="iv2-b-text">{shortReason(reason)}</span>
    </span>
  ) : asking ? (
    <span className="iv2-b-line" data-kind="asking" title={said ?? asking}>
      <span className="iv2-b-text">{asking}</span>
    </span>
  ) : say ? (
    <span className="iv2-b-line" data-kind="left" title={say}>
      <span className="iv2-b-text">{say}</span>
    </span>
  ) : short.length > 0 || allSeen ? (
    <span
      className="iv2-b-line"
      data-kind={short.length > 0 ? 'left' : 'done'}
      title={said ?? whole}
    >
      {allSeen ? <Icon name="check" /> : null}
      <span className="iv2-b-text">{allSeen ? t('iv2.allSeen') : capital(short.join(' · '))}</span>
    </span>
  ) : null;
  return (
    <div className="iv2-b-status" ref={box} data-parts={(line ? 1 : 0) + (count > 0 ? 1 : 0)}>
      {unseen && !reason ? <Seen seen={seen} total={unseen.total} /> : null}
      {line}
      {line && count > 0 ? (
        <span className="iv2-b-sep" aria-hidden="true">
          ·
        </span>
      ) : null}
      {count > 0 ? (
        <button
          type="button"
          className="iv2-b-count"
          aria-expanded={open}
          aria-controls={id}
          onClick={() => setOpen(!open)}
        >
          {t('iv2.notices', { count })}
        </button>
      ) : null}
      {/* The sentence in full, for a screen reader, whatever the line shows. */}
      <span className="visually-hidden" aria-live="polite">
        {spoken}
      </span>
      {open ? (
        <>
          <button
            type="button"
            className="iv2-b-scrim"
            tabIndex={-1}
            aria-hidden="true"
            onClick={() => setOpen(false)}
          />
          <section className="iv2-b-pop" id={id} aria-label={t('iv2.noticesAria')}>
            <header className="iv2-b-pop-h">
              <span>{t('iv2.noticesAria')}</span>
              <button
                type="button"
                className="iv2-b-pop-x"
                aria-label={t('common.close')}
                onClick={() => setOpen(false)}
              >
                <Icon name="x" />
              </button>
            </header>
            <ReviewNotices item={`${item}~bar`} notices={notices} />
            {extra ? <div className="bstrip drift merge iv2-b-extra">{extra}</div> : null}
          </section>
        </>
      ) : null}
    </div>
  );
}

// Aprobar, whose label becomes the question of its second press and whose width follows it, so the
// band's composition stays where it is.
export function ApproveButton({
  label,
  asking,
  buttonRef,
  ...rest
}: {
  label: string;
  asking: boolean;
  buttonRef?: RefObject<HTMLButtonElement | null> | undefined;
} & Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'>) {
  const own = useRef<HTMLButtonElement>(null);
  const ref = buttonRef ?? own;
  const width = useRef<number | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: on a change of label only
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const next = el.getBoundingClientRect().width;
    const was = width.current;
    width.current = next;
    if (was === null || Math.abs(was - next) < 1 || reduced()) return;
    el.animate([{ width: `${was}px` }, { width: `${next}px` }], {
      duration: 320,
      easing: C.settle,
    });
  }, [label]);
  return (
    <button
      ref={ref}
      type="button"
      {...rest}
      className={`btn primary iv2-approve${rest.className ? ` ${rest.className}` : ''}`}
      data-asking={asking ? '' : undefined}
    >
      <span key={label} className="iv2-lbl">
        {label}
      </span>
    </button>
  );
}
