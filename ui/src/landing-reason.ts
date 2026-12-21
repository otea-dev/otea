import { type Fact, REASONS, type Reason, reasonText } from '../../src/core/landing-reason.ts';
import type { MessageKey } from './i18n/i18n.ts';
import { t } from './i18n/i18n.ts';

// A reason Otea stopped a landing for (src/core/landing-reason.ts), in the language on screen: the
// server sends the key and its facts, never a sentence, and each surface words it itself. A fact that
// is a reason too (the last wait before Otea gave up) is worded the same way.
const say = (fact: Fact): string | number => (typeof fact === 'object' ? reasonWords(fact) : fact);

export function reasonWords(of: Reason): string {
  const key = `landing.reason.${of.key}` as MessageKey;
  const facts = Object.fromEntries(Object.entries(of.facts ?? {}).map(([k, v]) => [k, say(v)]));
  const words = (t as (key: MessageKey, params: Record<string, string | number>) => string)(
    key,
    facts,
  );
  // Otea gave up on whatever it last waited for: that is said in its own words, so a remote that
  // answered «no» is never said not to have answered.
  const last = of.facts?.last;
  return of.key === 'remote_gave_up' && typeof last === 'object'
    ? `${words} ${reasonWords(last)}`
    : words;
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

// What an agent reads of the same reason, with every fact (git's own words, the commit, the seconds): the
// «Technical details» behind a fold, where the page says the reason in plain words. Nothing is lost, it
// only moves. An old record (`plain`) has no more than it says.
export function reasonDetails(of: Reason): string | undefined {
  return of.key === 'plain' ? undefined : reasonText(of);
}
