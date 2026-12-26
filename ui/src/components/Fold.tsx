import { type ReactNode, useRef } from 'react';

// A block of the page that comes and goes by opening and closing its own room (update.css does the
// same for the rail's row), so nothing under it jumps. While it closes it keeps what it last said,
// out of reach of the pointer, the keys and a reader.
export function Fold({
  show,
  className,
  children,
}: {
  show: boolean;
  className: string;
  children: ReactNode;
}) {
  const last = useRef<ReactNode>(null);
  if (show) last.current = children;
  return (
    <div className={`fold ${className}`} data-show={show || undefined} inert={!show}>
      <div>{last.current}</div>
    </div>
  );
}
