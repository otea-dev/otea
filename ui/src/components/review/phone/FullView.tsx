import { type ReactNode, useRef } from 'react';
import { Icon } from '../../../kit/Icon.tsx';
import type { ReviewItem } from '../model.ts';
import { rv } from '../words.ts';
import { useGivenFocus } from './given-focus.ts';

// One item over the whole screen: its content fitted to the width, and the view's one row of tools
// just above the thumb (the views draw it; a text view's bar is moved there by the styles). It is a
// card to the look that says what was seen.

export function FullView({
  item,
  meta,
  onClose,
  notes,
  children,
}: {
  item: ReviewItem;
  meta: ReactNode;
  onClose: () => void;
  // What the person marked on the file, under it.
  notes?: ReactNode;
  children: ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  useGivenFocus(box);
  return (
    <div
      ref={box}
      className="rvp-full"
      role="dialog"
      aria-modal="true"
      aria-label={item.title}
      data-card={item.key}
      data-kind={item.kind}
      tabIndex={-1}
    >
      <header>
        <button type="button" className="rvp-x" aria-label={rv('close')} onClick={onClose}>
          <Icon name="close" />
        </button>
        <div className="rvp-title">
          <h2>{item.title}</h2>
          <p>{meta}</p>
        </div>
      </header>
      <div className="rvp-full-body" data-body="">
        {children}
      </div>
      {notes}
    </div>
  );
}
