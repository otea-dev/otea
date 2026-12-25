import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useApp } from '../app/context.tsx';
import { t } from '../i18n/i18n.ts';
import { IconButton } from '../kit/Button.tsx';
import { useEscape } from '../kit/escape.ts';
import { Icon } from '../kit/Icon.tsx';
import { focusFirst, onDialogTab, returnFocus } from '../kit/pop/focus.ts';
import { layerEl } from '../kit/pop/Pop.tsx';
import { Resizer } from '../kit/Resizer.tsx';
import { panelBounds } from '../kit/resize.ts';
import { assistantUnknown } from '../listening.ts';
import { C } from '../motion/curves.ts';
import { type EdgeSweep, edgeSweep } from '../motion/edge.ts';
import { reduced } from '../motion/reduced.ts';
import { useStanding } from '../motion/standing.ts';
import { AssistantOrb } from '../orb/AssistantOrb.tsx';
import { mustSee } from '../orb/orb-place.ts';
import { askedOf, connectsOf, type OrbState } from '../orb/orb-state.ts';
import { tellConnect, useConnectTold } from '../orb/orb-told.ts';
import { orbStatusText } from '../orb/orb-words.ts';
import { useOrbPlace } from '../orb/use-orb-place.ts';
import { useOrbState } from '../orb/use-orb-state.ts';
import { permitsAsked } from '../pending.ts';
import { useAssistantWorking } from '../progress.ts';
import { hashOf } from '../selection.ts';
import { HablarView } from '../views/hablar/HablarView.tsx';
import { ContextChip, useViewContext } from './ContextChip.tsx';
import { calledAssistant } from './called.ts';
import { connectIntent } from './connect-intent.ts';
import { assistantPanel, isAssistantShortcut, usePanelOpen } from './panel.ts';
import { contextKey } from './view-context.ts';

// The assistant beside any view (the desk): a floating «Pídele algo» button, and the panel it opens
// from the right with the conversation and its box, without leaving the page. It is Hablar's thread
// and composer, not a copy of them, and what the person is looking at goes with what they write.
// Ctrl+J (⌘J on a Mac) opens and closes it; Escape closes it; focus is kept inside while it is open
// and goes back to where it was when it closes.

const isMac = () => typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);

// The light on the button's edge, read from the mark's own state: a fine light runs along it while
// the assistant thinks or acts, the edge is the person's blue while it asks them something, and
// nothing is lit the rest of the time.
function lightOf(state: OrbState): 'working' | 'yours' | undefined {
  if (state === 'message') return 'yours';
  return state === 'thinking' || state === 'acting' ? 'working' : undefined;
}

function AskButton({ away, state }: { away: boolean; state: OrbState }) {
  const app = useApp();
  const asked = askedOf(app);
  const working = useAssistantWorking();
  const unknown = assistantUnknown(app);
  const status = orbStatusText(
    calledAssistant(app),
    asked,
    unknown,
    working,
    permitsAsked(app.pending),
  );
  // No assistant, or it is away: the button says what to do about it, and leads to the steps.
  const connect = connectsOf({ assistant: app.assistant, unreachable: unknown });
  const label = t(connect ? 'orb.connect' : 'orb.ask');
  // It gives way to the page by itself (orb-place.ts), and never steps back while it says something
  // the person must see: an answer of the assistant's, or «Conectar asistente» before they pressed it.
  const button = useRef<HTMLButtonElement>(null);
  const told = useConnectTold();
  useOrbPlace(button, {
    hold: mustSee({ asked, connect, connectTold: told }),
    off: away,
    page: hashOf(app.route),
  });
  return (
    <>
      <button
        ref={button}
        type="button"
        className="ask-btn"
        data-connect={connect ? '' : undefined}
        // While the panel is open the button rests (it keeps its place, so focus has somewhere to
        // return to).
        inert={away}
        data-away={away ? '' : undefined}
        data-sheet={app.route.item ? '' : undefined}
        data-light={lightOf(state)}
        aria-label={label}
        aria-describedby="ask-status"
        aria-haspopup="dialog"
        aria-keyshortcuts="Control+J Meta+J"
        data-tip={`${label} · ${isMac() ? '⌘J' : 'Ctrl+J'}`}
        onClick={() => {
          if (connect) {
            connectIntent.want();
            tellConnect();
          }
          assistantPanel.open();
        }}
      >
        <svg className="ask-run" aria-hidden="true">
          <rect rx="22.25" pathLength="100" />
          <rect rx="22.25" pathLength="100" />
        </svg>
        <AssistantOrb size={34} bare />
        <span className="lb" aria-hidden="true">
          {label}
        </span>
        {asked > 0 ? (
          <i className="ask-badge" aria-hidden="true">
            {asked}
          </i>
        ) : null}
      </button>
      <span id="ask-status" hidden>
        {status}
      </span>
    </>
  );
}

