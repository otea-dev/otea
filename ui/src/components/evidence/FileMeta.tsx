import { useFileUrl } from '../../evidence-files.ts';
import { t } from '../../i18n/i18n.ts';
import type { Evidence } from '../../types.ts';
import { MarkNotes } from '../mark/MarkNotes.tsx';
import { MarksSeen } from '../mark/MarksSeen.tsx';
import { useMarkWord } from './item-evidence.ts';

// Otea's own diff of a branch keeps its caption in English (src/app/evidence.ts); the page says it
// in its own language (D-1076af: «as Otea computed it» under a diff in Spanish).
const BRANCH_CAPTION = /^git diff (\S+) of (.+), as Otea computed it$/;

export function captionOf(caption: string): string {
  const found = BRANCH_CAPTION.exec(caption);
  return found
    ? t('evidence.branchCaption', { range: found[1] ?? '', branch: found[2] ?? '' })
    : caption;
}

// The caption under a file, its name and a link to open it on its own.
export function FileMeta({ evidence }: { evidence: Evidence }) {
  const fileUrl = useFileUrl();
  const marked = useMarkWord()(evidence);
  const { computed } = evidence;
  // The caption `handoff --commit` writes says what the line under it says: once is enough. Only that
  // one, word for word: any other words are whoever wrote them, and stay.
  const written = computed
    ? `git diff ${computed.range.split('...')[0]}...${computed.branch}, as Otea computed it`
    : undefined;
  const caption = evidence.caption === written ? null : evidence.caption;
  return (
    <>
      <p className="ev-meta">
        <a className="ev-file" href={fileUrl(evidence)} target="_blank" rel="noreferrer">
          {evidence.filename}
        </a>
        {marked ? <span className={`ev-mk ${marked.mark}`}>{marked.word}</span> : null}
        {caption ? <span className="t-small">{captionOf(caption)}</span> : null}
        {computed ? <span className="t-small">{t('evidence.branchCaption', computed)}</span> : null}
      </p>
      {evidence.marks ? <MarkNotes marks={evidence.marks} name={evidence.filename} /> : null}
      <MarksSeen evidence={evidence} />
    </>
  );
}
