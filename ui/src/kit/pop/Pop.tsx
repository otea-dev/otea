import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { Choreo, leaveTogether, type Part, part } from '../../motion/choreo.ts';
import { clamp } from '../../motion/curves.ts';
import { useStanding } from '../../motion/standing.ts';
import { type Stem, stemSweep } from '../../motion/stem.ts';
import { holdBackOnPhone } from '../../phone/back.ts';
import { useEscape } from '../escape.ts';
import { type Place, placer } from './anchors.ts';
import { focusBackAfterPress, focusFirst, noteTrigger, onMenuKey, returnFocus } from './focus.ts';

// A pop: the line leads from the trigger, the surface unrolls riding its edge, the items resolve
// (mock:3258-3291, MOTION §3.1). It stays mounted while it closes, the same gesture mirrored, and
// a press on its trigger mid-close brings it back from where it is. One is open at a time.
//
// `stem`, for one that stands over its button: the line goes up from the button itself and opens to
// both sides into the box (motion/stem.ts); a short line keeps joining the two while it is open.

export type PopEdge = 'top' | 'bottom';

type PopProps = {
  open: boolean;
  anchor?: HTMLElement | null;
  edge?: PopEdge | 'stem';
  place?: Place;
  role?: 'menu' | 'dialog' | 'status';
  label?: string;
  className?: string;
  // Whether the pop takes the focus when it opens (and hands it to its trigger on Escape). Off, a
  // pop over a box someone is typing in leaves the focus there, and a phone's keyboard stays up.
  focusIn?: boolean;
  onClose: () => void;
  children: ReactNode;
};

type PopApi = { close(): void };

export const PopContext = createContext<PopApi>({ close: () => undefined });
export const usePop = (): PopApi => useContext(PopContext);

// The one pop open now.
let openPop: { id: object; close: () => void } | null = null;

// The parts of a pop's gesture (mock:3271-3277), for a pop's element.
export function popParts(el: HTMLElement, edge: PopEdge): Part[] {
  const top = edge === 'top';
  const line = el.querySelector(':scope > .pline');
  const surf = el.querySelector(':scope > .psurf');
  const pin = el.querySelector(':scope > .psurf > .pin');
  const items = [...el.querySelectorAll('[data-i]')];
  return [
    part(line, { transform: 'scaleX(0.001)' }, { transform: 'scaleX(1)' }, 280, 'glide', 0),
    part(
      surf,
      { clipPath: top ? 'inset(0px -40px 100% -40px)' : 'inset(100% -40px 0px -40px)' },
      { clipPath: top ? 'inset(0px -40px -40px -40px)' : 'inset(-40px -40px 0px -40px)' },
      440,
      'settle',
      50,
    ),
    part(
      pin,
      { transform: `translateY(${top ? -10 : 10}px)` },
      { transform: 'translateY(0px)' },
      440,
      'settle',
      50,
    ),
    ...items.flatMap((x, i) => {
      const d = 80 + 34 * Math.min(i, 5);
      return [
        part(x, { opacity: 0 }, { opacity: 1 }, 340, 'drift', d),
        part(
          x,
          { transform: `translateY(${top ? -4 : 4}px)` },
          { transform: 'translateY(0px)' },
          380,
          'glide',
          d,
        ),
        part(x, { filter: 'blur(1px)' }, { filter: 'blur(0px)' }, 260, 'drift', d),
      ];
    }),
    part(el, { opacity: 0 }, { opacity: 1 }, 1, 'drift', 0, { ronly: true }),
  ];
}

// The items of a box that grows from a stem: each as the sides leave it uncovered, and all at once out.
function stemParts(el: HTMLElement): Part[] {
  const parts = [...el.querySelectorAll('[data-i]')].flatMap((x, i) => {
    const d = 190 + 26 * Math.min(i, 8);
    return [
      part(x, { opacity: 0 }, { opacity: 1 }, 260, 'drift', d),
      part(x, { transform: 'translateY(5px)' }, { transform: 'translateY(0px)' }, 340, 'glide', d),
    ];
  });
  leaveTogether(parts, 120);
  return parts;
}

// Where the line stands: at the middle of its button, from the button's top to the box's foot.
function stemAt(node: HTMLElement, anchor: HTMLElement): { x: number; gap: number } {
  const from = anchor.getBoundingClientRect();
  const to = node.getBoundingClientRect();
  return { x: from.left + from.width / 2 - to.left, gap: Math.max(0, from.top - to.bottom) };
}

export function layerEl(): HTMLElement | null {
  return typeof document === 'undefined'
    ? null
    : (document.getElementById('layer') ?? document.body);
}

