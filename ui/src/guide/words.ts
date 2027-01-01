import type { GuideId } from '../../../src/core/guide.ts';
import { type MessageKey, t } from '../i18n/i18n.ts';
import { WAIT_DAYS } from './moments.ts';

// What a moment says, read from the catalogs: the box and the guide's page read these and no others,
// so a moment has one text. Some say a little differently where the place differs, always for what is
// true there: the first task says the phone only where one can be paired and the card has not said it,
// the first review points at the buttons at the foot on a phone, and «agents» speaks to who has none,
// who has a board and none, or who has them already.

const key = (id: GuideId, part: string) => `guide.${id}.${part}` as MessageKey;
// The moments' keys are built from their ids, so the catalog's per-key parameters cannot be checked
// here: a test holds every moment to the keys it needs, in both languages.
const say = t as (key: MessageKey, params?: Record<string, string | number>) => string;

export type MomentWords = {
  title: string;
  body: string;
  tip: string;
  // What it lights, for a screen reader.
  points: string;
  // The question «Pregúntale más» writes, for a moment that has one.
  ask: string | undefined;
};

// What the first task may say of the phone: `offer` (a desk that can pair one, and the card did not say
// it: Otea also opens on the phone), `paired` (it is), `none` (nothing: a screen that is the phone, a
// desk that cannot pair one, or a card that already said it).
export type PhoneSaid = 'offer' | 'paired' | 'none';

// What «agents» can say: `none` (no agent and no board yet), `board` (a board and no agent), `here`
// (agents are connected).
export type AgentsPlace = 'none' | 'board' | 'here';

// What «no news» can say of the agent: `gone` (Otea knows its session ended, as the row says it) or
// `unknown` (nothing is known of whether it still works: the page's own words).
export type QuietPlace = 'gone' | 'unknown';

export type Place = {
  phone: boolean;
  phoneSaid?: PhoneSaid | undefined;
  agents?: AgentsPlace | undefined;
  quiet?: QuietPlace | undefined;
  // The project's name, for the one moment that names it (its gigabyte).
  name?: string | undefined;
  // The browser's tag Otea took its language from, for the moment about the language.
  tag?: string | undefined;
  // The person asked to be shown where it is: the turns' box then points at the switch itself.
  shown?: boolean | undefined;
  // The menu's meter draws its percentages alone (a short window): there is no blue nor grey there.
  noDots?: boolean | undefined;
};

const ASKS: ReadonlySet<GuideId> = new Set([
  'talk',
  'agents',
  'board',
  'task',
  'toca',
  'review',
  'paperwork',
  'round2',
  'quiet',
  'waiting',
  'nofit',
  'tray',
  'space',
  'editor-route',
  'editor-card',
  'editor-reads',
  'editor',
  'lanes',
  'direct',
  'turns',
  'meter',
  'everywhere',
  'progress',
  'rounds',
  'rules',
  'renewed',
  'accounts',
]);

const PARAMS: Partial<Record<GuideId, Record<string, string | number>>> = {
  waiting: { days: WAIT_DAYS },
};

export function wordsOf(id: GuideId, place: Place): MomentWords {
  const params = id === 'language' ? { tag: place.tag ?? '' } : PARAMS[id];
  const phoneSaid: PhoneSaid = place.phone ? 'none' : (place.phoneSaid ?? 'none');
  const body =
    id === 'language' && place.tag !== undefined
      ? key(id, 'bodyAuto')
      : id === 'task'
        ? key(
            id,
            phoneSaid === 'offer' ? 'body' : phoneSaid === 'paired' ? 'bodyPaired' : 'bodyHere',
          )
        : id === 'agents' && place.agents === 'here'
          ? key(id, 'bodyHere')
          : id === 'quiet' && place.quiet === 'gone'
            ? key(id, 'bodyGone')
            : id === 'round2' && !place.phone
              ? key(id, 'bodyDesk')
              : id === 'meter' && place.noDots
                ? key(id, 'bodyShort')
                : id === 'report' && place.phone
                  ? key(id, 'bodyPhone')
                  : key(id, 'body');
  const tip =
    id === 'agents' && place.agents === 'here'
      ? key(id, 'tipHere')
      : id === 'agents' && place.agents === 'board'
        ? key(id, 'tipBoard')
        : id === 'language' && place.phone
          ? key(id, 'tipPhone')
          : key(id, 'tip');
  const points =
    (id === 'review' || id === 'language' || id === 'report') && place.phone
      ? key(id, 'pointsPhone')
      : id === 'round2' && !place.phone
        ? key(id, 'pointsDesk')
        : id === 'turns' && place.shown
          ? key(id, 'pointsShown')
          : key(id, 'points');
  return {
    title: say(key(id, 'title'), id === 'space' ? { name: place.name ?? '' } : params),
    body: say(body, params),
    tip: say(tip),
    points: say(points),
    ask: ASKS.has(id) ? say(key(id, 'ask')) : undefined,
  };
}

export const whenOf = (id: GuideId): string => say(key(id, 'when'), PARAMS[id]);
