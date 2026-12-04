import type { Advice, AdviceKind } from '../../../../src/core/board/advice.ts';
import { agoLabel } from '../../format.ts';
import { t } from '../../i18n/i18n.ts';
import {
  type DiffFilesOff,
  type DiffOffTip,
  diffFilesText,
  diffOffTipText,
  useDiffFiles,
  useDiffOffTip,
} from './diff-tip.ts';

// What every page that offers Aprobar on an item in review says beside it, from this one source (s-real2
// D-13751d, D-00b356): that the attached diff is not what lands, and what the assistant or the
// delivering agent advised. Said in the words of someone who does not read code; the technical
// sentences ride along as `detail`, one tap away. Advice and warnings never block the move: the
// person's act stays theirs.

export type ReviewNotice = {
  key: 'diff' | 'advice';
  // The notice's own address on the page (every advice is one, the button is described by all).
  id: string;
  // Advice: whether it recommends sending the item back or only doubts it.
  kind?: AdviceKind;
  text: string;
  detail: readonly string[];
};

// Who says it, as the person reads it: their assistant, the agent that delivered this, or an agent
// Otea cannot vouch for, named as such so its «approve it» is never taken for an answer of theirs.
function adviceText(advice: Advice, now: number): string {
  // The assistant's own advice says «your assistant»; one that carries its name but that Otea could
  // not tie to its session says so, and is never taken for its own (D-40865b).
  const who = advice.assistant
    ? advice.verified
      ? 'assistant'
      : advice.unchecked
        ? 'assistantUnchecked'
        : 'assistantUnverified'
    : advice.verified
      ? 'agent'
      : 'unverified';
  const kind = advice.kind === 'send_back' ? 'sendBack' : 'doubt';
  const text = t(`rvn.advice.${kind}.${who}`, { agent: advice.by, note: advice.note });
  // Said with when it was written: advice that names another change (a doubt «if CHA-9 lands…»)
  // reads stale once that change has landed, and the person sees it is older than that (D-1eefc0).
  const ago = agoLabel(advice.at, now);
  return ago ? t('rvn.advice.dated', { text, ago }) : text;
}

export function reviewNotices(o: {
  advice?: readonly Advice[] | undefined;
  off: DiffOffTip | null;
  files: DiffFilesOff | null;
  now: number;
}): ReviewNotice[] {
  const notices: ReviewNotice[] = [];
  // Every agent's advice, in the order the server gives (the assistant's first): none stands for
  // another.
  for (const [at, advice] of (o.advice ?? []).entries()) {
    notices.push({
      key: 'advice',
      id: at === 0 ? 'advice' : `advice-${at + 1}`,
      kind: advice.kind,
      text: adviceText(advice, o.now),
      detail: [],
    });
  }
  const detail = [o.off ? diffOffTipText(o.off) : '', o.files ? diffFilesText(o.files) : ''].filter(
    Boolean,
  );
  if (detail.length > 0) notices.push({ key: 'diff', id: 'diff', text: t('rvn.diff'), detail });
  return notices;
}

// The id a notice carries, for the button that offers Aprobar to be described by it.
export const noticeIdOf = (item: string, notice: Pick<ReviewNotice, 'id'>): string =>
  `rvn-${item}-${notice.id}`;

// The notices of an item a page offers to approve: the advice it carries (the server sends it only
// while the item waits for the person), and, while `branch` (its delivery is a branch the person
// reviews), what the PC says of its attached diff. Asked again whenever the item changes.
export function useReviewNotices(
  item: { id: string; updatedAt: string; advice?: readonly Advice[] | undefined },
  branch: boolean,
  now: number,
): ReviewNotice[] {
  const off = useDiffOffTip(item.id, branch, item.updatedAt);
  const files = useDiffFiles(item.id, branch, item.updatedAt);
  return reviewNotices({
    now,
    advice: item.advice,
    off: branch ? off : null,
    files: branch ? files : null,
  });
}
