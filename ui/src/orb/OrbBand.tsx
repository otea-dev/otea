import { type HTMLAttributes, useCallback, useState } from 'react';
import { useOrbBand } from './orb-bands.ts';

// A band or dock at the foot of a pane: a div the assistant's floating button stands above while it
// lies at the window's foot. Whatever the band is for (its class), this is all it says about the button.
// `onBox` hears the same div, for a band that also measures itself (the decision bar's height).
export function OrbBand({
  onBox,
  ...props
}: HTMLAttributes<HTMLDivElement> & { onBox?: ((el: HTMLDivElement | null) => void) | undefined }) {
  const [el, setEl] = useState<HTMLDivElement | null>(null);
  useOrbBand(el);
  const ref = useCallback(
    (next: HTMLDivElement | null) => {
      setEl(next);
      onBox?.(next);
    },
    [onBox],
  );
  return <div {...props} ref={ref} />;
}
