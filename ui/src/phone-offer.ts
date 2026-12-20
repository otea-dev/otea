import { useSyncExternalStore } from 'react';
import type { PhoneOffer } from '../../src/app/phone-offer.ts';

// When the desk tells the person there is a phone. Two kinds of fact meet here and never mix: what
// the server knows (paired, an agent took a task, whether notices can reach a phone: `PhoneOffer`,
// the one reading in src/app/phone-offer.ts) and what this device remembers (what the person put
// away).
//
// The line shows the first time an agent has taken a task of the person's, one is connected and no
// phone is paired. Put away (with «Ahora no» or with the pairing it offers), it comes back once more
// when the first review waits for them, and never after that. It goes by itself when a phone is
// paired (the server says so), and it is never shown on the phone itself nor to a browser that
// cannot pair one. The fixed way in (the rail's phone button) follows the same facts: there while
// no phone is paired, gone once one is, whatever was put away.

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
      return { first: first === true || review === true, review: review === true };
    }
  } catch {
    // Nothing kept: nothing put away.
  }
  return none;
}

// What was put away only grows: another tab's copy, or a stale one of this page, never takes a
// stage back.
const joined = (a: Put, b: Put): Put => ({
  first: a.first || b.first,
  review: a.review || b.review,
});

let held: Put | undefined;
const listeners = new Set<() => void>();

const snapshot = (): Put => {
  held ??= readPut();
  return held;
};

const tell = () => {
  for (const listener of listeners) listener();
};

// Another tab put the note away: this page learns it without a reload.
const onStorage = (event: StorageEvent) => {
  if (event.key !== null && event.key !== KEY) return;
  const next = joined(snapshot(), readPut());
  if (next.first === snapshot().first && next.review === snapshot().review) return;
  held = next;
  tell();
};

// A press of «Ahora no» or of the pairing: the stage it was put away at. Away at the first moment,
// it is away from that one only; put away at the review, it is away for good. What the browser keeps
// is read again before it is written, so a page that was open a long time never writes over another's.
export function putPhoneNoteAway(stage: PhoneStage): void {
  held = joined(
    joined(snapshot(), readPut()),
    stage === 'first' ? { first: true, review: false } : { first: true, review: true },
  );
  try {
    store()?.setItem(KEY, JSON.stringify(held));
  } catch {
    // Put away for this page only.
  }
  tell();
}

// Only for tests: what the page remembers is read again from the browser's own store.
export function forgetPhoneNote(): void {
  held = undefined;
  tell();
}

export function usePhoneNoteAway(): Put {
  return useSyncExternalStore(
    (listener) => {
      if (listeners.size === 0) window.addEventListener('storage', onStorage);
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0) window.removeEventListener('storage', onStorage);
      };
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
  // An agent is connected (the desk says «No agent connected» otherwise, and never offers a phone
  // beside it). The review needs none: the review is already there.
  agentHere: boolean;
};

// The one judgement: which moment, if any, the person is told at.
export function phoneStage(facts: PhoneFacts, put: Put): PhoneStage | null {
  const { offer } = facts;
  if (offer === undefined || !facts.canPair || facts.onPhone) return null;
  if (offer.paired || !offer.taken) return null;
  if (facts.reviewWaits) return put.review ? null : 'review';
  return put.first || !facts.agentHere ? null : 'first';
}

// The fixed way in: there while no phone is paired and this desk can pair one, gone once one is.
export function phoneDoor(facts: Pick<PhoneFacts, 'offer' | 'canPair' | 'onPhone'>): boolean {
  const { offer } = facts;
  return offer !== undefined && !offer.paired && facts.canPair && !facts.onPhone;
}
