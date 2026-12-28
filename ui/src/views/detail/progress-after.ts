import type { ProgressNote } from '../../../../src/core/progress.ts';
import { listOf, t } from '../../i18n/i18n.ts';

// Who held the item after its progress note, said beside it: what it says may be behind them.
export const progressAfter = ({ after = [] }: ProgressNote): string | undefined =>
  after.length === 0
    ? undefined
    : t(after.length === 1 ? 'sheet.progressAfter' : 'sheet.progressAfterMany', {
        agents: listOf(after),
      });
