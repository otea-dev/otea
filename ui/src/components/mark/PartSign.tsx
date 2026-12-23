import { t } from '../../i18n/i18n.ts';
import type { Part } from './part.ts';

// Over a thumbnail that shows a stretch of a longer picture: it says so, and marks the sides the
// picture goes on past.
export function PartSign({ part }: { part: Part }) {
  return (
    <span
      className="zm-part"
      aria-hidden="true"
      data-above={part.above ? '' : undefined}
      data-below={part.below ? '' : undefined}
    >
      <b>{t('markup.part')}</b>
    </span>
  );
}
