import { t } from '../../i18n/i18n.ts';
import { useSideWord } from '../../preset-words.ts';
import type { Evidence } from '../../types.ts';
import { Review } from '../review/Review.tsx';
import {
  EvidenceReader,
  EvidenceViewer,
  type ReaderDecide,
  type ReaderNote,
  stepByKey,
} from './EvidenceViewer.tsx';
import { useRoundWords } from './item-evidence.ts';
import type { ReaderPick } from './reader-pick.ts';

// A file of the round against the round before it.
export type FileMark = 'new' | 'changed' | 'same';

const MARK_KEY = {
  new: 'phone.r.new',
  changed: 'phone.r.changedFile',
  same: 'phone.r.same',
} as const;

type PaneProps = {
  evidence: readonly Evidence[];
  at: number;
  onAt: (at: number) => void;
  // The board part each file went to, by module id; a file without one reads by its kind.
  parts?: ReadonlyMap<string, string> | undefined;
  marks?: ReadonlyMap<number, FileMark> | undefined;
  // How many of the person's notes each file holds, by evidence id (DR3-14).
  noted?: ReadonlyMap<number, number> | undefined;
  // The files opened in the reader, by evidence id.
  seen: ReadonlySet<number>;
  decide?: ReaderDecide | undefined;
  note?: ReaderNote | undefined;
  start?: ReaderPick | undefined;
  // Opened to write a note on `start` (a line of the item page's inline diff): the focus starts
  // in the note's box, not on the file list.
  write?: boolean;
};

// The desk reader's page (the review mock, desk): the round's files listed on the left, each with
// its part, how it compares with the round before and whether you opened it; the one picked read on
// the right in the viewer for its kind, the others a step away ("3 of 7").
export function ReaderPane({
  evidence,
  at,
  onAt,
  parts,
  marks,
  noted,
  seen,
  decide,
  note,
  start,
  write = false,
}: PaneProps) {
  const writing = write && note !== undefined;
  const roleWord = useSideWord();
  const roundWord = useRoundWords(evidence);
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: ← and → step files from the list too (P5-9)
    <div className="rd-pane" onKeyDown={(e) => stepByKey(e, at, evidence.length, onAt)}>
      <nav className="rd-list" aria-label={t('evidence.reader.files')}>
        {evidence.map((e, i) => {
          const mark = marks?.get(e.id);
          const part = e.module === null ? undefined : parts?.get(e.module);
          const side = roleWord(e);
          const round = roundWord(e);
          const notes = noted?.get(e.id) ?? 0;
          return (
            <button
              key={e.id}
              type="button"
              className="rd-file"
              aria-current={i === at ? 'true' : undefined}
              // The reader opens with the focus on the file shown, never on Cerrar (P5-9).
              data-autofocus={i === at && !writing ? '' : undefined}
              data-seen={seen.has(e.id) ? 'true' : undefined}
              onClick={() => onAt(i)}
            >
              <span className="rd-fn">{e.filename}</span>
              <span className="rd-kd">
                {round ? `${round} · ` : ''}
                {part ?? t(`evidence.kind.${e.kind}`)}
                {side ? ` · ${side}` : ''}
                {notes ? (
                  <span className="rd-notes">{t('notes.count', { count: notes })}</span>
                ) : null}
              </span>
              {mark ? <span className={`mk ${mark}`}>{t(MARK_KEY[mark])}</span> : null}
              {seen.has(e.id) ? (
                <span className="rd-seen" role="img" aria-label={t('evidence.reader.opened')} />
              ) : null}
            </button>
          );
        })}
      </nav>
      <div className="rd-main">
        <EvidenceReader
          evidence={evidence}
          at={at}
          onAt={onAt}
          decide={decide}
          note={note}
          start={start}
          write={writing}
        />
      </div>
    </div>
  );
}

// The review of the whole hand-in on the desk, opened from the evidence (components/review): it
// leaves the way it came. What the reader took of the page it still takes: the files, the one to
// start on, the decision and the note.
export function DeskReader({
  open,
  onClose,
  evidence,
  at,
  onAt,
  decide,
  note,
  start,
  write,
  onSeen,
}: PaneProps & {
  open: boolean;
  onClose: () => void;
  // A file was drawn and stood on the screen: it counts as opened from here, not from being asked.
  onSeen?: ((evidence: number) => void) | undefined;
}) {
  return (
    <Review
      open={open}
      onClose={onClose}
      evidence={evidence}
      at={at}
      onAt={onAt}
      decide={decide}
      note={note}
      start={start}
      write={write}
      onSeen={onSeen}
      renderFile={renderFile}
    />
  );
}

const renderFile = (file: Evidence) => <EvidenceViewer evidence={file} />;
