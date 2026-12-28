import type { KeyboardEvent, PointerEvent } from 'react';
import type { Spot } from './spot.ts';

// The notes drawn on a picture: numbered pins on their points and zones, and the zone being drawn.
// Positions are in the pixels of the box they are drawn in (or percent with `unit`).

export type Pin = {
  id: number;
  n: number;
  rect: Spot;
  on?: boolean;
  // What a screen reader is told of it (the note's words).
  label?: string;
  // Draws no number: 'hit' is a place to tap over a number the picture already has, 'lit' only
  // lights a place up, 'cover' is a part painted over (a press takes it off).
  bare?: 'hit' | 'lit' | 'cover';
};

// Where a pin that can be moved is taken from: its body, or a corner of a zone.
export type Grip = 'move' | 'nw' | 'ne' | 'sw' | 'se';

// Who may move and resize the pins (the person's marks on a picture they attach).
export type Handling = {
  onGrab: (id: number, grip: Grip, event: PointerEvent<HTMLButtonElement>) => void;
  onKey: (id: number, event: KeyboardEvent<HTMLButtonElement>) => void;
  // The id of the text that says which keys do what.
  keys: string;
};

const CORNERS = ['nw', 'ne', 'sw', 'se'] as const;

export function Pins({
  pins,
  draft,
  unit = 'px',
  onPin,
  handling,
}: {
  pins: readonly Pin[];
  draft?: Spot | null | undefined;
  unit?: 'px' | '%';
  onPin?: ((id: number) => void) | undefined;
  handling?: Handling | undefined;
}) {
  const at = (rect: Spot) => ({
    left: `${rect.x}${unit}`,
    top: `${rect.y}${unit}`,
    width: `${rect.w}${unit}`,
    height: `${rect.h}${unit}`,
  });
  return (
    <>
      {pins.map((pin) => (
        <button
          type="button"
          key={pin.id}
          className="vw-pin vw-ui"
          data-zone={pin.rect.w > 0 || pin.rect.h > 0 ? 'true' : undefined}
          data-on={pin.on ? 'true' : undefined}
          style={at(pin.rect)}
          // No number: a place cited from elsewhere, not one of the notes listed.
          aria-label={pin.label ? (pin.n ? `${pin.n}. ${pin.label}` : pin.label) : `${pin.n}`}
          aria-describedby={handling?.keys}
          data-pin={pin.id}
          data-hand={handling ? 'true' : undefined}
          data-bare={pin.bare}
          aria-hidden={pin.bare === 'lit' || undefined}
          tabIndex={pin.bare === 'lit' ? -1 : undefined}
          onClick={() => onPin?.(pin.id)}
          onPointerDown={
            handling
              ? (e) => {
                  const grip = (e.target as HTMLElement).dataset.grip as Grip | undefined;
                  handling.onGrab(pin.id, grip ?? 'move', e);
                }
              : undefined
          }
          onKeyDown={handling ? (e) => handling.onKey(pin.id, e) : undefined}
        >
          {pin.n ? <i>{pin.n}</i> : null}
          {handling && pin.on && pin.rect.w > 0
            ? CORNERS.map((corner) => (
                <span key={corner} className="vw-grip-c" data-grip={corner} aria-hidden="true" />
              ))
            : null}
        </button>
      ))}
      {draft ? <i className="vw-draft" style={at(draft)} /> : null}
    </>
  );
}
