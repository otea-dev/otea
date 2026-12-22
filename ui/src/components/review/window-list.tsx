import {
  type HTMLAttributes,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';

// Only what is near the screen is on the page: blocks of uneven height (code, prose) are drawn when
// they come near and leave their measured height behind, and rows of one height (a table, a tree)
// are drawn by their place. Both work inside whatever scrolls them: the view on the desk, the
// column of cards on a phone.

export function scrollerOf(el: Element): HTMLElement | null {
  for (let at = el.parentElement; at; at = at.parentElement) {
    const { overflowY } = getComputedStyle(at);
    if (overflowY === 'auto' || overflowY === 'scroll') return at;
  }
  return null;
}

// ---- blocks of uneven height ----
type Watch = { observer: IntersectionObserver; of: WeakMap<Element, (near: boolean) => void> };
const watches = new WeakMap<object, Watch>();

function watch(el: Element, tell: (near: boolean) => void): () => void {
  const root = scrollerOf(el);
  const key = root ?? el.ownerDocument;
  let w = watches.get(key);
  if (!w) {
    const of: Watch['of'] = new WeakMap();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const e of entries) of.get(e.target)?.(e.isIntersecting);
      },
      { root, rootMargin: '900px 0px' },
    );
    w = { observer, of };
    watches.set(key, w);
  }
  w.of.set(el, tell);
  w.observer.observe(el);
  return () => w.observer.unobserve(el);
}

export function Lazy({
  estimate,
  eager = false,
  children,
  ...rest
}: {
  estimate: number;
  // Drawn from the start, for what is at the top: the first paint waits for no observer.
  eager?: boolean;
  children: () => ReactNode;
} & Omit<HTMLAttributes<HTMLDivElement>, 'children'>) {
  const ref = useRef<HTMLDivElement>(null);
  const [seen, setNear] = useState(eager || typeof IntersectionObserver === 'undefined');
  const near = seen || eager;
  const height = useRef<number | undefined>(undefined);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    return watch(el, (coming) => {
      if (!coming && el.offsetHeight > 0) height.current = el.offsetHeight;
      setNear(coming);
    });
  }, []);
  return (
    <div
      ref={ref}
      {...rest}
      style={near ? rest.style : { ...rest.style, height: height.current ?? estimate }}
    >
      {near ? children() : null}
    </div>
  );
}

// ---- rows of one height ----
// Past this height a browser cannot lay a box out: the scroll is then read in proportion.
const MAX_HEIGHT = 8_000_000;
const OVER = 8;

export type Rows = {
  ref: RefObject<HTMLDivElement | null>;
  // The height of the whole list, where the drawn rows start in it, and which they are.
  height: number;
  offset: number;
  first: number;
  end: number;
  // Brings a row into sight.
  reveal: (index: number) => void;
};

export function useRows(count: number, row: number): Rows {
  const ref = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState({ top: 0, view: 800 });
  const height = Math.min(count * row, MAX_HEIGHT);

  // Looked for once: asking the styles of every ancestor on each frame of a scroll is dear.
  const around = useRef<{ el: Element; scroller: HTMLElement | null } | null>(null);
  const scrollerFor = useCallback((el: Element) => {
    if (around.current?.el !== el) around.current = { el, scroller: scrollerOf(el) };
    return around.current.scroller;
  }, []);

  const measure = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const scroller = scrollerFor(el);
    const box = scroller?.getBoundingClientRect();
    const view = box?.height || window.innerHeight || 800;
    const top = Math.max(0, (box?.top ?? 0) - el.getBoundingClientRect().top);
    setAt((was) => (was.top === top && was.view === view ? was : { top, view }));
  }, [scrollerFor]);

  useLayoutEffect(() => {
    measure();
  });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const target: EventTarget = scrollerFor(el) ?? window;
    target.addEventListener('scroll', measure, { passive: true });
    window.addEventListener('resize', measure);
    return () => {
      target.removeEventListener('scroll', measure);
      window.removeEventListener('resize', measure);
    };
  }, [measure, scrollerFor]);

  // Where in the whole list the top of the view is.
  const full = count * row;
  const scale = full > height ? (full - at.view) / Math.max(1, height - at.view) : 1;
  const virtual = Math.min(at.top * scale, Math.max(0, full - row));
  const first = Math.max(0, Math.floor(virtual / row) - OVER);
  const end = Math.min(count, Math.ceil((virtual + at.view) / row) + OVER);
  const offset = scale === 1 ? first * row : Math.max(0, at.top - (virtual - first * row));

  const reveal = useCallback(
    (index: number) => {
      const el = ref.current;
      if (!el) return;
      const scroller = scrollerFor(el) ?? document.scrollingElement;
      if (!scroller) return;
      const box = scroller.getBoundingClientRect();
      const view = box.height || window.innerHeight || 800;
      const top = Math.max(0, box.top - el.getBoundingClientRect().top);
      const ratio = full > height ? (height - view) / Math.max(1, full - view) : 1;
      const want = index * row * ratio;
      const size = row * ratio;
      // The head of a list stays under its own sticky head.
      if (want >= top + row && want + size <= top + view - row) return;
      scroller.scrollTop += want - top - view / 3;
      measure();
    },
    [full, height, row, measure, scrollerFor],
  );

  return { ref, height, offset, first, end, reveal };
}

// ---- a grid walked by the keyboard ----
export type Cursor = { row: number; col: number };

// One stop for Tab, the arrows move inside: a list of thousands of rows is one control. Each cell of
// the drawn rows carries `data-at="row:col"`; the one the cursor is on is focused once it is drawn.
export function useGrid(rows: number, cols: number, reveal: (row: number, col: number) => void) {
  const [cursor, setCursor] = useState<Cursor>({ row: 0, col: 0 });
  const root = useRef<HTMLDivElement>(null);
  const wanted = useRef(false);
  const clamp = (c: Cursor): Cursor => ({
    row: Math.max(0, Math.min(rows - 1, c.row)),
    col: Math.max(0, Math.min(cols - 1, c.col)),
  });
  const here = clamp(cursor);

  useEffect(() => {
    if (!wanted.current) return;
    const cell = root.current?.querySelector<HTMLElement>(`[data-at="${here.row}:${here.col}"]`);
    if (cell) {
      wanted.current = false;
      cell.focus({ preventScroll: true });
      cell.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    }
  });

  const go = (next: Cursor) => {
    const to = clamp(next);
    wanted.current = true;
    reveal(to.row, to.col);
    setCursor(to);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    const { row, col } = here;
    const to =
      e.key === 'ArrowDown'
        ? { row: row + 1, col }
        : e.key === 'ArrowUp'
          ? { row: row - 1, col }
          : e.key === 'ArrowRight'
            ? { row, col: col + 1 }
            : e.key === 'ArrowLeft'
              ? { row, col: col - 1 }
              : e.key === 'PageDown'
                ? { row: row + 20, col }
                : e.key === 'PageUp'
                  ? { row: row - 20, col }
                  : e.key === 'Home'
                    ? { row: e.ctrlKey ? 0 : row, col: 0 }
                    : e.key === 'End'
                      ? { row: e.ctrlKey ? rows - 1 : row, col: cols - 1 }
                      : null;
    if (!to) return;
    e.preventDefault();
    e.stopPropagation();
    go(to);
  };

  return { root, cursor: here, setCursor, go, onKeyDown };
}
