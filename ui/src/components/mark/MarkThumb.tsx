import { useState } from 'react';
import { t } from '../../i18n/i18n.ts';
import { type FileDraft, shownFileName, tooLarge } from '../../intake-files.ts';
import { Icon } from '../../kit/Icon.tsx';
import { Thumb } from '../FileThumb.tsx';
import { MarkEditor } from './MarkEditor.tsx';
import { canMark, type Marking, marksOf } from './marks.ts';

// The thumbnail of an attached file. A picture's is also the way to mark it: attaching is as it was,
// marking is there for whoever taps.
export function MarkThumb({
  draft,
  drafts,
  disabled = false,
  onMarks,
}: {
  draft: FileDraft;
  drafts: readonly FileDraft[];
  disabled?: boolean;
  onMarks: (key: string, marking: Marking) => void;
}) {
  const [at, setAt] = useState<string | null>(null);
  if (!canMark(draft.file.name) || tooLarge(draft.file)) return <Thumb file={draft.file} />;
  const name = shownFileName(draft.file.name, draft.file.lastModified);
  const count = marksOf(draft).length;
  const label = count ? t('markup.openMarked', { name, count }) : t('markup.open', { name });
  return (
    <>
      <button
        type="button"
        className="zm-thumb"
        aria-label={label}
        aria-haspopup="dialog"
        title={label}
        disabled={disabled}
        data-marked={count ? '' : undefined}
        onClick={() => setAt(draft.key)}
      >
        <Thumb file={draft.file} />
        <span className="zm-badge" aria-hidden="true">
          {count || <Icon name="pen" />}
        </span>
      </button>
      <MarkEditor
        drafts={drafts}
        at={at}
        onAt={setAt}
        onMarks={onMarks}
        onClose={() => setAt(null)}
      />
    </>
  );
}
