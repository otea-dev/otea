import {
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  type SyntheticEvent,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { MAX_MARK_CHARS } from '../../../../src/core/marks.ts';
import { t } from '../../i18n/i18n.ts';
import type { FileDraft } from '../../intake-files.ts';
import { shownFileName, tooLarge } from '../../intake-files.ts';
import { useEscape } from '../../kit/escape.ts';
import { Icon } from '../../kit/Icon.tsx';
import { Dialog } from '../../kit/pop/Dialog.tsx';
import { reduced } from '../../motion/reduced.ts';
import { holdBackOnPhone } from '../../phone/back.ts';
import { useKeyboardInset } from '../../phone/keyboard-inset.ts';
import { NoteBox } from '../annotate/NoteBox.tsx';
import type { Grip, Handling, Pin } from '../annotate/Pins.tsx';
import { inPercent, inPixels, type Size, type Spot } from '../annotate/spot.ts';
import { Camera } from '../viewer/camera.ts';
import type { Rect } from '../viewer/camera-math.ts';
import { Stage } from '../viewer/Stage.tsx';
import { canMark, type Mark, type Marking, marksOf, numberBefore } from './marks.ts';

// The pictures attached to what is being written, one at a time, with the review's own stage, pins
// and note box: tap or drag to mark, write or dictate the note, move and resize the marks, undo.
// It changes nothing but the marks of the draft, which the host keeps with the file.

// A drag shorter than this on both sides, in screen pixels, is a tap: a point, never a sliver.
const TAP = 14;
// A mark can never be resized smaller than this on screen.
const LEAST = 16;
// The id of the mark whose first note is being written.
const NEW = -1;

let made = 0;
const newId = () => {
  made += 1;
  return made;
};

type Writing = { id: number | null; spot: Spot; serial: number };

const touch = () =>
  typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches === true;

const stop = (event: SyntheticEvent) => event.stopPropagation();

// Parts of a picture painted over, for a host that offers it (a report): in percent, as marks are.
export type Covering = {
  of: (key: string) => readonly Spot[];
  set: (key: string, covers: readonly Spot[]) => void;
};
// What a host that takes fewer marks, or shorter notes, than the editor does says when full.
export type Limits = { marks: number; chars: number; full: string };

const NONE: readonly Spot[] = [];

export function MarkEditor({
  drafts,
  at,
  onAt,
  onMarks,
  onClose,
  note,
  title,
  covering,
  limits,
  base = 0,
}: {
  drafts: readonly FileDraft[];
  // The draft being marked; null: closed.
  at: string | null;
  onAt: (key: string) => void;
  onMarks: (key: string, marking: Marking) => void;
  onClose: () => void;
  // Something the person has to know about the marks shown.
  note?: string | undefined;
  // The heading, when the file's name says nothing to the person.
  title?: string | undefined;
  covering?: Covering | undefined;
  limits?: Limits | undefined;
  // The numbers already taken by pictures that are not among these drafts.
  base?: number;
}) {
  const images = drafts.filter((draft) => canMark(draft.file.name) && !tooLarge(draft.file));
  // The last one shown stays drawn while the dialog leaves.
  const last = useRef(at);
  if (at !== null) last.current = at;
  const index = images.findIndex((draft) => draft.key === last.current);
  const current = images[index];
  const open = at !== null && current !== undefined;
  // Every way out goes through the open note box, which saves what it holds, the words still to
  // come with it, and only then runs what was asked.
  const finish = useRef<(then: () => void) => void>((then) => then());
  const close = () => finish.current(onClose);
  // The button of the picture's walk that was pressed, to stand on in the picture it leads to.
  const walked = useRef<-1 | 1 | null>(null);
  const name =
    title ?? (current ? shownFileName(current.file.name, current.file.lastModified) : '');
  // What holds the editor (a sheet that keeps Tab in itself, pictures the arrows step through) gets
  // none of its keys, though React hands them to it from the dialog drawn apart.
  const own = (event: KeyboardEvent) => {
    if (event.key === 'Tab' || event.key.startsWith('Arrow')) event.stopPropagation();
  };
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: only keeps its keys to itself
    <div className="zm-keys" onKeyDown={own}>
      <Dialog
        open={open}
        label={title ?? t('markup.title', { name })}
        onClose={close}
        size="lg"
        className="zm-dialog"
      >
        {current ? (
          // It is drawn outside its host in the page, but React still hands it the host's events: a
          // note saved here is never the message or the form being sent, a drop or a paste never a
          // file added.
          // biome-ignore lint/a11y/noStaticElementInteractions: only keeps its events to itself
          <div className="zm" onSubmit={stop} onPaste={stop} onDrop={stop} onDragOver={stop}>
            <Board
              key={current.key}
              draft={current}
              name={name}
              before={base + numberBefore(drafts, current.key)}
              covering={covering}
              limits={limits}
              index={index}
              images={images}
              finish={finish}
              walked={walked}
              note={note}
              onAt={onAt}
              onMarks={onMarks}
              onDone={close}
            />
          </div>
        ) : null}
      </Dialog>
    </div>
  );
}

