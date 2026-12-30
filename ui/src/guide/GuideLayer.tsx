import {
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { GUIDE_READ_MS } from '../../../src/core/guide.ts';
import { language, t } from '../i18n/i18n.ts';
import { Button } from '../kit/Button.tsx';
import { Icon } from '../kit/Icon.tsx';
import { blockedBy } from './calm.ts';
import { GuideMark } from './GuideMark.tsx';
import type { Moment } from './moments.ts';
import { createStage, piecesOf, placeBox, rectOf, type Stage } from './stage.ts';
import type { MomentWords } from './words.ts';

// What is drawn while a moment is told (and the one question about the guides): the tint and the
// ground's answer (stage.ts) and the box. The box is a dialog that is not modal (it names itself, is
// announced, takes the focus and gives it back, and the page behind stays in the person's hands):
// Escape, a tap outside, and its buttons close it. It closes by itself, unseen, when what it lights
// leaves the screen or something that must not be covered opens. It never starts a frame after its
// opening and closing: the page's changes reach it through observers, not a clock.

export type Closing =
  | 'ok'
  | 'next'
  | 'back'
  | 'ask'
  | 'pair'
  | 'space'
  | 'direct'
  | 'turns'
  | 'swap'
  | 'see'
  // The question's two answers; its cross is as Escape.
  | 'on'
  | 'turnoff'
  | 'escape'
  | 'outside'
  | 'use'
  | 'off'
  | 'gone';

// What the box's words are given: how to close it, the ids its name and description are read from,
// and the button that takes the focus as it opens (the box itself where there is none).
export type BoxHands = {
  close: (why: Closing) => void;
  titleId: string;
  bodyId: string;
  pointsId: string;
  first: RefObject<HTMLButtonElement | null>;
};

type StageProps = {
  phone: boolean;
  els: () => HTMLElement[] | null;
  // Lit with them while the box can stand clear of everything; else they are left to it.
  more?: (() => HTMLElement[]) | undefined;
  // The box was really seen: up for GUIDE_READ_MS, or the person acted on it. Said once, and never
  // for a box that went away unseen (`gone`).
  onRead?: (() => void) | undefined;
  onClose: (why: Closing) => void;
  // Whether what it points at is part of its description (not once it has said «Guides off»).
  pointed?: boolean;
  // The person asked to be shown it: it opens whatever they have in hand.
  asked?: boolean;
  children: (hands: BoxHands) => ReactNode;
};

const QUIET_MS = 80;
// What a press outside the box leaves to act: the page's own buttons, links and fields.
const CONTROLS =
  'button, a[href], input, textarea, select, summary, label, [role="button"], [role="menuitem"], [role="tab"], [role="link"]';
const OFF_SAID_MS = 3600;

function scrollIntoRoom(els: readonly HTMLElement[], phone: boolean) {
  const first = els[0];
  if (!first) return;
  const r = first.getBoundingClientRect();
  const top = phone ? 70 : 130;
  const bottom = innerHeight - (phone ? 170 : 60);
  if (r.top >= top && r.bottom <= bottom) return;
  // A thing that stays where it is while the page scrolls (the phone's dock) is already in sight.
  for (let e: HTMLElement | null = first; e && e !== document.body; e = e.parentElement) {
    const p = getComputedStyle(e).position;
    if (p === 'fixed' || p === 'sticky') return;
  }
  first.scrollIntoView({
    block: r.height > bottom - top ? 'start' : 'center',
    behavior: 'instant',
  });
}

// The question of a card the box cannot stand clear of goes to the top of its scroller, so the box
// has the room under it.
function scrollToTop(els: readonly HTMLElement[]) {
  const first = els[0];
  if (!first) return;
  for (let e = first.parentElement; e; e = e.parentElement) {
    if (e.scrollHeight <= e.clientHeight || !/auto|scroll/.test(getComputedStyle(e).overflowY))
      continue;
    const bar = document.querySelector('.topbar')?.getBoundingClientRect().bottom ?? 0;
    e.scrollTop += first.getBoundingClientRect().top - bar - 16;
    return;
  }
  first.scrollIntoView({ block: 'start', behavior: 'instant' });
}

export function GuideStage(props: StageProps) {
  const { phone, els, onRead, onClose, pointed = true, children } = props;
  const id = useId();
  const titleId = `${id}-title`;
  const bodyId = `${id}-body`;
  const pointsId = `${id}-points`;
  const layer = useRef<HTMLDivElement>(null);
  const dim = useRef<HTMLCanvasElement>(null);
  const dots = useRef<HTMLCanvasElement>(null);
  const svg = useRef<SVGSVGElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const first = useRef<HTMLButtonElement>(null);
  const stage = useRef<Stage | null>(null);
  const closing = useRef(false);
  const openedAt = useRef(0);
  const back = useRef<HTMLElement | null>(null);
  const more = props.more;
  const latest = useRef({ els, more, onClose, onRead, asked: props.asked });
  latest.current = { els, more, onClose, onRead, asked: props.asked };
  // Settled once, as it opens: whether `more` is left to the box.
  const narrow = useRef(false);
  const litNow = useCallback(() => {
    const lit = latest.current.els();
    if (!lit) return null;
    return narrow.current ? lit : [...lit, ...(latest.current.more?.() ?? [])];
  }, []);
  const read = useRef(false);
  const said = useCallback(() => {
    if (read.current) return;
    read.current = true;
    latest.current.onRead?.();
  }, []);

  const close = useCallback(
    async (why: Closing) => {
      if (closing.current) return;
      closing.current = true;
      // Whatever the person did to close it is seen; a box that went away by itself is not.
      if (why !== 'gone') said();
      const keepFocus =
        why !== 'ask' &&
        why !== 'next' &&
        why !== 'pair' &&
        why !== 'space' &&
        why !== 'see' &&
        why !== 'back';
      if (keepFocus && back.current && document.contains(back.current))
        back.current.focus({ preventScroll: true });
      // Gone unseen: nothing plays, the page is as it was.
      if (why !== 'gone') await stage.current?.close();
      latest.current.onClose(why);
    },
    [said],
  );

  useLayoutEffect(() => {
    narrow.current = false;
    let lit = litNow();
    // The page was calm when the claim was asked for, and may not be now: nothing opens over a field
    // that took the focus or a dialog that came meanwhile. The claim is given back and it comes again.
    const busy = !latest.current.asked && blockedBy(document, Date.now(), layer.current) !== null;
    if (busy || !lit || !dim.current || !dots.current || !svg.current || !box.current) {
      void close('gone');
      return;
    }
    back.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    scrollIntoRoom(lit, phone);
    const tall = rectOf(lit);
    if (
      phone &&
      tall &&
      latest.current.more?.().length &&
      !placeBox(tall, piecesOf(lit), phone, box.current).fit
    ) {
      narrow.current = true;
      lit = litNow() ?? lit;
      scrollToTop(lit);
    }
    const made = createStage({
      dim: dim.current,
      dots: dots.current,
      svg: svg.current,
      box: box.current,
    });
    stage.current = made;
    openedAt.current = performance.now();
    void made.open(lit, phone);
    // The box is placed (and still clear): the keys reach it from the first moment.
    box.current.setAttribute('data-on', '');
    (first.current ?? box.current).focus({ preventScroll: true });
    return () => {
      made.destroy();
      stage.current = null;
    };
  }, [phone, close, litNow]);

  // The page changes under it: what it lights moves (laid out again, drawn once), leaves (it goes
  // away unseen), or something that must not be covered opens (the same). Observers, no clock.
  useEffect(() => {
    let frame = 0;
    let forced = false;
    const look = () => {
      frame = 0;
      const force = forced;
      forced = false;
      if (closing.current) return;
      const lit = litNow();
      if (
        !lit ||
        blockedBy(document, Date.now(), layer.current, {
          typedAt: 0,
          composing: false,
          pressed: false,
        }) !== null
      ) {
        void close('gone');
        return;
      }
      stage.current?.relayout(lit, force);
    };
    const soon = () => {
      if (!frame) frame = requestAnimationFrame(look);
    };
    // The language or the theme changed under it: the box is measured and the colours read again.
    const sooner = () => {
      forced = true;
      soon();
    };
    const mutations = new MutationObserver(soon);
    mutations.observe(document.body, { childList: true, subtree: true });
    const looks = new MutationObserver(sooner);
    looks.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['lang', 'data-theme'],
    });
    if (layer.current) looks.observe(layer.current, { characterData: true, subtree: true });
    window.addEventListener('resize', soon);
    window.addEventListener('scroll', soon, true);
    return () => {
      cancelAnimationFrame(frame);
      mutations.disconnect();
      looks.disconnect();
      window.removeEventListener('resize', soon);
      window.removeEventListener('scroll', soon, true);
    };
  }, [close, litNow]);

  useEffect(() => {
    const key = (ev: KeyboardEvent) => {
      if (ev.key !== 'Escape') return;
      ev.preventDefault();
      ev.stopPropagation();
      void close('escape');
    };
    // A press on empty page only closes it: nothing else happens, so the click that follows the press
    // is held back too. A press on the lit thing is its own use: the box closes and the thing acts.
    // So is a press on any button or link of the page: the person meant that button, and a press the
    // guide ate was one they had to make again (the second, and the third when another box came).
    const press = (ev: PointerEvent) => {
      if (closing.current || performance.now() - openedAt.current < QUIET_MS) return;
      const target = ev.target as Node | null;
      if (!target || box.current?.contains(target)) return;
      const lit = litNow() ?? [];
      const control =
        target instanceof Element
          ? target.closest(CONTROLS)
          : target.parentElement?.closest(CONTROLS);
      if (control || lit.some((e) => e.contains(target))) {
        void close('use');
        return;
      }
      ev.preventDefault();
      ev.stopPropagation();
      const swallow = (click: Event) => {
        click.preventDefault();
        click.stopPropagation();
      };
      document.addEventListener('click', swallow, { capture: true, once: true });
      setTimeout(() => document.removeEventListener('click', swallow, true), 600);
      void close('outside');
    };
    document.addEventListener('keydown', key, true);
    document.addEventListener('pointerdown', press, true);
    return () => {
      document.removeEventListener('keydown', key, true);
      document.removeEventListener('pointerdown', press, true);
    };
  }, [close, litNow]);

  // Up long enough to be read: it is seen even if nobody touches it. Only one timer, never a frame.
  useEffect(() => {
    const timer = setTimeout(said, GUIDE_READ_MS);
    return () => clearTimeout(timer);
  }, [said]);

  return (
    <div className="gd" ref={layer} data-phone={phone || undefined}>
      <canvas className="gd-dim" ref={dim} />
      <canvas className="gd-dots" ref={dots} />
      <svg className="gd-lines" ref={svg} aria-hidden="true">
        <circle className="gd-ripple" r="8" />
        <circle className="gd-ripple2" r="8" />
        <path className="gd-trail" />
        <path className="gd-trail" />
        <path className="gd-trail" />
        <circle className="gd-orbit-halo" r="14" />
        <circle className="gd-orbit" r="4.6" />
      </svg>
      <div
        className="gd-box"
        ref={box}
        role="dialog"
        aria-modal="false"
        aria-labelledby={titleId}
        aria-describedby={pointed ? `${bodyId} ${pointsId}` : bodyId}
        tabIndex={-1}
      >
        {children({ close: (why) => void close(why), titleId, bodyId, pointsId, first })}
      </div>
    </div>
  );
}

