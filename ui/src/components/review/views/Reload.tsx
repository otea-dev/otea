import { useState } from 'react';
import { holdsWords } from '../unsent.ts';
import { rv } from '../words.ts';

// Loading the page again, for a view the server has moved on from. Never over words typed that the
// device does not keep: those are said, and the page stays.
export function Reload({ className }: { className: string }) {
  const [held, setHeld] = useState(false);
  return (
    <>
      <button
        type="button"
        className={className}
        onClick={() => {
          if (holdsWords()) setHeld(true);
          else window.location.reload();
        }}
      >
        {rv('cant.reload')}
      </button>
      {held ? <p role="status">{rv('cant.reload.held')}</p> : null}
    </>
  );
}
