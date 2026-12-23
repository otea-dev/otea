import {
  type CSSProperties,
  type Ref,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { useApp } from '../app/context.tsx';
import { useWorkspace } from '../app/workspace.ts';
import { t } from '../i18n/i18n.ts';
import { useEscape } from '../kit/escape.ts';
import { Pop } from '../kit/pop/Pop.tsx';
import { Choreo, type Part, part } from '../motion/choreo.ts';
import { C } from '../motion/curves.ts';
import { reduced } from '../motion/reduced.ts';
import { useStanding } from '../motion/standing.ts';
import {
  mostUsed,
  type QuotaMark,
  type QuotaWindow,
  quotaAria,
  quotaLeft,
  quotaScale,
  quotaWindows,
  renewalWords,
  windowName,
} from '../quota.ts';

// The plan's quota as the harness says it: one line over Preferencias (and in the phone's Panel)
// with the most used window. A press opens it where it is: the line itself rises and becomes the
// ruler of its window, with its days and now as a node, and the other windows come under it. The
// rail makes the room, so nothing of the page is covered and no number is said twice. Nothing at
// all until a window is known.

// The share used and how much of the window has gone by, for the lines' CSS.
const share = (w: QuotaWindow) => ({ '--used': w.used, '--pace': w.pace ?? 0 }) as CSSProperties;

const RING = 2 * Math.PI * 6.5;
// The room the section's name takes over the line.
const CAP = 34;

const said = (w: QuotaWindow) =>
  w.low ? t('link.quota.left', { left: w.left }) : t('link.quota.used', { used: w.used });

// A window's line: what is spent in ink, where its days or hours change, and now.
function Line({ w, ruled, now, at }: LineProps) {
  const scale = ruled ? quotaScale(w, now) : null;
  return (
    <span className="quota-line" ref={at} aria-hidden="true">
      <i />
      {scale?.ticks.map((tick) => (
        <s key={tick} style={{ left: `${tick}%` }} />
      ))}
      {scale ? <b /> : w.pace === null ? null : <u />}
      {ruled ? <em /> : null}
    </span>
  );
}
type LineProps = { w: QuotaWindow; ruled: boolean; now: number; at?: Ref<HTMLSpanElement> };

const place = (mark: QuotaMark): CSSProperties | undefined =>
  mark.edge ? undefined : ({ '--at': `${mark.at}%` } as CSSProperties);

// What stands under a window's line: its days or hours, and how it goes in words. The words are
// left to a screen reader where the hours already say when it renews.
function Under({ w, now, first }: { w: QuotaWindow; now: number; first: boolean }) {
  const scale = quotaScale(w, now);
  const words = renewalWords(w, now);
  const spoken = !first && !w.low && scale?.marks.some((mark) => mark.edge);
  return (
    <>
      {scale ? (
        <span className="quota-scale" aria-hidden="true">
          {scale.marks.map((mark) => (
            <span
              key={`${mark.at}`}
              data-now={mark.now || undefined}
              data-edge={mark.edge}
              style={place(mark)}
            >
              {mark.text}
            </span>
          ))}
        </span>
      ) : null}
      {words ? <p className={spoken ? 'visually-hidden' : 'quota-words'}>{words}</p> : null}
    </>
  );
}

function Row({ w, now, first = false }: { w: QuotaWindow; now: number; first?: boolean }) {
  return (
    <section className="quota-row" data-low={w.low || undefined} style={share(w)}>
      <p className="quota-head">
        <span>{windowName(w.minutes)}</span>
        <span className="quota-said">{said(w)}</span>
      </p>
      <Line w={w} ruled now={now} />
      <Under w={w} now={now} first={first} />
    </section>
  );
}

// The light that runs along what is spent, as on a lane when something moves on it.
function run(light: Element | null, delay: number) {
  if (!light || reduced()) return;
  light.animate(
    [
      { transform: 'translateX(0)', opacity: 0 },
      { opacity: 0.85, offset: 0.2 },
      { opacity: 0.85, offset: 0.75 },
      { transform: 'translateX(100%)', opacity: 0 },
    ],
    { duration: 900, delay, easing: C.ink },
  );
}

// The room it takes, and what is drawn in it: the line leads, its marks and words come after. The
// close is the same way back, sooner.
function gesture(line: HTMLElement, cap: HTMLElement, more: HTMLElement) {
  const back = { d1: 60, T1: 400 };
  const gone = { d1: 0, T1: 200 };
  const room = [
    part(cap, { height: '0px' }, { height: `${CAP}px` }, 520, 'settle', 0, back),
    part(more, { height: '0px' }, { height: `${more.scrollHeight}px` }, 520, 'settle', 0, back),
  ];
  const fade = (el: Element | null, d0: number): Part =>
    part(el, { opacity: 0 }, { opacity: 1 }, 320, 'drift', d0, gone);
  const ruler = (at: Element, scale: Element | null, d0: number): Part[] => [
    ...[...at.querySelectorAll('s')].map((tick, i) =>
      part(
        tick,
        { transform: 'scaleY(0)' },
        { transform: 'scaleY(1)' },
        260,
        'glide',
        d0 + 45 * i,
        gone,
      ),
    ),
    part(
      at.querySelector('b'),
      { transform: 'scale(0)' },
      { transform: 'scale(1)' },
      420,
      'settle',
      d0 + 260,
      gone,
    ),
    ...[...(scale?.children ?? [])].map((mark, i) => fade(mark, d0 + 60 + 45 * i)),
  ];
  const rows = [...more.querySelectorAll('.quota-row')];
  const drawn = [
    part(
      cap.querySelector('i'),
      { transform: 'scaleX(0)' },
      { transform: 'scaleX(1)' },
      520,
      'ink',
      60,
      back,
    ),
    fade(cap.querySelector('span'), 260),
    ...ruler(line, more.querySelector('.quota-in > .quota-scale'), 170),
    fade(more.querySelector('.quota-in > .quota-words'), 330),
    ...rows.flatMap((row, i): Part[] => {
      const d0 = 400 + 110 * i;
      const at = row.querySelector('.quota-line');
      return [
        fade(row.querySelector('.quota-head'), d0),
        ...(at
          ? [
              part(
                at,
                { clipPath: 'inset(-8px 100% -8px -8px)' },
                { clipPath: 'inset(-8px -8px -8px -8px)' },
                620,
                'ink',
                d0 + 30,
                gone,
              ),
              ...ruler(at, row.querySelector('.quota-scale'), d0 + 70),
            ]
          : []),
        fade(row.querySelector('.quota-words'), d0 + 160),
      ];
    }),
  ];
  return { room: new Choreo(room), drawn: new Choreo(drawn) };
}

export function QuotaLine() {
  const app = useApp();
  const folded = useWorkspace().folded && !app.phone;
  const windows = quotaWindows(app.assistantLink, app.now);
  const [open, setOpen] = useState(false);
  // It stays drawn while it closes. The window it opened with keeps the line until then, whichever
  // is used up more meanwhile.
  const [drawn, setDrawn] = useState<number | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const line = useRef<HTMLSpanElement>(null);
  const cap = useRef<HTMLDivElement>(null);
  const more = useRef<HTMLDivElement>(null);
  const moves = useRef<ReturnType<typeof gesture> | null>(null);
  const standing = useStanding();
  const id = useId();

  // Out of reach the page has only what it last heard, and a plan goes on being used.
  const most = app.sync.offline ? null : mostUsed(windows);
  const shown = windows.find((w) => most && w.minutes === drawn) ?? most;
  const here = shown !== null && drawn !== null && !folded;
  if (open && !folded && drawn === null && shown) setDrawn(shown.minutes);

  // The rail folded or unfolded, or the plan is no longer known: there is nothing left open.
  const gone = shown === null;
  // biome-ignore lint/correctness/useExhaustiveDependencies: closes when either changes
  useEffect(() => {
    setOpen(false);
    setDrawn(null);
    moves.current = null;
  }, [folded, gone]);

  useLayoutEffect(() => {
    const [at, over, under] = [line.current, cap.current, more.current];
    if (!here || !at || !over || !under) return;
    if (open) {
      if (!moves.current) {
        moves.current = gesture(at, over, under);
        run(at.querySelector('em'), 160);
        for (const [i, row] of [...under.querySelectorAll('.quota-row em')].entries())
          run(row, 640 + 110 * i);
      }
      const { room, drawn: marks } = moves.current;
      marks.go(1);
      room.go(1).then((latest) => {
        if (!standing.current || !latest || room.dir === 0) return;
        // Open, it is as tall as what it says, which can change while it stands.
        under.style.height = 'auto';
        room.cancel();
        over.style.height = `${CAP}px`;
        under.scrollIntoView?.({ block: 'nearest' });
      });
      return;
    }
    const { room, drawn: marks } = moves.current ?? {};
    marks?.go(0);
    room?.go(0).then((latest) => {
      if (!standing.current || !latest || room.dir === 1) return;
      moves.current = null;
      setDrawn(null);
    });
  }, [open, here, standing]);

  // It goes back to its line with a press anywhere else, or Escape.
  const inPlace = open && !folded;
  useEffect(() => {
    if (!inPlace) return;
    const down = (event: PointerEvent) => {
      const on = event.target as Node | null;
      if (!on || [button, cap, more].some((ref) => ref.current?.contains(on))) return;
      setOpen(false);
    };
    document.addEventListener('pointerdown', down, true);
    return () => document.removeEventListener('pointerdown', down, true);
  }, [inPlace]);
  useEscape(inPlace, 'pop', () => {
    const inside = more.current?.contains(document.activeElement);
    setOpen(false);
    if (inside) button.current?.focus({ preventScroll: true });
  });

  if (!shown) return null;
  const others = windows.filter((w) => w !== shown);
  return (
    <>
      {here ? (
        <div className="quota-cap" ref={cap} aria-hidden="true">
          <i />
          <span>{t('link.quota.plan')}</span>
        </div>
      ) : null}
      <button
        ref={button}
        type="button"
        className="quota"
        data-low={shown.low || undefined}
        aria-label={quotaAria(shown)}
        aria-haspopup={folded ? 'dialog' : undefined}
        aria-expanded={open}
        aria-controls={here ? id : undefined}
        style={share(shown)}
        onClick={() => setOpen((was) => !was)}
      >
        {/* Folded, the rail has room for the ring alone. */}
        <svg className="quota-ring" viewBox="0 0 18 18" aria-hidden="true">
          <circle cx="9" cy="9" r="6.5" />
          <circle
            cx="9"
            cy="9"
            r="6.5"
            strokeDasharray={RING}
            strokeDashoffset={(RING * shown.left) / 100}
          />
        </svg>
        <span className="quota-name">{windowName(shown.minutes)}</span>
        <span className="quota-said">{said(shown)}</span>
        <Line w={shown} ruled={here} now={app.now} at={line} />
      </button>
      {here ? (
        // biome-ignore lint/a11y/useSemanticElements: a group of readings, no form's fieldset
        <div
          className="quota-more"
          ref={more}
          id={id}
          role="group"
          aria-label={t('link.quota.title')}
        >
          <div className="quota-in" data-low={shown.low || undefined} style={share(shown)}>
            <Under w={shown} now={app.now} first />
            {others.map((w) => (
              <Row key={w.minutes} w={w} now={app.now} />
            ))}
          </div>
        </div>
      ) : null}
      {/* Folded there is no line to open: the same readings, beside the ring. */}
      <Pop
        open={open && folded}
        anchor={button.current}
        edge="bottom"
        place="above"
        role="dialog"
        label={t('link.quota.title')}
        className="quota-pop"
        onClose={() => setOpen(false)}
      >
        {windows.map((w) => (
          <Row key={w.minutes} w={w} now={app.now} first={w === shown} />
        ))}
      </Pop>
    </>
  );
}

// «queda 8 % de la semana», beside the assistant's title on the phone: null unless little is left.
export function useQuotaLow(): string | null {
  const app = useApp();
  const shown = mostUsed(quotaWindows(app.assistantLink, app.now));
  return shown?.low ? quotaLeft(shown) : null;
}
