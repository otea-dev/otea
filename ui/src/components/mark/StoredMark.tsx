import { type SyntheticEvent, useSyncExternalStore } from 'react';
import { t } from '../../i18n/i18n.ts';
import { Icon } from '../../kit/Icon.tsx';
import type { Evidence } from '../../types.ts';
import { heldOf, keptOf, marksVersion, openStored, showKept, watchMarks } from './stored-marks.ts';

// The pencil on a picture the person attached to an item, the same as on a picture not yet sent:
// the same editor (StoredMarkHost), and «Done» keeps what is marked. The server says which pictures
// take it; one that no longer does keeps the pencil while marks of it were not saved.

// Presses on the pencil are not the host's: the item's page and the pictures around it act on their
// own.
const stop = (event: SyntheticEvent) => event.stopPropagation();

export function StoredMark({ evidence }: { evidence: Evidence }) {
  useSyncExternalStore(watchMarks, marksVersion, marksVersion);
  const left =
    !evidence.markable && evidence.actor.kind === 'human' ? keptOf(evidence.id) : undefined;
  if (!evidence.markable && !left) return null;
  const count = heldOf(evidence).marks?.marks.length ?? 0;
  const name = evidence.filename;
  const label = left
    ? t('markup.unsaved', { name })
    : count
      ? t('markup.openMarked', { name, count })
      : t('markup.open', { name });
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: only keeps its presses to itself
    // biome-ignore lint/a11y/useKeyWithClickEvents: the button inside takes the keyboard
    <span className="zm-pen" onClick={stop}>
      <button
        type="button"
        className="zm-stored"
        aria-label={label}
        aria-haspopup="dialog"
        title={label}
        data-marked={count ? '' : undefined}
        onClick={() => {
          if (left) showKept(evidence, left.marking);
          else void openStored(evidence);
        }}
      >
        <span className="zm-badge" aria-hidden="true">
          {count || <Icon name="pen" />}
        </span>
      </button>
    </span>
  );
}