export type LayerProps = {
  moment: Moment;
  // Passed on to the stage (StageProps).
  more?: (() => HTMLElement[]) | undefined;
  words: MomentWords;
  phone: boolean;
  // Shown because the person asked to be shown where it is (the guide's page): the way back is the
  // button, and there is no «Apagar las guías».
  fromPage: boolean;
  // «Pregúntale más» is offered (an assistant is connected and the moment has a question).
  canAsk: boolean;
  // The first task, on a computer with no phone paired: the one tap to pair, and what a phone gets.
  pair: { notices: boolean } | null;
  els: () => HTMLElement[] | null;
  onOff: () => void;
  // Said once the box was really seen; never for one that went away unseen, which gives the moment
  // back instead.
  onRead: () => void;
  onClose: (why: Closing) => void;
};

// The moment about the language changes it from the box, to the other one, in that one's own words.
export const otherLanguage = () => (language() === 'es' ? 'en' : 'es');

function MomentBox({
  moment,
  words,
  fromPage,
  canAsk,
  pair,
  onOff,
  off,
  setOff,
  hands,
}: LayerProps & { off: boolean; setOff: () => void; hands: BoxHands }) {
  const { close, titleId, bodyId, pointsId, first } = hands;
  const latest = useRef(close);
  latest.current = close;

  // «Guías apagadas» says in place where they stay, then goes by itself.
  useEffect(() => {
    if (!off) return;
    const timer = setTimeout(() => latest.current('off'), OFF_SAID_MS);
    return () => clearTimeout(timer);
  }, [off]);

  const next = moment.next !== undefined && !fromPage;
  // A box that has one after it offers both: «Entendido» is all of it for now (the next comes later,
  // when it is useful), and «Seguir» goes on to it at once. The person is never pushed on.
  const primary = fromPage ? t('guide.back') : t('guide.ok');
  const swap = moment.id === 'language' ? otherLanguage() : undefined;

  return (
    <>
      <div className="gd-head" data-part="0">
        <GuideMark />
        <h2 className="gd-title" id={titleId}>
          {off ? t('guide.offTitle') : words.title}
        </h2>
      </div>
      {off ? (
        <>
          <p className="gd-body" id={bodyId}>
            {t('guide.offSaid')}
          </p>
          <div className="gd-acts">
            <Button ref={first} variant="quiet" onClick={() => close('see')}>
              {t('guide.offGo')}
            </Button>
          </div>
        </>
      ) : (
        <>
          <p className="gd-body" id={bodyId} data-part="1">
            {words.body}
          </p>
          {pair ? (
            <p className="gd-fine" data-part="2">
              {t(pair.notices ? 'phoneNote.notices.on' : 'phoneNote.notices.off')}
            </p>
          ) : null}
          <p className="gd-tip" data-part="2">
            {words.tip}
          </p>
          <p className="gd-sr" id={pointsId}>
            {t('guide.points')}: {words.points}.
          </p>
          <div className="gd-acts" data-part="3">
            <Button ref={first} variant="quiet" onClick={() => close(fromPage ? 'back' : 'ok')}>
              {primary}
            </Button>
            {next ? (
              <Button variant="quiet" onClick={() => close('next')}>
                {t('guide.next')}
                <Icon name="right" />
              </Button>
            ) : null}
            {pair ? (
              <Button variant="quiet" onClick={() => close('pair')}>
                {t('phoneNote.pair')}
              </Button>
            ) : null}
            {moment.id === 'space' ? (
              <Button variant="quiet" onClick={() => close('space')}>
                {t('guide.space.go')}
              </Button>
            ) : null}
            {moment.id === 'direct' ? (
              <Button variant="quiet" onClick={() => close('direct')}>
                {t('guide.direct.go')}
              </Button>
            ) : null}
            {/* Shown from the guide's page, the person already stands on the switch. */}
            {moment.id === 'turns' && !fromPage ? (
              <Button variant="quiet" onClick={() => close('turns')}>
                {t('guide.turns.go')}
              </Button>
            ) : null}
            {swap ? (
              <Button variant="quiet" onClick={() => close('swap')}>
                <span lang={swap}>
                  {t(swap === 'en' ? 'guide.language.toEn' : 'guide.language.toEs')}
                </span>
              </Button>
            ) : null}
            {canAsk && words.ask !== undefined ? (
              <Button variant="quiet" onClick={() => close('ask')}>
                {t('guide.ask')}
                <Icon name="right" />
              </Button>
            ) : null}
          </div>
          {fromPage ? null : (
            <button
              type="button"
              className="gd-off"
              data-part="3"
              onClick={() => {
                onOff();
                setOff();
              }}
            >
              {t('guide.off')}
            </button>
          )}
        </>
      )}
    </>
  );
}

export function GuideLayer(props: LayerProps) {
  const [off, setOff] = useState(false);
  return (
    <GuideStage
      phone={props.phone}
      els={props.els}
      more={props.more}
      onRead={props.onRead}
      onClose={props.onClose}
      pointed={!off}
      asked={props.fromPage}
    >
      {(hands) => <MomentBox {...props} off={off} setOff={() => setOff(true)} hands={hands} />}
    </GuideStage>
  );
}
