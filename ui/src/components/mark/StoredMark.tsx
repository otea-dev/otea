import { type SyntheticEvent, useSyncExternalStore } from 'react';
import { t } from '../../i18n/i18n.ts';
import { Icon } from '../../kit/Icon.tsx';
import type { Evidence } from '../../types.ts';
import {
  heldOf,
  isSaving,
  marksVersion,
  openSession,
  openStored,
  resend,
  showKept,
  unsavedOf,
  watchMarks,
} from './stored-marks.ts';

// The pencil on a picture the person attached to an item, the same as on a picture not yet sent:
// the same editor (StoredMarkHost), and «Done» keeps what is marked. The server says which pictures
// take it; one that no longer does keeps the pencil while marks of it were not saved. Those are said
// on the picture until they are, with a way to send them again.

// Presses on the pencil are not the host's: the item's page and the pictures around it act on their
// own.
const stop = (event: SyntheticEvent) => event.stopPropagation();

export function StoredMark({ evidence }: { evidence: Evidence }) {
  useSyncExternalStore(watchMarks, marksVersion, marksVersion);
  const left = evidence.actor.kind === 'human' ? unsavedOf(evidence) : undefined;
  if (!evidence.markable && !left) return null;
  const session = openSession();
  const unsaved =
    left !== undefined &&
    !isSaving(evidence.id) &&
    !(session?.state === 'editing' && session.id === evidence.id);
  const count = heldOf(evidence).marks?.marks.length ?? 0;
  const name = evidence.filename;
  const label = !evidence.markable
    ? t('markup.unsaved', { name })
    : count
      ? t('markup.openMarked', { name, count })
      : t('markup.open', { name });
  const open = () => {
    if (evidence.markable) void openStored(evidence);
    else if (left) showKept(evidence, left.marking);
  };
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: only keeps its presses to itself
    // biome-ignore lint/a11y/useKeyWithClickEvents: the button inside takes the keyboard
    <span className="zm-pen" data-unsaved={unsaved ? '' : undefined} onClick={stop}>
      {unsaved ? (
        <button
          type="button"
          className="zm-unsaved"
          aria-label={t('markup.resend', { name })}
          // One the item no longer takes shows what was written instead.
          onClick={() => (evidence.markable ? resend(evidence) : open())}
        >
          <span>
            <b>{t('markup.notSaved')}</b>
            <span className="zm-unsaved-do">
              {` · ${t(evidence.markable ? 'markup.retry' : 'markup.seeNotes')}`}
            </span>
          </span>
        </button>
      ) : null}
      <button
        type="button"
        className="zm-stored"
        aria-label={label}
        aria-haspopup="dialog"
        title={label}
        data-marked={count ? '' : undefined}
        onClick={open}
      >
        <span className="zm-badge" aria-hidden="true">
          {count || <Icon name="pen" />}
        </span>
      </button>
    </span>
  );
}
