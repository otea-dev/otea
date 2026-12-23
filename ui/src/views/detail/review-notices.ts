import type { Carried } from '../../../../src/app/carried.ts';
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
  key:
    | 'altered'
    | 'diff'
    | 'advice'
    | 'carried'
    | 'nochange'
    | 'nochecks'
    | 'flaky'
    | 'edits'
    | 'deps';
  // The files a page that draws this notice has told the person about (ReviewNotices).
  shows?: { item: string; files: readonly number[] };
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

// Commits of other branches the delivery carries into main, said by their branch, their authors
// and the item that owns the branch. What Otea can tell is the branches it sees: it says so.
function carriedText(entry: Carried): string {
  const names = entry.authors.slice(0, 3).join(', ');
  const more = entry.authors.length - 3;
  const who = names === '' ? '' : more > 0 ? t('rvn.carried.andMore', { names, more }) : names;
  const owner = entry.item ? `${entry.item.id} ${entry.item.title}` : '';
  return t(
    entry.count === 1
      ? owner
        ? 'rvn.carried.oneOwned'
        : 'rvn.carried.one'
      : owner
        ? 'rvn.carried.manyOwned'
        : 'rvn.carried.many',
    { count: entry.count, branch: entry.branch, who, owner },
  );
}

// What the server says of Otea's checks beside a delivery (src/app/checks-notes.ts).
type ChecksNotice = {
  flaky: readonly string[];
  edits: readonly string[];
  deps?: readonly string[] | undefined;
};
type NoChecksNotice = {
  why: 'none' | 'manual' | 'unchecked' | 'unmatched';
  manual?: readonly string[];
};

// The files of the round under review that are no longer the ones handed in (the server's reading).
type Altered = readonly { id: number; filename: string }[];

export function reviewNotices(o: {
  item?: string | undefined;
  altered?: Altered | undefined;
  advice?: readonly Advice[] | undefined;
  carried?: readonly Carried[] | undefined;
  // Why the delivery changes no code, as its handoff said.
  noChange?: { why: string; by: string } | undefined;
  // What Otea's own run of the project's checks found worth saying (src/app/checks-run.ts).
  checks?: ChecksNotice | undefined;
  // That it ran none on this commit, and why (src/app/checks-notes.ts).
  noChecks?: NoChecksNotice | undefined;
  off: DiffOffTip | null;
  files: DiffFilesOff | null;
  now: number;
}): ReviewNotice[] {
  const notices: ReviewNotice[] = [];
  // First, what the person would approve without having seen.
  if (o.item !== undefined && o.altered && o.altered.length > 0)
    notices.push({
      key: 'altered',
      id: 'altered',
      text: t('rvn.altered', { files: o.altered.map(({ filename }) => filename).join(', ') }),
      detail: [],
      shows: { item: o.item, files: o.altered.map(({ id }) => id) },
    });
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
  // Whose commits the approval also puts in main, one line for each branch carried.
  for (const [at, entry] of (o.carried ?? []).entries()) {
    notices.push({
      key: 'carried',
      id: at === 0 ? 'carried' : `carried-${at + 1}`,
      text: carriedText(entry),
      detail: [t('rvn.carried.detail')],
    });
  }
  // A delivery with no code: what the agent said of why, so nobody looks for a diff that is not there.
  if (o.noChange !== undefined)
    notices.push({
      key: 'nochange',
      id: 'nochange',
      text: t('rvn.noChange', { agent: o.noChange.by, why: o.noChange.why }),
      detail: [],
    });
  // Otea ran no check on the commit under review: said, and why, never left as silence that reads as
  // «nothing to say».
  if (o.noChecks)
    notices.push({
      key: 'nochecks',
      id: 'nochecks',
      text: t(`rvn.noChecks.${o.noChecks.why}`, { checks: (o.noChecks.manual ?? []).join(', ') }),
      detail: [],
    });
  // A check that failed on this very commit and passed when it was run again: said from Otea's records,
  // never from the agent's word.
  if (o.checks && o.checks.flaky.length > 0)
    notices.push({
      key: 'flaky',
      id: 'flaky',
      text: t('rvn.flaky', { checks: o.checks.flaky.join(', ') }),
      detail: [],
    });
  // The one thing Otea cannot prevent: the change edits what the accepted checks run. A notice, never
  // a block and never a claim about why.
  if (o.checks && o.checks.edits.length > 0)
    notices.push({
      key: 'edits',
      id: 'edits',
      text: t('rvn.edits', { files: o.checks.edits.join(', ') }),
      detail: [t('rvn.edits.detail')],
    });
  // What an install brings, changed: its packages run their own scripts, which Otea does not see.
  if (o.checks && (o.checks.deps?.length ?? 0) > 0)
    notices.push({
      key: 'deps',
      id: 'deps',
      text: t('rvn.deps', { files: (o.checks.deps ?? []).join(', ') }),
      detail: [t('rvn.deps.detail')],
    });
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
  item: {
    id: string;
    updatedAt: string;
    altered?: Altered | undefined;
    advice?: readonly Advice[] | undefined;
    carried?: readonly Carried[] | undefined;
    noChange?: { why: string; by: string } | undefined;
    checks?: ChecksNotice | undefined;
    noChecks?: NoChecksNotice | undefined;
  },
  branch: boolean,
  now: number,
): ReviewNotice[] {
  const off = useDiffOffTip(item.id, branch, item.updatedAt);
  const files = useDiffFiles(item.id, branch, item.updatedAt);
  return reviewNotices({
    now,
    item: item.id,
    altered: item.altered,
    advice: item.advice,
    carried: item.carried,
    noChange: item.noChange,
    checks: item.checks,
    noChecks: item.noChecks,
    off: branch ? off : null,
    files: branch ? files : null,
  });
}
