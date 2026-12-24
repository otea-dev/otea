import { useRef, useState } from 'react';
import { t } from '../i18n/i18n.ts';
import {
  type FileDraft,
  MAX_FILE_MB,
  MAX_FILES,
  shownFileName,
  sizeLabel,
  tooLarge,
} from '../intake-files.ts';
import { lostWords, type Unkept } from '../kept-files.ts';
import { Button, Icon } from '../kit/index.ts';
import type { EvidenceRole } from '../types.ts';
import { MarkThumb } from './mark/MarkThumb.tsx';
import { type Marking, marksOf } from './mark/marks.ts';

const ROLE_LABEL = {
  single: 'intake.roleSingle',
  before: 'evidence.before',
  after: 'evidence.after',
} as const;

type IntakeFilesProps = {
  drafts: readonly FileDraft[];
  // The roles the type offers a file, by its name; one role is no choice, so none is shown.
  roles: (name: string) => readonly EvidenceRole[];
  disabled: boolean;
  onAdd: (files: File[]) => void;
  onRole: (key: string, role: EvidenceRole) => void;
  onRemove: (key: string) => void;
  onMarks: (key: string, marking: Marking) => void;
  // Why a file would be lost with a reload, if it would.
  lost?: ((key: string) => Unkept | undefined) | undefined;
};

// The files the item is filed with: dropped, pasted (anywhere on the form) or picked. They are sent
// with the item and attached as its evidence in the same write.
export function IntakeFiles({
  drafts,
  roles,
  disabled,
  onAdd,
  onRole,
  onRemove,
  onMarks,
  lost,
}: IntakeFilesProps) {
  const picker = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const full = drafts.length >= MAX_FILES;
  const drop = over
    ? t('intake.dropOver')
    : drafts.length > 0
      ? t('intake.dropMore')
      : t('intake.drop');
  return (
    <div className="ffield intake-files">
      <span className="flab" id="intake-files-label">
        {t('intake.evidence')}
        <small>{t('intake.optional')}</small>
      </span>
      <div className="fctl">
        <button
          type="button"
          className="intake-drop"
          data-over={over || undefined}
          data-slim={drafts.length > 0 || undefined}
          aria-describedby="intake-files-limits"
          disabled={disabled || full}
          onClick={() => picker.current?.click()}
          onDragOver={(event) => {
            if (disabled || full) return;
            event.preventDefault();
            setOver(true);
          }}
          onDragLeave={() => setOver(false)}
          onDrop={(event) => {
            event.preventDefault();
            setOver(false);
            if (!disabled) onAdd([...event.dataTransfer.files]);
          }}
        >
          <Icon name="attach" />
          <span>{drop}</span>
          <span className="intake-limits" id="intake-files-limits">
            {t('intake.limits', { count: MAX_FILES, mb: MAX_FILE_MB })}
          </span>
        </button>
        <input
          ref={picker}
          type="file"
          multiple
          hidden
          aria-labelledby="intake-files-label"
          onChange={(event) => {
            onAdd([...(event.target.files ?? [])]);
            event.target.value = '';
          }}
        />
        {drafts.length > 0 ? (
          <ul className="intake-file-list">
            {drafts.map((draft) => {
              const { key, file, role } = draft;
              const large = tooLarge(file);
              const offered = roles(file.name);
              const count = marksOf(draft).length;
              const why = lost?.(key);
              return (
                <li key={key} className="intake-file" data-error={large || undefined}>
                  <MarkThumb draft={draft} drafts={drafts} disabled={disabled} onMarks={onMarks} />
                  <span className="intake-file-name">
                    <span className="mono">{shownFileName(file.name, file.lastModified)}</span>
                    <span className="t-cap">
                      {large ? t('intake.tooLarge', { mb: MAX_FILE_MB }) : sizeLabel(file.size)}
                      {count ? ` · ${t('markup.count', { count })}` : null}
                      {why ? ` · ${lostWords(why)}` : null}
                    </span>
                  </span>
                  {offered.length > 1 ? (
                    <fieldset className="intake-roles" disabled={disabled}>
                      <legend className="visually-hidden">
                        {t('intake.roleOf', { name: file.name })}
                      </legend>
                      {offered.map((each) => (
                        <button
                          key={each}
                          type="button"
                          className="intake-role"
                          aria-pressed={each === role}
                          onClick={() => onRole(key, each)}
                        >
                          {t(ROLE_LABEL[each])}
                        </button>
                      ))}
                    </fieldset>
                  ) : (
                    <span />
                  )}
                  <Button
                    variant="quiet"
                    size="sm"
                    icon
                    aria-label={t('intake.removeFile', { name: file.name })}
                    disabled={disabled}
                    onClick={() => onRemove(key)}
                  >
                    <Icon name="close" />
                  </Button>
                </li>
              );
            })}
          </ul>
        ) : null}
      </div>
    </div>
  );
}