function PanelBody({ onClose }: { onClose: () => void }) {
  const app = useApp();
  const { context } = useViewContext();
  // A chip the person took off stays off for that page: a different page brings its own (swapped in
  // place, never silently).
  const [dismissed, setDismissed] = useState<string | null>(null);
  const key = contextKey(context);
  const sent = context && key !== dismissed ? context : null;
  const asked = askedOf(app);
  const status = orbStatusText(
    calledAssistant(app),
    asked,
    assistantUnknown(app),
    useAssistantWorking(),
    permitsAsked(app.pending),
  );
  return (
    <>
      <header className="ap-head">
        <AssistantOrb size={40} className="ap-orb" />
        <div className="ap-title">
          <h2>{t('orb.panel')}</h2>
          {status ? <p aria-live="polite">{status}</p> : null}
        </div>
        <button
          type="button"
          className="ap-full"
          onClick={() => {
            onClose();
            app.go({ view: 'hablar' });
          }}
        >
          {t('orb.full')}
        </button>
        <IconButton aria-label={t('orb.close')} data-tip={t('orb.close')} onClick={onClose}>
          <Icon name="x" />
        </IconButton>
      </header>
      <div className="ap-body">
        <HablarView
          compact
          context={sent}
          chip={sent ? <ContextChip context={sent} onRemove={() => setDismissed(key)} /> : null}
        />
      </div>
    </>
  );
}

const toastHere = () => document.querySelector<HTMLElement>('.toast[data-place="panel"]');

