import type { ContractStep, HarnessId } from '../core/assistant-link.ts';
import known from './known.json' with { type: 'json' };

// The version of each program the whole contract was last checked with, written by
// `npm run check:harness -- --note`: what the product says as «checked with 2.1.356».

export type Checked = {
  version: string;
  // Every step it has had: one of them that stops working is broken, never just missing.
  steps?: ContractStep[];
  at: string;
  // Answered by the false model (the program is checked, its service is not) or by the service.
  by: 'false-model' | 'account';
  system: string;
};

export const checkedWith = (id: HarnessId): Checked | undefined =>
  (known as Partial<Record<HarnessId, Checked>>)[id];
