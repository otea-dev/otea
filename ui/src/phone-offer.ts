import { useSyncExternalStore } from 'react';
import type { PhoneOffer } from '../../src/app/phone-offer.ts';

// When the desk tells the person there is a phone. Two kinds of fact meet here and never mix: what
// the server knows (paired, an agent took a task, whether notices reach a phone: `PhoneOffer`, the
// one reading in src/app/phone-offer.ts) and what this device remembers (what the person put away).
//
// The line shows the first time an agent has taken a task of the person's and no phone is paired.
// Put away once, it comes back once more when the first review waits for them, and never after
// that. It goes by itself when a phone is paired (the server says so), and it is never shown on the
// phone itself nor to a browser that cannot pair one. The fixed way in (the rail's phone button)
// follows the same facts: there while no phone is paired, gone once one is.

export type PhoneStage = 'first' | 'review';

type Put = { first: boolean; review: boolean };

const KEY = 'otea.phoneNote';
const none: Put = { first: false, review: false };

function store(): Storage | undefined {
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
}

export function readPut(): Put {
  try {
    const value: unknown = JSON.parse(store()?.getItem(KEY) ?? 'null');
    if (value !== null && typeof value === 'object') {
      const { first, review } = value as Partial<Put>;
      return { first: first === true, review: review === true };
    }
  } catch {
    // Nothing kept: nothing put away.
  }
  return none;
}

let held: Put | undefined;
const listeners = new Set<() => void>();

const snapshot = (): Put => {
  held ??= readPut();
  return held;
};

// A press of «Ahora no»: the stage it was put away at. Away from the first moment, it is away from
// that one only; put away at the review, it is away for good.
export function putPhoneNoteAway(stage: PhoneStage): void {
  const now = snapshot();
  held = stage === 'first' ? { ...now, first: true } : { first: true, review: true };
  try {
    store()?.setItem(KEY, JSON.stringify(held));
  } catch {
    // Put away for this page only.
  }
  for (const listener of listeners) listener();
}

// Only for tests: what the page remembers is read again from the browser's own store.
export function forgetPhoneNote(): void {
  held = undefined;
  for (const listener of listeners) listener();
}

export function usePhoneNoteAway(): Put {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    snapshot,
    () => none,
  );
}

export type PhoneFacts = {
  offer: PhoneOffer | undefined;
  // This browser is the signed-in desk of the computer: the only place a phone is paired from.
  canPair: boolean;
  // This screen is the phone itself.
  onPhone: boolean;
  // A review waits for the person (Your turn's own count: `pending`).
  reviewWaits: boolean;
};

// The one judgement: which moment, if any, the person is told at.
export function phoneStage(facts: PhoneFacts, put: Put): PhoneStage | null {
  const { offer } = facts;
  if (offer === undefined || !facts.canPair || facts.onPhone) return null;
  if (offer.paired || !offer.taken) return null;
  if (facts.reviewWaits) return put.review ? null : 'review';
  return put.first ? null : 'first';
}

// The fixed way in: there while no phone is paired and this desk can pair one, gone once one is.
export function phoneDoor(facts: Pick<PhoneFacts, 'offer' | 'canPair' | 'onPhone'>): boolean {
  const { offer } = facts;
  return offer !== undefined && !offer.paired && facts.canPair && !facts.onPhone;
}
