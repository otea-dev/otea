import {
  type CheckCause,
  type CheckEvidence,
  type MergeChecked,
  othersWords,
} from '../../src/core/board/merge-check.ts';
import { t } from './i18n/i18n.ts';

// What Otea checked itself of a merge of main into what you approved (src/core/board/merge-check.ts):
// the same fact on every screen, read from the item's own events by `mergeCheckIn` and served as
// `item.mergeCheck`. This draws it in the screen's language: a short phrase for a row, a chip or a
// card, and the whole sentence, with its evidence, for the item's page.

// The key of the short phrase for a cause.
export const checkSubKey = (cause: CheckCause) => `toca.sub.check.${cause}` as const;

const seconds = (ms: number | undefined): number => Math.max(1, Math.round((ms ?? 0) / 1000));

const filesOf = (evidence: CheckEvidence): string => {
  const files = evidence.files ?? [];
  return files.slice(0, 8).join(', ') + (files.length > 8 ? ', …' : '');
};

export type CheckLine = {
  carried: boolean;
  // Otea is checking the merge still: no verdict, nothing asked of the person.
  checking?: true;
  // Why it did not carry, when it did not (the strip offers a check command under `unconfigured`).
  cause?: CheckCause;
  text: string;
  // The end of the check command's output, when it ran and did not pass.
  output?: string;
};

// The whole line: what it checked and found, with the files, the commits main brought in and what
// landed first. Nothing is said of what Otea did not check.
export function checkLine(check: MergeChecked): CheckLine {
  const { evidence } = check;
  const command = evidence.command ?? '';
  if (check.checking) return { carried: false, checking: true, text: t('bi.check.checking') };
  if (check.carried) {
    return {
      carried: true,
      text: t('bi.check.carried', {
        command,
        seconds: evidence.ms === undefined ? '' : ` (${seconds(evidence.ms)} s)`,
      }),
    };
  }
  const others = othersWords(evidence.others);
  const extras = [
    others === '' ? '' : t('bi.check.brought', { others }),
    evidence.ahead?.length ? t('bi.check.first', { ahead: evidence.ahead.join(', ') }) : '',
  ].filter((part) => part !== '');
  const clash = evidence.files?.length ? ` (${filesOf(evidence)})` : '';
  const body = t(`bi.check.${check.cause ?? 'unchecked'}`, {
    files: filesOf(evidence),
    clash,
    command,
    exit: String(evidence.exit ?? '?'),
    limit: String(seconds(evidence.timeoutMs)),
  });
  return {
    carried: false,
    ...(check.cause ? { cause: check.cause } : {}),
    text: [t('bi.check.lead'), body, ...extras].join(' '),
    ...(evidence.tail ? { output: evidence.tail } : {}),
  };
}
