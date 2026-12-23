import { useRef } from 'react';
import { MarkThumb } from '../../components/mark/MarkThumb.tsx';
import { type Marking, marksOf } from '../../components/mark/marks.ts';
import { t } from '../../i18n/i18n.ts';
import {
  type FileDraft,
  MAX_FILE_MB,
  shownFileName,
  sizeLabel,
  tooLarge,
} from '../../intake-files.ts';
import { Button, Icon } from '../../kit/index.ts';
import { Dialog } from '../../kit/pop/Dialog.tsx';

// What was picked with an item's «Attach», before it goes: each picture opens the same marking
// editor as in the message box and the new item form. Open while there is something to send.
export function AttachStage({
  id,
  drafts,
  sending,
  onDrafts,
  onSend,
}: {
  id: string;
  drafts: readonly FileDraft[];
  sending: boolean;
  onDrafts: (change: (was: readonly FileDraft[]) => readonly FileDraft[]) => void;
  onSend: () => void;
}) {
  // The last ones stay drawn while the dialog leaves.
  const last = useRef(drafts);
  if (drafts.length > 0) last.current = drafts;
  const shown = last.current;
  const title = t('sheet.attachTitle', { id });
  const discard = () => onDrafts(() => []);
  const mark = (key: string, marking: Marking) =>
    onDrafts((was) => was.map((draft) => (draft.key === key ? { ...draft, marking } : draft)));
  return (
    <Dialog
      open={drafts.length > 0}
      label={title}
      // A press outside or Escape never throws marked work away: «Cancel» does.
      onClose={() => {
        if (!sending && drafts.every((draft) => marksOf(draft).length === 0)) discard();
      }}
    >
      <h4>{title}</h4>
      <p data-i="">{t('sheet.attachHint')}</p>
      <ul className="intake-file-list" data-i="">
        {shown.map((draft) => {
          const { key, file } = draft;
          const large = tooLarge(file);
          const count = marksOf(draft).length;
          return (
            <li key={key} className="intake-file" data-error={large || undefined}>
              <MarkThumb draft={draft} drafts={shown} disabled={sending} onMarks={mark} />
              <span className="intake-file-name">
                <span className="mono">{shownFileName(file.name, file.lastModified)}</span>
                <span className="t-cap">
                  {large ? t('intake.tooLarge', { mb: MAX_FILE_MB }) : sizeLabel(file.size)}
                  {count ? ` · ${t('markup.count', { count })}` : null}
                </span>
              </span>
              <span />
              <Button
                variant="quiet"
                size="sm"
                icon
                aria-label={t('intake.removeFile', { name: file.name })}
                disabled={sending}
                onClick={() => onDrafts((was) => was.filter((other) => other.key !== key))}
              >
                <Icon name="close" />
              </Button>
            </li>
          );
        })}
      </ul>
      <div className="dbtns" data-i="">
        <Button variant="quiet" disabled={sending} onClick={discard}>
          {t('common.cancel')}
        </Button>
        <Button
          variant="primary"
          className="ev-stage-send"
          disabled={sending || drafts.some((draft) => tooLarge(draft.file))}
          onClick={onSend}
        >
          {t('sheet.attach')}
        </Button>
      </div>
    </Dialog>
  );
}
