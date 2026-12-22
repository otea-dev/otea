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
};

export function Pins({
  pins,
  draft,
  unit = 'px',
  onPin,
}: {
  pins: readonly Pin[];
  draft?: Spot | null | undefined;
  unit?: 'px' | '%';
  onPin?: ((id: number) => void) | undefined;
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
          onClick={() => onPin?.(pin.id)}
        >
          {pin.n ? <i>{pin.n}</i> : null}
        </button>
      ))}
      {draft ? <i className="vw-draft" style={at(draft)} /> : null}
    </>
  );
}
