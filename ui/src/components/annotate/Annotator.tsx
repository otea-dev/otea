import { type ReactNode, useRef, useState } from 'react';
import { NoteBox, type NoteBoxWords } from './NoteBox.tsx';
import { type Pin, Pins } from './Pins.tsx';
import { inPercent, type Pt, type Spot, spotBetween } from './spot.ts';

// The annotation tool on anything that is looked at (a screenshot in the conversation, a live
// diagram): a press marks a point, a drag a zone, a note is written on it, and the notes stand as
// numbered pins. With the keyboard, the arrows move a cross (Shift moves it farther) and Enter
// marks there. It draws over its content and keeps nothing: the host keeps the notes.
// (The review's pictures use the same pins, box and places through their own camera.)

export type AnnotatorMark = { id: number; spot: Spot; text: string };

export type AnnotatorWords = NoteBoxWords & {
  // The tool's button, and what it says while marking.
  mark: string;
  marking: string;
  where: (spot: Spot) => ReactNode;
};

export function Annotator({
  words,
  marks,
  onAdd,
  onEdit,
  onRemove,
  children,
}: {
  words: AnnotatorWords;
  marks: readonly AnnotatorMark[];
  onAdd: (spot: Spot, text: string) => void;
  onEdit?: (id: number, text: string) => void;
  onRemove?: (id: number) => void;
  children: ReactNode;
}) {
  const [marking, setMarking] = useState(false);
  const [from, setFrom] = useState<Pt | null>(null);
  const [drawing, setDrawing] = useState<Spot | null>(null);
  const [cross, setCross] = useState<Pt>({ x: 50, y: 50 });
  const [open, setOpen] = useState<{ spot: Spot; id?: number } | null>(null);
  const surface = useRef<HTMLDivElement>(null);
  const tool = useRef<HTMLButtonElement>(null);

  const at = (e: { clientX: number; clientY: number }) => {
    const box = surface.current?.getBoundingClientRect();
    return box ? { pt: { x: e.clientX - box.left, y: e.clientY - box.top }, box } : null;
  };
  const close = () => {
    setOpen(null);
    tool.current?.focus();
  };
  const place = (spot: Spot) => {
    setMarking(false);
    setDrawing(null);
    setFrom(null);
    setOpen({ spot });
  };
  const pins: Pin[] = marks.map((m, i) => ({
    id: m.id,
    n: i + 1,
    rect: m.spot,
    label: m.text,
    on: open?.id === m.id,
  }));
  const editing = open?.id === undefined ? undefined : marks.find((m) => m.id === open.id);

  return (
    <div className="an" data-marking={marking ? 'true' : undefined}>
      <div className="an-content">{children}</div>
      <div className="an-pins">
        <Pins
          pins={pins}
          unit="%"
          draft={drawing ?? open?.spot}
          onPin={(id) => {
            const mark = marks.find((m) => m.id === id);
            if (mark) setOpen({ spot: mark.spot, id });
          }}
        />
      </div>
      {marking ? (
        <div
          ref={surface}
          className="an-surface"
          role="application"
          aria-label={words.marking}
          // biome-ignore lint/a11y/noNoninteractiveTabindex: the keyboard marks here
          tabIndex={0}
          onPointerDown={(e) => {
            const here = at(e);
            if (!here) return;
            e.currentTarget.setPointerCapture?.(e.pointerId);
            setFrom(here.pt);
          }}
          onPointerMove={(e) => {
            const here = from && at(e);
            if (here) setDrawing(inPercent(spotBetween(from, here.pt), sizeOf(here.box)));
          }}
          onPointerUp={(e) => {
            const here = from && at(e);
            if (here) place(inPercent(spotBetween(from, here.pt), sizeOf(here.box)));
          }}
          onPointerCancel={() => {
            setFrom(null);
            setDrawing(null);
          }}
          onKeyDown={(e) => {
            const step = e.shiftKey ? 10 : 2;
            const move = (dx: number, dy: number) =>
              setCross((c) => ({
                x: Math.min(100, Math.max(0, c.x + dx)),
                y: Math.min(100, Math.max(0, c.y + dy)),
              }));
            if (e.key === 'ArrowLeft') move(-step, 0);
            else if (e.key === 'ArrowRight') move(step, 0);
            else if (e.key === 'ArrowUp') move(0, -step);
            else if (e.key === 'ArrowDown') move(0, step);
            else if (e.key === 'Enter') place({ ...cross, w: 0, h: 0 });
            else return;
            e.preventDefault();
            e.stopPropagation();
          }}
        >
          <i className="an-cross" style={{ left: `${cross.x}%`, top: `${cross.y}%` }} />
        </div>
      ) : null}
      <button
        ref={tool}
        type="button"
        className="btn quiet sm an-tool"
        aria-pressed={marking}
        onClick={() => {
          setMarking((m) => !m);
          setOpen(null);
          requestAnimationFrame(() => surface.current?.focus());
        }}
      >
        {words.mark}
      </button>
      {open ? (
        <NoteBox
          key={open.id ?? 'new'}
          name={`annotate:${open.id ?? JSON.stringify(open.spot)}`}
          words={words}
          where={words.where(open.spot)}
          existing={editing?.text}
          onSave={(text) => {
            if (open.id === undefined) onAdd(open.spot, text);
            else onEdit?.(open.id, text);
            close();
          }}
          onCancel={close}
          onRemove={
            open.id !== undefined && onRemove
              ? () => {
                  onRemove(open.id as number);
                  close();
                }
              : undefined
          }
        />
      ) : null}
    </div>
  );
}

const sizeOf = (box: DOMRect) => ({ w: box.width || 1, h: box.height || 1 });
