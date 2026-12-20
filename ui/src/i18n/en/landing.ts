import { REASONS, type ReasonKey } from '../../../../src/core/landing-reason.ts';

// The landing area of the English catalog: why Otea did not land what was approved, or not yet, one
// message for each reason (src/core/landing-reason.ts). The words are the core's own, so the CLI, an
// agent and the desk say a reason the same way in English; the Spanish ones are in es/landing.ts.
type Words = { [K in ReasonKey as `landing.reason.${K}`]: (typeof REASONS)[K] };

export const landing = Object.fromEntries(
  Object.entries(REASONS).map(([key, words]) => [`landing.reason.${key}`, words]),
) as Words;