export function Pop({
  open,
  anchor = null,
  edge = 'top',
  place = 'below-left',
  role = 'menu',
  label,
  className,
  focusIn = true,
  onClose,
  children,
}: PopProps) {
  const [mounted, setMounted] = useState(open);
  const el = useRef<HTMLDivElement>(null);
  const choreo = useRef<Choreo | null>(null);
  const stem = useRef<Stem | null>(null);
  const me = useRef({});
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  // Its trigger, kept past a close that clears it (a menu whose anchor is its open state).
  const trigger = useRef(anchor);
  if (anchor) trigger.current = anchor;
  const standing = useStanding();
  if (open && !mounted) setMounted(true);

  const putAt = (node: HTMLElement) => {
    placer(place, anchor)?.(node);
    if (edge !== 'stem' || !anchor) return;
    const { x, gap } = stemAt(node, anchor);
    node.style.setProperty('--stem-x', `${x}px`);
    node.style.setProperty('--stem-gap', `${gap}px`);
  };

  // Open: place it, lead the line from the trigger's centre, run the gesture. Close: the mirror,
  // then unmount if nothing reopened it meanwhile.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs on open, close and mount
  useLayoutEffect(() => {
    const node = el.current;
    if (!node) return;
    if (open) {
      if (!choreo.current) {
        putAt(node);
        const line = node.querySelector<HTMLElement>(':scope > .pline');
        if (line) {
          if (anchor) {
            const tr = anchor.getBoundingClientRect();
            const er = node.getBoundingClientRect();
            line.style.transformOrigin = `${clamp(tr.left + tr.width / 2 - er.left, 0, er.width)}px 0`;
          } else line.style.transformOrigin = '50% 0';
        }
        const surface = node.querySelector<HTMLElement>(':scope > .psurf');
        const from = trigger.current;
        if (edge === 'stem' && surface && from)
          stem.current = stemSweep(node, surface, () => stemAt(node, from));
        choreo.current = new Choreo(edge === 'stem' ? stemParts(node) : popParts(node, edge));
        // Portalled to the end of the document: it takes focus, or Tab would skip it.
        if (role !== 'status' && focusIn) focusFirst(node);
      }
      if (openPop && openPop.id !== me.current) openPop.close();
      openPop = { id: me.current, close: () => closeRef.current() };
      choreo.current.go(1);
      stem.current?.open();
    } else if (choreo.current) {
      if (openPop?.id === me.current) openPop = null;
      noteTrigger(trigger.current);
      // Focus inside it (or dropped to the page) goes back to its trigger, not to the body.
      const active = document.activeElement;
      if (active === document.body || node.contains(active)) returnFocus(trigger.current);
      const ch = choreo.current;
      const gone = stem.current?.close() ?? true;
      Promise.all([ch.go(0), gone]).then(([latest, back]) => {
        if (standing.current && latest && back && ch.dir === 0) {
          choreo.current = null;
          stem.current = null;
          setMounted(false);
        }
      });
    }
  }, [open, mounted]);

  // A menu moves by its arrows, Home and End. Tab leaves it: it closes, and the browser moves on
  // from its button.
  useEffect(() => {
    const node = el.current;
    if (!mounted || role !== 'menu' || !node) return;
    const key = (event: KeyboardEvent) => {
      const on = (event.target as HTMLElement).getAttribute('role');
      if (event.key === 'Tab' && on?.startsWith('menuitem')) {
        closeRef.current();
        trigger.current?.focus({ preventScroll: true });
      } else onMenuKey(node, event);
    };
    node.addEventListener('keydown', key);
    return () => node.removeEventListener('keydown', key);
  }, [mounted, role]);

  // The window resized while it is open: it stays by its trigger and inside the viewport.
  // biome-ignore lint/correctness/useExhaustiveDependencies: putAt reads what the list names
  useEffect(() => {
    if (!open) return;
    const again = () => {
      const node = el.current;
      if (node) putAt(node);
    };
    window.addEventListener('resize', again);
    return () => window.removeEventListener('resize', again);
  }, [open, anchor, place]);

  // A press outside closes it.
  useEffect(() => {
    if (!open) return;
    const down = (event: PointerEvent) => {
      const t = event.target as Node | null;
      if (!t || el.current?.contains(t) || anchor?.contains(t)) return;
      closeRef.current();
      // Pressed on something that takes no focus, the page would keep it: it goes to the trigger.
      focusBackAfterPress(document, trigger.current);
    };
    document.addEventListener('pointerdown', down, true);
    return () => document.removeEventListener('pointerdown', down, true);
  }, [open, anchor]);

  useEffect(
    () => () => {
      if (openPop?.id === me.current) openPop = null;
      stem.current?.dispose();
    },
    [],
  );

  // One opened from inside a dialog stands over it, so Escape is its own first.
  useEscape(open, anchor?.closest('[role="dialog"]') ? 'dialog' : 'pop', () => {
    closeRef.current();
    if (focusIn) anchor?.focus({ preventScroll: true });
  });
  // On the phone, Android's Back closes it, never the page under it (P7-R3-12). A status only
  // tells, so Back passes it by.
  useEffect(() => {
    if (!open || role === 'status') return;
    return holdBackOnPhone(() => closeRef.current());
  }, [open, role]);

  if (!mounted) return null;
  const pop = (
    // biome-ignore lint/a11y/useAriaPropsSupportedByRole: the role is a menu, a dialog or a status, all named
    <div
      ref={el}
      className={['pop', edge === 'stem' ? 's-stem' : `e-${edge}`, className]
        .filter(Boolean)
        .join(' ')}
      role={role}
      aria-label={label}
    >
      {edge === 'stem' ? null : (
        <i className="pline">
          <i className="glint" />
        </i>
      )}
      <div className="psurf">
        <div className="pin">
          <PopContext.Provider value={{ close: () => closeRef.current() }}>
            {children}
          </PopContext.Provider>
        </div>
      </div>
    </div>
  );
  const layer = layerEl();
  return layer ? createPortal(pop, layer) : pop;
}
