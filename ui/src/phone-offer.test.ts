// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest';
import {
  forgetPhoneNote,
  type PhoneFacts,
  phoneDoor,
  phoneStage,
  putPhoneNoteAway,
  readPut,
} from './phone-offer.ts';

const taken = { paired: false as const, taken: true, notices: false };
const facts = (over: Partial<PhoneFacts> = {}): PhoneFacts => ({
  offer: taken,
  canPair: true,
  onPhone: false,
  reviewWaits: false,
  agentHere: true,
  ...over,
});
const nothing = { first: false, review: false };

// When the desk tells the person there is a phone: the first time an agent took a task and none is
// paired; put away once it comes back once more at the first review, then never.
describe('when the phone is told', () => {
  it('is told once an agent has taken a task, and not before', () => {
    expect(phoneStage(facts(), nothing)).toBe('first');
    expect(phoneStage(facts({ offer: { ...taken, taken: false } }), nothing)).toBeNull();
    expect(phoneStage(facts({ offer: undefined }), nothing)).toBeNull();
  });

  it('goes by itself once a phone is paired, and is never for someone who cannot pair one', () => {
    expect(phoneStage(facts({ offer: { paired: true } }), nothing)).toBeNull();
    expect(phoneStage(facts({ canPair: false }), nothing)).toBeNull();
    // Not on the phone itself.
    expect(phoneStage(facts({ onPhone: true }), nothing)).toBeNull();
  });

  it('put away once, comes back once at the first review, then never', () => {
    expect(phoneStage(facts(), { first: true, review: false })).toBeNull();
    expect(phoneStage(facts({ reviewWaits: true }), { first: true, review: false })).toBe('review');
    expect(phoneStage(facts({ reviewWaits: true }), { first: true, review: true })).toBeNull();
    // Put away at the review, it is not the first moment's to come back.
    expect(phoneStage(facts(), { first: true, review: true })).toBeNull();
  });

  it('shows the review moment when a review waits before it was ever shown', () => {
    expect(phoneStage(facts({ reviewWaits: true }), nothing)).toBe('review');
  });

  // The desk says «No agent connected» then: a phone is not offered beside it. A review is already
  // there to be done, so that moment needs no agent.
  it('shows the first moment only while an agent is connected, and the review one without', () => {
    expect(phoneStage(facts({ agentHere: false }), nothing)).toBeNull();
    expect(phoneStage(facts({ agentHere: false, reviewWaits: true }), nothing)).toBe('review');
  });
});

// What was put away is kept on the device, and the pages of one browser share it.
describe('what was put away', () => {
  beforeEach(() => {
    window.localStorage.clear();
    forgetPhoneNote();
  });

  it('is read again from the browser before it is written, so a stale page never writes over', () => {
    // This page read the store (nothing put away) and has been open since.
    expect(readPut()).toEqual(nothing);
    putPhoneNoteAway('first');
    forgetPhoneNote();
    // Another tab put it away for good meanwhile.
    window.localStorage.setItem('otea.phoneNote', JSON.stringify({ first: true, review: true }));
    // This page still holds its own copy (first only) and presses «Ahora no» at the first moment.
    putPhoneNoteAway('first');
    expect(readPut()).toEqual({ first: true, review: true });
  });

  it('never goes back a stage, whatever order the pages put it away in', () => {
    putPhoneNoteAway('review');
    putPhoneNoteAway('first');
    expect(readPut()).toEqual({ first: true, review: true });
  });
});

// The fixed way in: while no phone is paired, gone once one is.
describe('the fixed way in', () => {
  const door = (over: Partial<Parameters<typeof phoneDoor>[0]> = {}) =>
    phoneDoor({ offer: taken, canPair: true, onPhone: false, ...over });

  it('stands while none is paired, even before any agent took a task', () => {
    expect(door()).toBe(true);
    expect(door({ offer: { ...taken, taken: false } })).toBe(true);
  });

  it('is gone with a phone paired, on the phone and for a browser that cannot pair', () => {
    expect(door({ offer: { paired: true } })).toBe(false);
    expect(door({ onPhone: true })).toBe(false);
    expect(door({ canPair: false })).toBe(false);
    expect(door({ offer: undefined })).toBe(false);
  });
});
