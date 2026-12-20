import type { GuideId } from '../../../src/core/guide.ts';
import { type MessageKey, t } from '../i18n/i18n.ts';

// What a moment says, read from the catalogs: the box and the guide's page read these and no others,
// so a moment has one text. Two moments say a little differently where the place differs: the first
// task does not tell a phone that Otea opens on the phone, and tells a desk whose phone is paired
// something that is true for it; the first review points at the buttons at the foot on a phone.

const key = (id: GuideId, part: string) => `guide.${id}.${part}` as MessageKey;
// The moments' keys are built from their ids, so the catalog's per-key parameters cannot be checked
// here: a test holds every moment to the keys it needs, in both languages.
const say = t as (key: MessageKey) => string;

export type MomentWords = {
  title: string;
  body: string;
  tip: string;
  // What it lights, for a screen reader.
  points: string;
  // The question «Pregúntale más» writes, for a moment that has one.
  ask: string | undefined;
};

export type Place = { phone: boolean; phonePaired?: boolean | undefined };

const ASKS: ReadonlySet<GuideId> = new Set(['talk', 'agents', 'board', 'task', 'toca', 'review']);

export function wordsOf(id: GuideId, place: Place): MomentWords {
  const body =
    id === 'task' && place.phone
      ? key(id, 'bodyPhone')
      : id === 'task' && place.phonePaired === true
        ? key(id, 'bodyPaired')
        : key(id, 'body');
  const points = id === 'review' && place.phone ? key(id, 'pointsPhone') : key(id, 'points');
  return {
    title: say(key(id, 'title')),
    body: say(body),
    tip: say(key(id, 'tip')),
    points: say(points),
    ask: ASKS.has(id) ? say(key(id, 'ask')) : undefined,
  };
}

export const whenOf = (id: GuideId): string => say(key(id, 'when'));
