import { type Fact, REASONS, type Reason } from '../../src/core/landing-reason.ts';
import type { MessageKey } from './i18n/i18n.ts';
import { t } from './i18n/i18n.ts';

// A reason Otea stopped a landing for (src/core/landing-reason.ts), in the language on screen: the
// server sends the key and its facts, never a sentence, and each surface words it itself. A fact that
// is a reason too (the last wait before Otea gave up) is worded the same way.
const say = (fact: Fact): string | number => (typeof fact === 'object' ? reasonWords(fact) : fact);

export function reasonWords(of: Reason): string {
  const key = `landing.reason.${of.key}` as MessageKey;
  const facts = Object.fromEntries(Object.entries(of.facts ?? {}).map(([k, v]) => [k, say(v)]));
  return (t as (key: MessageKey, params: Record<string, string | number>) => string)(key, facts);
}

// Whether `value` is a reason the server sent: a key this build knows, with facts.
export function isReason(value: unknown): value is Reason {
  return (
    typeof value === 'object' &&
    value !== null &&
    'key' in value &&
    typeof value.key === 'string' &&
    value.key in REASONS
  );
}
