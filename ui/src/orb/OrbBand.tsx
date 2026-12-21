import { type HTMLAttributes, useState } from 'react';
import { useOrbBand } from './orb-bands.ts';

// A band or dock at the foot of a pane: a div the assistant's floating button stands above while it
// lies at the window's foot. Whatever the band is for (its class), this is all it says about the button.
export function OrbBand(props: HTMLAttributes<HTMLDivElement>) {
  const [el, setEl] = useState<HTMLDivElement | null>(null);
  useOrbBand(el);
  return <div {...props} ref={setEl} />;
}