function AssistantPanel() {
  const open = usePanelOpen();
  const [mounted, setMounted] = useState(open);
  const el = useRef<HTMLElement>(null);
  const scrim = useRef<HTMLDivElement>(null);
  const back = useRef<HTMLElement | null>(null);
  const standing = useStanding();
  if (open && !mounted) setMounted(true);

  // Its left edge is the lanes' cord: it sweeps down and uncovers the panel, what is in it follows,
  // and the close is the same way back, shorter. Reduced motion: a short crossfade in place.
  const edge = useRef<EdgeSweep | null>(null);
  const parts = useRef<Animation[]>([]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs on open, close and mount
  useLayoutEffect(() => {
    const node = el.current;
    const veil = scrim.current;
    if (!node || !veil) return;
    const R = reduced();
    edge.current ??= edgeSweep(node);
    for (const running of parts.current) running.cancel();
    // The veil's fade out is held: it goes before the veil is asked anything else.
    for (const running of veil.getAnimations?.() ?? []) running.cancel();
    const inside = R ? [] : [...node.querySelectorAll<HTMLElement>(':scope > .ap-head, .ap-body')];
    if (open) {
      back.current = document.activeElement as HTMLElement | null;
      node.removeAttribute('inert');
      veil.style.pointerEvents = '';
      edge.current.open();
      parts.current = inside.map((part, i) =>
        part.animate(
          [
            { opacity: 0, transform: 'translateX(14px)' },
            { opacity: 1, transform: 'none' },
          ],
          { duration: 360, delay: 150 + 45 * i, easing: C.settle, fill: 'backwards' },
        ),
      );
      veil.animate([{ opacity: 0 }, { opacity: 1 }], { duration: R ? 160 : 280, easing: C.drift });
      // The box, where the words go next.
      const field = node.querySelector<HTMLElement>('.hb-composer textarea');
      if (field && !field.hasAttribute('disabled')) field.focus({ preventScroll: true });
      else focusFirst(node);
      return;
    }
    // Gone for the hand and the keys at once; only its picture takes a moment to leave.
    node.setAttribute('inert', '');
    veil.style.pointerEvents = 'none';
    returnFocus(back.current);
    parts.current = inside.map((part) =>
      part.animate([{ opacity: 1 }, { opacity: 0 }], {
        duration: 140,
        easing: C.drift,
        fill: 'forwards',
      }),
    );
    veil.animate([{ opacity: 1 }, { opacity: 0 }], {
      duration: R ? 160 : 220,
      easing: C.drift,
      fill: 'forwards',
    });
    edge.current.close().then((gone) => {
      if (standing.current && gone) setMounted(false);
    });
  }, [open, mounted]);
  useEffect(() => {
    if (!mounted) return;
    return () => {
      edge.current?.dispose();
      edge.current = null;
    };
  }, [mounted]);

  useEscape(open, 'drawer', assistantPanel.close);
  // While it is open the toast stands inside it (kit/pop/toast.tsx); it goes back to the top bar as
  // the close starts, not once the panel has gone.
  useEffect(() => {
    if (!open || !mounted) return;
    const root = document.documentElement;
    root.setAttribute('data-panel', '');
    return () => root.removeAttribute('data-panel');
  }, [open, mounted]);
  // The toast that stands in it is part of its round of Tab, and the focus a toast takes to the
  // body when it leaves comes back in. A review over the panel keeps its own Tab.
  useEffect(() => {
    if (!open) return;
    const outside = (event: KeyboardEvent) => {
      // The panel took this Tab already (onKeyDown below): the focus it moved stays where it went.
      if (event.defaultPrevented) return;
      if (!el.current || document.querySelector('.rv')) return;
      const notice = toastHere();
      const at = document.activeElement;
      if (at === document.body || notice?.contains(at)) onDialogTab(el.current, event, notice);
    };
    document.addEventListener('keydown', outside);
    return () => document.removeEventListener('keydown', outside);
  }, [open]);
  if (!mounted) return null;
  const panel = (
    <>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: a press outside, Escape closes too */}
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: Escape is the keyboard's way out */}
      <div ref={scrim} className="ap-scrim" onClick={assistantPanel.close} />
      <aside
        ref={el}
        className="ap"
        role="dialog"
        aria-modal="true"
        aria-label={t('orb.panel')}
        onKeyDown={(e) => onDialogTab(e.currentTarget, e.nativeEvent, toastHere())}
      >
        <Resizer
          at="panel"
          cssVar="--ap-w"
          storeKey="otea.panelWidth"
          def={520}
          dir={-1}
          label={t('resize.panel')}
          bounds={panelBounds}
        />
        <PanelBody onClose={assistantPanel.close} />
      </aside>
    </>
  );
  const layer = layerEl();
  return layer ? createPortal(panel, layer) : panel;
}

// Mounted once by the shell: it keeps the mark's state, listens for the shortcut and draws the
// button and the panel on the desk's views other than Hablar.
export function AssistantHost() {
  const app = useApp();
  const state = useOrbState();
  const open = usePanelOpen();
  const desk = !app.phone;
  const onHablar = app.route.view === 'hablar';
  const { go } = app;

  // Ctrl+J: on the desk it opens the panel (or closes it); on Hablar it takes the person to the
  // box; on the phone it goes to Hablar.
  useEffect(() => {
    const press = (e: KeyboardEvent) => {
      if (!isAssistantShortcut(e) || e.defaultPrevented) return;
      e.preventDefault();
      if (app.phone) return go({ view: 'hablar' });
      if (onHablar) {
        document.querySelector<HTMLTextAreaElement>('.hb-composer textarea')?.focus();
        return;
      }
      assistantPanel.toggle();
    };
    document.addEventListener('keydown', press);
    return () => document.removeEventListener('keydown', press);
  }, [app.phone, onHablar, go]);

  // The panel is for the views that are not Hablar: arriving there, or on the phone, puts it away.
  useEffect(() => {
    if (onHablar || !desk) assistantPanel.close();
  }, [onHablar, desk]);

  if (!desk || onHablar) return null;
  return (
    <>
      <AskButton away={open} state={state} />
      <AssistantPanel />
    </>
  );
}
