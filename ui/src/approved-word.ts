import { landingStateOf } from '../../src/core/board/landing-state.ts';
import { t } from './i18n/i18n.ts';
import type { Item } from './types.ts';

// What an approved item that is not landed yet says of itself on a row, in the one order every
// surface keeps (core/board/landing-state.ts): the request changed after the approval first, then
// the wait for the item ahead, then the merge of main. Undefined when it is none of these.
export function approvedWord(item: Item): string | undefined {
  const state = landingStateOf({
    landing: item.landing === true,
    changed: item.changedAfterApproval !== undefined,
    waits: item.landsAfter?.overlap === true,
    merging: item.merging !== undefined,
  });
  switch (state) {
    case 'changed':
      return t('boardView.approvedChanged');
    case 'waits':
      return item.landsAfter ? t('boardView.approvedWaits', { first: item.landsAfter.first }) : '';
    case 'merging':
      return t('boardView.approvedMerging');
    case 'landing':
      return t('boardView.approvedLanding');
    default:
      return undefined;
  }
}
