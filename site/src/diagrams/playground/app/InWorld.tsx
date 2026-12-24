// What is drawn over the diagram and pans and zooms with it (a route being walked). Otea's canvas has no
// slot for it, so it is put into the canvas's own world element.

import { type ReactNode, useLayoutEffect, useState } from 'react';
import { createPortal } from 'react-dom';

export function InWorld({ canvas, children }: { canvas: string; children: ReactNode }) {
  const [world, setWorld] = useState<Element | null>(null);
  // looked for after every render: the canvas may have been made anew
  useLayoutEffect(() => setWorld(document.querySelector(`${canvas} .dl-world`)));
  return world ? createPortal(children, world) : null;
}