function usePicture(file: File): (Size & { src: string }) | 'failed' | null {
  const [picture, setPicture] = useState<(Size & { src: string }) | 'failed' | null>(null);
  useEffect(() => {
    const src = URL.createObjectURL(file);
    const img = new Image();
    let here = true;
    img.onload = () => {
      if (here) setPicture({ src, w: img.naturalWidth, h: img.naturalHeight });
    };
    img.onerror = () => {
      if (here) setPicture('failed');
    };
    img.src = src;
    return () => {
      here = false;
      URL.revokeObjectURL(src);
    };
  }, [file]);
  return picture;
}

// The marks and covers as they were before each change, per draft, for as long as the draft is
// there: closing the editor and coming back keeps what can be undone.
type Was = { marks: readonly Mark[]; covers: readonly Spot[] };
const histories = new WeakMap<File, Was[]>();

function Board({
  draft,
  name,
  before,
  index,
  images,
  finish,
  walked,
  note,
  onAt,
  onMarks,
  onDone,
  covering,
  limits,
}: {
  covering?: Covering | undefined;
  limits?: Limits | undefined;
  draft: FileDraft;
  name: string;
  before: number;
  index: number;
  images: readonly FileDraft[];
  finish: { current: (then: () => void) => void };
  walked: { current: -1 | 1 | null };
  note?: string | undefined;
  onAt: (key: string) => void;
  onMarks: (key: string, marking: Marking) => void;
  onDone: () => void;
}) {
  const picture = usePicture(draft.file);
  const ready = picture !== null && picture !== 'failed' ? picture : null;
  const size: Size = ready ?? { w: 1, h: 1 };
  const camera = useMemo(() => new Camera(), []);
  camera.instant = reduced();
  camera.sliver = 0.25;
  useEffect(() => () => camera.destroy(), [camera]);
  const look = useSyncExternalStore(camera.subscribe, camera.snapshot);
  const root = useRef<HTMLDivElement>(null);
  const keysId = useId();
  const marks = marksOf(draft);
  const [tool, setTool] = useState<'mark' | 'cover' | 'none'>('mark');
  const marking = tool !== 'none';
  const covers = covering?.of(draft.key) ?? NONE;
  const coverIds = useRef<number[]>([]);
  while (coverIds.current.length < covers.length) coverIds.current.push(newId());
  const coverAt = (id: number) => coverIds.current.slice(0, covers.length).indexOf(id);
  const [writing, setWriting] = useState<Writing | null>(null);
  const [dragging, setDragging] = useState<{ id: number; spot: Spot } | null>(null);
  const dragged = useRef(false);
  const [said, setSaid] = useState('');
  const keyboard = useKeyboardInset(writing !== null && touch());
  if (!histories.has(draft.file)) histories.set(draft.file, []);
  const history = histories.get(draft.file) as Was[];

  const keep = (next: readonly Mark[]) => onMarks(draft.key, { ...size, marks: next });
  const change = (next: readonly Mark[]) => {
    history.push({ marks, covers });
    keep(next);
  };
  const changeCovers = (next: readonly Spot[]) => {
    history.push({ marks, covers });
    covering?.set(draft.key, next);
  };
  const uncover = (at: number) => {
    coverIds.current.splice(at, 1);
    changeCovers(covers.filter((_, i) => i !== at));
    setSaid(t('markup.uncovered', { n: at + 1 }));
    focusTool();
  };
  const full = limits !== undefined && marks.length >= limits.marks;
  const [hitFull, setHitFull] = useState(false);
  const numberOf = (id: number | null) => {
    const i = marks.findIndex((mark) => mark.id === id);
    return before + (i < 0 ? marks.length : i) + 1;
  };

  // What the open box holds is kept: a new mark with words is saved, one without is dropped. The
  // box does it (`leaveBox`), so words still being dictated are waited for.
  const leaveBox = useRef<((then: () => void) => void) | null>(null);
  const settle = (then: () => void) => {
    if (writing && leaveBox.current) leaveBox.current(then);
    else then();
  };
  finish.current = settle;

  const write = (next: { id: number | null; spot: Spot }) =>
    setWriting({ ...next, serial: newId() });
  // The words of the open box, on the picture: a new mark, or the mark it is about. Its id.
  const keepNote = (text: string): number => {
    const id = writing?.id ?? newId();
    if (!writing || text === '') return id;
    if (writing.id === null) change([...marks, { id, spot: writing.spot, text }]);
    else if (marks.some((mark) => mark.id === id && mark.text !== text))
      change(marks.map((mark) => (mark.id === id ? { ...mark, text } : mark)));
    return id;
  };
  // Both once the page has been drawn: in a narrow window the tools are away while a note is
  // written.
  const focusPin = (id: number) =>
    requestAnimationFrame(() =>
      root.current?.querySelector<HTMLElement>(`[data-pin="${id}"]`)?.focus(),
    );
  const focusTool = () =>
    requestAnimationFrame(() => root.current?.querySelector<HTMLElement>('.zm-mark')?.focus());

  const place = (rect: Rect) => {
    if (!ready) return;
    // A press on the ground beside the picture marks nothing.
    if (rect.x > size.w || rect.y > size.h || rect.x + rect.w < 0 || rect.y + rect.h < 0) return;
    const sliver = rect.w * camera.scale < TAP && rect.h * camera.scale < TAP;
    if (tool === 'cover') {
      // A tap covers a small box round it; a drag covers what it drew, inside the picture.
      const wide = sliver ? 96 / camera.scale : rect.w;
      const tall = sliver ? 32 / camera.scale : rect.h;
      const left = sliver ? rect.x + rect.w / 2 - wide / 2 : rect.x;
      const top = sliver ? rect.y + rect.h / 2 - tall / 2 : rect.y;
      const x = Math.max(0, left);
      const y = Math.max(0, top);
      const box = {
        x,
        y,
        w: Math.min(size.w, left + wide) - x,
        h: Math.min(size.h, top + tall) - y,
      };
      settle(() => changeCovers([...covers, inPercent(box, size)]));
      return;
    }
    if (full) {
      setHitFull(true);
      return;
    }
    const spot = inPercent(
      sliver ? { x: rect.x + rect.w / 2, y: rect.y + rect.h / 2, w: 0, h: 0 } : rect,
      size,
    );
    // With words written the open note is saved; a new mark with none gives way to this one.
    settle(() => write({ id: null, spot }));
  };

  // A zone in the middle of what is in sight: for the keyboard, and for a finger that would rather
  // place and then move it.
  const addZone = () => {
    const pane = root.current?.querySelector('.vw-pane')?.getBoundingClientRect();
    if (!pane || !ready) return;
    const centre = camera.pointAt(pane.width / 2, pane.height / 2);
    const w = Math.min(size.w, Math.min(160, pane.width / 2) / camera.scale);
    const h = Math.min(size.h, Math.min(96, pane.height / 3) / camera.scale);
    const within = (n: number, max: number) => Math.min(max, Math.max(0, n));
    place({
      x: within(centre.u - w / 2, size.w - w),
      y: within(centre.v - h / 2, size.h - h),
      w,
      h,
    });
  };

  const spotOf = (id: number): Spot | undefined =>
    id === NEW ? writing?.spot : marks.find((mark) => mark.id === id)?.spot;
  const move = (id: number, spot: Spot) => {
    if (id === NEW) setWriting((was) => (was ? { ...was, spot } : was));
    else change(marks.map((mark) => (mark.id === id ? { ...mark, spot } : mark)));
  };
  const remove = (id: number) => {
    const n = numberOf(id);
    if (writing?.id === id || id === NEW) setWriting(null);
    if (id !== NEW) change(marks.filter((mark) => mark.id !== id));
    setSaid(t('markup.removed', { n }));
    focusTool();
  };
  const undo = () => {
    const was = history.pop();
    if (!was) return;
    setWriting(null);
    keep(was.marks);
    covering?.set(draft.key, was.covers);
    setSaid(t('markup.undone'));
    // With nothing left to undo its button goes off, and would take the focus out of the editor.
    if (history.length === 0 && document.activeElement?.classList.contains('zm-undo'))
      root.current?.querySelector<HTMLElement>('.zm-mark')?.focus();
  };
  const openNote = (id: number) => {
    if (id === NEW) {
      root.current?.querySelector<HTMLTextAreaElement>('.rv-composer textarea')?.focus();
      return;
    }
    if (writing?.id === id) return;
    const mark = marks.find((each) => each.id === id);
    if (mark) settle(() => write({ id, spot: mark.spot }));
  };

  const onGrab = (id: number, grip: Grip, event: PointerEvent<HTMLButtonElement>) => {
    const from = spotOf(id);
    if (!from || (event.pointerType === 'mouse' && event.button !== 0)) return;
    event.preventDefault();
    event.stopPropagation();
    const pin = event.currentTarget;
    pin.focus({ preventScroll: true });
    pin.setPointerCapture?.(event.pointerId);
    const start = { x: event.clientX, y: event.clientY };
    const px = inPixels(from, size);
    const scale = camera.scale;
    let moved: Spot | null = null;
    dragged.current = false;
    const clamp = (n: number, max: number) => Math.min(max, Math.max(0, n));
    const onMove = (e: globalThis.PointerEvent) => {
      const dx = e.clientX - start.x;
      const dy = e.clientY - start.y;
      if (!moved && Math.hypot(dx, dy) < 5) return;
      dragged.current = true;
      const u = dx / scale;
      const v = dy / scale;
      let next: Rect;
      if (grip === 'move')
        next = {
          x: clamp(px.x + u, size.w - px.w),
          y: clamp(px.y + v, size.h - px.h),
          w: px.w,
          h: px.h,
        };
      else {
        const least = LEAST / scale;
        const west = grip === 'nw' || grip === 'sw';
        const north = grip === 'nw' || grip === 'ne';
        const left = west ? clamp(px.x + u, px.x + px.w - least) : px.x;
        const right = west ? px.x + px.w : Math.max(px.x + least, clamp(px.x + px.w + u, size.w));
        const top = north ? clamp(px.y + v, px.y + px.h - least) : px.y;
        const foot = north ? px.y + px.h : Math.max(px.y + least, clamp(px.y + px.h + v, size.h));
        next = { x: left, y: top, w: right - left, h: foot - top };
      }
      moved = inPercent(next, size);
      // A zone that was moved stays a zone, a point a point.
      if (px.w === 0) moved = { ...moved, w: 0, h: 0 };
      setDragging({ id, spot: moved });
    };
    const end = (e: globalThis.PointerEvent) => {
      pin.removeEventListener('pointermove', onMove);
      pin.removeEventListener('pointerup', end);
      pin.removeEventListener('pointercancel', end);
      setDragging(null);
      if (moved && e.type === 'pointerup') move(id, moved);
    };
    pin.addEventListener('pointermove', onMove);
    pin.addEventListener('pointerup', end);
    pin.addEventListener('pointercancel', end);
  };

  const onKey = (id: number, event: KeyboardEvent<HTMLButtonElement>) => {
    const covered = coverAt(id);
    if (covered >= 0) {
      if (event.key === 'Delete' || event.key === 'Backspace') {
        event.preventDefault();
        event.stopPropagation();
        uncover(covered);
      }
      return;
    }
    const spot = spotOf(id);
    if (!spot) return;
    if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault();
      event.stopPropagation();
      remove(id);
      return;
    }
    const step = event.shiftKey ? 5 : 1;
    const arrows: Record<string, [number, number]> = {
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowUp: [0, -step],
      ArrowDown: [0, step],
    };
    const by = arrows[event.key];
    if (!by) return;
    event.preventDefault();
    event.stopPropagation();
    const [dx, dy] = by;
    const clamp = (n: number, low: number, high: number) =>
      Math.round(Math.min(high, Math.max(low, n)) * 10) / 10;
    if (event.altKey) {
      if (spot.w === 0) return;
      move(id, {
        ...spot,
        w: clamp(spot.w + dx, 1, 100 - spot.x),
        h: clamp(spot.h + dy, 1, 100 - spot.y),
      });
    } else
      move(id, {
        ...spot,
        x: clamp(spot.x + dx, 0, 100 - spot.w),
        y: clamp(spot.y + dy, 0, 100 - spot.h),
      });
  };
  const handling: Handling = { onGrab, onKey, keys: keysId };

  const shown = (id: number, spot: Spot): Rect =>
    inPixels(dragging?.id === id ? dragging.spot : spot, size);
  const pins: Pin[] = [
    ...covers.map((spot, i) => ({
      id: coverIds.current[i] as number,
      n: 0,
      rect: inPixels(spot, size),
      label: t('markup.uncover', { n: i + 1 }),
      bare: 'cover' as const,
    })),
    ...marks.map((mark, i) => ({
      id: mark.id,
      n: before + i + 1,
      rect: shown(mark.id, mark.spot),
      label: mark.text,
      on: writing?.id === mark.id,
    })),
    ...(writing && writing.id === null
      ? [{ id: NEW, n: before + marks.length + 1, rect: shown(NEW, writing.spot), on: true }]
      : []),
  ];

  // Escape closes the open note, keeping what it holds; «Cancel» is the way to drop it.
  const closeNote = () => {
    const id = writing?.id;
    settle(() => {
      if (typeof id === 'number') focusPin(id);
      else focusTool();
    });
  };
  useEscape(writing !== null, 'dialog', closeNote);
  // On the phone, Back does as Escape: it closes the note, the editor stays. One taken while the
  // note still waits for dictated words is held again, so the next never reaches the page under.
  const closing = useRef(closeNote);
  closing.current = closeNote;
  const noteOpen = writing !== null;
  const [backs, setBacks] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: held again after each Back
  useEffect(() => {
    if (!noteOpen) return;
    return holdBackOnPhone(() => {
      setBacks((n) => n + 1);
      closing.current();
    });
  }, [noteOpen, backs]);

  const step = (by: -1 | 1) => {
    const next = images[index + by];
    if (!next) return;
    settle(() => {
      walked.current = by;
      onAt(next.key);
    });
  };
  // The picture the walk leads to is drawn anew: the focus goes on to its button of the walk, or,
  // at an end of it, to the tool.
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, as the picture comes
  useLayoutEffect(() => {
    const by = walked.current;
    if (by === null) return;
    walked.current = null;
    const button = root.current?.querySelector<HTMLButtonElement>(`.zm-nav [data-by="${by}"]`);
    const stand = button && !button.disabled ? button : root.current?.querySelector('.zm-mark');
    (stand as HTMLElement | null | undefined)?.focus();
  }, []);
  const n = writing ? numberOf(writing.id) : 0;
  const editing = writing?.id === null ? undefined : marks.find((mark) => mark.id === writing?.id);
  // The box stands away from the mark it is about: decided before it is painted, so it never
  // jumps, and it stays there while the mark is moved.
  const middleOf = (spot: Spot) =>
    camera.screenOf(((spot.x + spot.w / 2) / 100) * size.w, ((spot.y + spot.h / 2) / 100) * size.h)
      .y;
  const [boxAt, setBoxAt] = useState<'top' | 'bottom'>('bottom');
  // biome-ignore lint/correctness/useExhaustiveDependencies: once per box
  useLayoutEffect(() => {
    const pane = root.current?.querySelector('.vw-pane')?.getBoundingClientRect();
    if (writing && pane)
      setBoxAt(!touch() && middleOf(writing.spot) > pane.height / 2 ? 'top' : 'bottom');
  }, [writing?.serial]);
  // On a phone the box and the keyboard take half the room: the picture is moved so the mark
  // stays in sight.
  // biome-ignore lint/correctness/useExhaustiveDependencies: once per box, and when the keyboard comes
  useEffect(() => {
    if (!writing || !touch()) return;
    const timer = setTimeout(() => {
      const pane = root.current?.querySelector('.vw-pane')?.getBoundingClientRect();
      const box = root.current?.querySelector('.zm-note')?.getBoundingClientRect();
      if (!pane || !box) return;
      const room = Math.max(48, pane.height - box.height - 24);
      const middle = middleOf(writing.spot);
      if (middle > room || middle < 0) camera.panBy(0, room / 2 - middle);
    }, 80);
    return () => clearTimeout(timer);
  }, [writing?.serial, keyboard]);

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: Ctrl+Z of whatever has the keyboard here
    <div
      ref={root}
      className="zm-board"
      data-writing={writing ? '' : undefined}
      style={{ '--kb': `${keyboard}px` } as CSSProperties}
      onKeyDown={(event) => {
        if (event.key.toLowerCase() !== 'z' || !(event.ctrlKey || event.metaKey) || event.shiftKey)
          return;
        if ((event.target as HTMLElement).matches('input, textarea')) return;
        event.preventDefault();
        undo();
      }}
    >
      <header className="zm-head">
        <h2 title={name}>{name}</h2>
        {images.length > 1 ? (
          <fieldset className="zm-nav" aria-label={t('markup.pictures')}>
            <button
              type="button"
              className="btn quiet icon sm"
              aria-label={t('markup.prev')}
              data-by="-1"
              disabled={index <= 0}
              onClick={() => step(-1)}
            >
              <Icon name="left" />
            </button>
            <span>{t('markup.of', { n: index + 1, total: images.length })}</span>
            <button
              type="button"
              className="btn quiet icon sm"
              aria-label={t('markup.next')}
              data-by="1"
              disabled={index >= images.length - 1}
              onClick={() => step(1)}
            >
              <Icon name="right" />
            </button>
          </fieldset>
        ) : null}
        <button
          type="button"
          className="btn quiet sm zm-undo"
          disabled={history.length === 0}
          onClick={undo}
        >
          <Icon name="undo" />
          <span>{t('markup.undo')}</span>
        </button>
        <button type="button" className="btn primary sm zm-done" onClick={onDone}>
          {t('markup.done')}
        </button>
      </header>
      {note || (hitFull && full) ? (
        <p className="zm-notice" role="status">
          {hitFull && full ? limits?.full : note}
        </p>
      ) : null}
      <div className="zm-body">
        <div className="zm-work">
          <div className="zm-room">
            <div
              className="vw vw-embed zm-view"
              data-phase="in"
              data-marking={marking ? 'true' : undefined}
            >
              <Stage
                camera={camera}
                panes={[
                  {
                    key: 'one',
                    layers: ready
                      ? [{ key: ready.src, src: ready.src, alt: name, w: ready.w, h: ready.h }]
                      : [],
                    pins,
                  },
                ]}
                inset={{ top: 12, right: 8, bottom: 12, left: 8 }}
                content={size}
                marking={marking}
                onMark={({ rect }) => place(rect)}
                onPin={(id) => {
                  const covered = coverAt(id);
                  if (covered >= 0) uncover(covered);
                  else if (!dragged.current) openNote(id);
                  dragged.current = false;
                }}
                handling={handling}
                wheelPans={look.mode === 'width'}
                touchSwipe={false}
              />
            </div>
            {picture === 'failed' ? (
              <p className="zm-failed" role="alert">
                {t('markup.cannotDraw', { name })}
              </p>
            ) : null}
            {writing ? (
              <div className="zm-note" data-at={boxAt}>
                <NoteBox
                  key={writing.serial}
                  words={{
                    label: t('markup.note', { n }),
                    placeholder: t('markup.placeholder'),
                    save: t('markup.save'),
                    cancel: t('common.cancel'),
                    remove: t('markup.remove'),
                  }}
                  where={<b>{t('markup.note', { n })}</b>}
                  existing={editing?.text}
                  name={`mark:${draft.key}:${writing.id ?? 'new'}`}
                  maxLength={limits?.chars ?? MAX_MARK_CHARS}
                  keeps
                  leaveRef={leaveBox}
                  onKeep={(text) => {
                    keepNote(text);
                    setWriting(null);
                  }}
                  onSave={(text) => {
                    focusPin(keepNote(text));
                    setWriting(null);
                  }}
                  onCancel={() => {
                    setWriting(null);
                    if (writing.id !== null) focusPin(writing.id);
                    else focusTool();
                  }}
                  onRemove={writing.id === null ? undefined : () => remove(writing.id as number)}
                />
              </div>
            ) : null}
          </div>
          <div className="zm-tools">
            <button
              type="button"
              className="btn quiet zm-mark"
              aria-pressed={tool === 'mark'}
              onClick={() => setTool((was) => (was === 'mark' ? 'none' : 'mark'))}
            >
              <Icon name="pen" />
              {t('markup.tool')}
            </button>
            {covering ? (
              <button
                type="button"
                className="btn quiet zm-mark zm-cover"
                aria-pressed={tool === 'cover'}
                onClick={() => setTool((was) => (was === 'cover' ? 'mark' : 'cover'))}
              >
                <i aria-hidden="true" />
                {t('markup.cover')}
              </button>
            ) : null}
            <button type="button" className="btn quiet" disabled={!ready} onClick={addZone}>
              <Icon name="plus" />
              {t('markup.add')}
            </button>
            <p className="zm-hint">
              {t(
                tool === 'cover'
                  ? 'markup.coverHint'
                  : tool === 'none'
                    ? 'markup.hintOff'
                    : touch()
                      ? 'markup.hintTouch'
                      : 'markup.hint',
              )}
            </p>
            <fieldset className="zm-zoom" aria-label={t('markup.zoom')}>
              <button
                type="button"
                className="btn quiet icon sm"
                aria-label={t('markup.zoomOut')}
                onClick={() => camera.step(-1)}
              >
                <span aria-hidden="true">−</span>
              </button>
              <button type="button" className="btn quiet sm" onClick={() => camera.refit(true)}>
                {t('markup.fit')}
              </button>
              <button
                type="button"
                className="btn quiet icon sm"
                aria-label={t('markup.zoomIn')}
                onClick={() => camera.step(1)}
              >
                <span aria-hidden="true">+</span>
              </button>
            </fieldset>
          </div>
        </div>
        <section className="zm-list" aria-label={t('markup.list')}>
          <h3>{t('markup.list')}</h3>
          {marks.length === 0 ? (
            <p>{t('markup.none')}</p>
          ) : (
            <ol>
              {marks.map((mark, i) => (
                <li key={mark.id} data-on={writing?.id === mark.id || undefined}>
                  <button type="button" className="zm-row" onClick={() => openNote(mark.id)}>
                    <i>{before + i + 1}</i>
                    <span>{mark.text}</span>
                  </button>
                  <button
                    type="button"
                    className="btn quiet icon sm"
                    aria-label={t('markup.delete', { n: before + i + 1 })}
                    onClick={() => remove(mark.id)}
                  >
                    <Icon name="close" />
                  </button>
                </li>
              ))}
            </ol>
          )}
          {covers.length > 0 ? (
            <ul className="zm-covers" aria-label={t('markup.covers')}>
              {covers.map((spot, i) => (
                <li key={`${spot.x}:${spot.y}:${spot.w}:${spot.h}`}>
                  <i aria-hidden="true" />
                  <span>{t('markup.covered', { n: i + 1 })}</span>
                  <button
                    type="button"
                    className="btn quiet icon sm"
                    aria-label={t('markup.uncover', { n: i + 1 })}
                    onClick={() => uncover(i)}
                  >
                    <Icon name="close" />
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </section>
      </div>
      <p id={keysId} className="visually-hidden">
        {t('markup.keys')}
      </p>
      <p className="visually-hidden" role="status">
        {said}
      </p>
    </div>
  );
}
