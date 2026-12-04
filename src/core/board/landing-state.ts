// What an approved item that is not landed yet is told to be, in one order for every surface that
// says it (the item page's standfirst, Talk's chip, Your turn's row, the board's row, `otea pending`).
//
// The request changed after the approval comes first: it is a truth warning about what the person
// approved (their yes was of the earlier request, so the item must not land as approved), and the
// wait for another item or the merge of main it will make are about when it lands, which is moot
// until it is reviewed again. A surface that put the wait first hid that warning (review of the
// `unchecked` round, finding 4).
export type LandingState = 'changed' | 'waits' | 'merging' | 'landing';

export function landingStateOf(facts: {
  // Approved and on its land step.
  landing: boolean;
  // Its request changed after the approval.
  changed: boolean;
  // It waits for an overlapping item to land first.
  waits: boolean;
  // It came back to merge main after overlapping items landed ahead of it.
  merging: boolean;
}): LandingState | undefined {
  if (facts.landing && facts.changed) return 'changed';
  if (facts.landing && facts.waits) return 'waits';
  if (facts.merging) return 'merging';
  return facts.landing ? 'landing' : undefined;
}
