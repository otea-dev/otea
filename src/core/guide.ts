// The on-screen guide's moments, as the server and the desk both read them (G1). A moment is one
// thing that enters play (no assistant, the first board, the first review...), told to the person
// once, when it does. This list is the one place that says which moments exist and where the page
// of the guide puts them; the desk adds the words, what lights and when each is due (ui/src/guide),
// the server adds what the person's history already says of it (src/app/guide-known.ts). A new
// moment is an entry here and an entry in each of those two, nothing else.

export type GuideGroup = 'start' | 'first' | 'later' | 'news';

export type GuideMoment = {
  id: string;
  group: GuideGroup;
  // Only on a computer: what a phone does not have is not told there, nor listed on its page.
  desk?: true;
  // What a version brought (a `news` moment): the version it arrived in. The page's «Novedades» lists
  // the news of the last NEWS_VERSIONS versions; an older one rests in `rests`, its own group.
  version?: string;
  rests?: GuideGroup;
};

// In the order a person meets them. The page lists exactly these (a moment not built is not here).
export const GUIDE_MOMENTS = [
  { id: 'start', group: 'start' },
  { id: 'talk', group: 'start' },
  // Otea took its language from the browser: what stays in its own, and where to change it. Early,
  // but after the start; only the device knows whether there is anything to say (ui/src/guide).
  { id: 'language', group: 'start' },
  { id: 'agents', group: 'start' },
  { id: 'board', group: 'first' },
  { id: 'task', group: 'first' },
  { id: 'toca', group: 'first' },
  { id: 'review', group: 'first' },
  // Otea's offer to do the routine of each change stands in Te toca (app/paperwork.ts): what it
  // means. The answer is the desk's.
  { id: 'paperwork', group: 'later', desk: true },
  { id: 'round2', group: 'later' },
  { id: 'quiet', group: 'later' },
  { id: 'waiting', group: 'later', desk: true },
  { id: 'nofit', group: 'later', desk: true },
  { id: 'tray', group: 'later', desk: true },
  // Otea's data passed a gigabyte: the closed items' heavy files can be freed (core/disk.ts).
  { id: 'space', group: 'later', desk: true },
  // The editor's first visit, in the order its boxes follow one another (GUIDE_CHAIN), ending in Probar
  // and Publicar, which also come by themselves once a board has changes not published.
  { id: 'editor-route', group: 'later', desk: true },
  { id: 'editor-card', group: 'later', desk: true },
  { id: 'editor-reads', group: 'later', desk: true },
  { id: 'editor', group: 'later', desk: true },
  { id: 'lanes', group: 'news', version: '0.17.0', rests: 'later' },
  // For who has the assistant connected by hand and could have Otea open it: the direct connection.
  // The choice is the desk's.
  { id: 'direct', group: 'news', version: '0.28.0', rests: 'later', desk: true },
  // Turns for heavy tasks (app/turns.ts): that the switch exists, told while several projects have
  // agents at work and it is off; then how to read the meter it puts in the menu. The switch and the
  // menu are the computer's.
  { id: 'turns', group: 'news', version: '0.35.0', rests: 'later', desk: true },
  { id: 'meter', group: 'news', version: '0.35.0', rests: 'later', desk: true },
  // «Enviar comentario» (app/reports.ts), for who has an invitation only: nobody else is told it
  // or finds it on the guide's page (ui/src/guide).
  { id: 'report', group: 'news', version: '0.36.0', rests: 'later' },
  // «Te toca» of every project (#/projects): told the first time two projects have something that
  // waits for the person.
  { id: 'everywhere', group: 'news', version: '0.37.0', rests: 'later' },
  // The progress note an agent leaves on an item (app/progress.ts): told on the first item opened
  // that has one.
  { id: 'progress', group: 'news', version: '0.38.0', rests: 'later' },
  // The rounds of an item in one line, on the computer and the phone: for who knew them before.
  { id: 'rounds', group: 'news', version: '0.39.0', rests: 'later' },
  // The rules the person said once (app/rules.ts): told when the first one is saved or proposed.
  { id: 'rules', group: 'news', version: '0.40.0', rests: 'later' },
  // A new session after an hour without use (app/assistant-renewal.ts): told the first time it
  // happens, on the line that says it.
  { id: 'renewed', group: 'news', version: '0.42.0', rests: 'later' },
  // Several accounts of Claude Code (app/accounts.ts): told to who added one, on the list where the
  // assistant's is chosen. The list is the computer's signed-in desk's.
  { id: 'accounts', group: 'news', version: '0.44.0', rests: 'later', desk: true },
] as const satisfies readonly GuideMoment[];

// How many of the latest versions the page's «Novedades» lists.
export const NEWS_VERSIONS = 3;

const parts = (version: string) => version.split('.').map((n) => Number.parseInt(n, 10) || 0);

function newer(a: string, b: string): number {
  const x = parts(a);
  const y = parts(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (y[i] ?? 0) - (x[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

// The group the page puts a moment in: its own, except a piece of news older than the last
// NEWS_VERSIONS versions that have any, which rests in the group it names.
export function groupOf(moment: GuideMoment): GuideGroup {
  if (moment.group !== 'news' || moment.version === undefined) return moment.group;
  const versions = [
    ...new Set(
      (GUIDE_MOMENTS as readonly GuideMoment[]).flatMap((m) =>
        m.group === 'news' && m.version !== undefined ? [m.version] : [],
      ),
    ),
  ].sort(newer);
  return versions.slice(0, NEWS_VERSIONS).includes(moment.version)
    ? 'news'
    : (moment.rests ?? 'later');
}

export type GuideId = (typeof GUIDE_MOMENTS)[number]['id'];

export const GUIDE_IDS: readonly GuideId[] = GUIDE_MOMENTS.map(({ id }) => id);

export const isGuideId = (value: unknown): value is GuideId =>
  typeof value === 'string' && (GUIDE_IDS as readonly string[]).includes(value);

// Two moments that go one after the other with the box's «Seguir»: the second may follow the first at
// once, which is the only time two are told close together.
export const GUIDE_CHAIN: Readonly<Partial<Record<GuideId, GuideId>>> = {
  talk: 'agents',
  'editor-route': 'editor-card',
  'editor-card': 'editor-reads',
  'editor-reads': 'editor',
};

// Two moments where the second is what the person needs a moment after the first and says nothing of
// it: the conversation's box comes when the assistant they just connected arrives, and the review's
// buttons when they open the thing Your turn showed. The second is told right after the first, with no
// gap, whatever page asks; anything else keeps the gap, so the useful one is never held back by a
// moment that only came just before it.
export const GUIDE_SOON: Readonly<Partial<Record<GuideId, GuideId>>> = {
  start: 'talk',
  toca: 'review',
};

// How long a moment is told after the one before it, anywhere (any tab, project or phone): never
// two at the same sitting of the person's attention. The server holds it, so two pages open at once
// cannot each tell one.
export const GUIDE_GAP_MS = 3 * 60_000;

// Whether the gap after the last moment told holds `id` back: the one reading of the rule, for the
// server (which refuses the claim) and the page (which does not ask for it). What GUIDE_SOON names
// after the last one is never held, nor is what follows it along GUIDE_CHAIN with «Seguir» (`after`).
export function heldByGap(
  last: { at: string | null; id: string | null | undefined },
  id: GuideId,
  now: number,
  after?: GuideId,
): boolean {
  if (last.at === null || now - Date.parse(last.at) >= GUIDE_GAP_MS) return false;
  if (GUIDE_SOON[last.id as GuideId] === id) return false;
  return !(after !== undefined && last.id === after && GUIDE_CHAIN[after] === id);
}

// How long a page holds a moment while its box is up, so two pages open at once never both show it. A
// moment is seen only when the box was really up (GUIDE_READ_MS, on the page) or the person acted on
// it; a reservation nobody confirms runs out by itself and holds no gap.
export const GUIDE_RESERVE_MS = 20_000;

// How long the box must have been up, with nothing else, to count as seen when the person has not
// touched it.
export const GUIDE_READ_MS = 2_500;

// The moments each device is told on its own: what they say is of that browser. The computer keeps no
// «seen» of them, only the gap their box holds; the device keeps that it read them.
export const isDeviceMoment = (id: GuideId): boolean => id === 'language';

// When the first release with the guide was published (v0.19.0, as npm dates it). A project with a
// record from before it was in use when Otea had no guide: that person is asked once whether to keep
// the guides on.
export const GUIDE_SINCE = '2026-12-20T15:39:53.000Z';

// How a moment came to be seen: `told` (the box was shown) or `known` (the person had already done
// the thing, read once from their history; the box is never shown for it).
export type GuideHow = 'told' | 'known';

export type GuideSeen = { id: GuideId; at: string; how: GuideHow };

// What the desk and the phone read (GET /api/guide). `updated`: this computer had projects in use
// when the guide first looked, and the person has what they lack to see, one at a time: the desk
// shows at most one moment per visit then. `now`: this computer's clock as the answer was made.
export type GuideView = {
  on: boolean;
  seen: GuideSeen[];
  lastToldAt: string | null;
  // The moment told then (`heldByGap`); the question about the guides is no moment's id.
  lastToldId?: string | null;
  updated: boolean;
  now: string;
  // Otea's data is past NOTICE_BYTES (core/disk.ts): measured for the desk until it was told.
  big?: boolean;
  // A rule was saved, or one proposed, in the project asked about.
  ruled?: boolean;
  // There is a rule listed: what «Mostrarme dónde» can show on the page of rules.
  ruleListed?: boolean;
  // An account of Claude Code was added on this computer.
  accounts?: boolean;
  // The person used Otea before it had guides and has neither decided about them nor been shown one:
  // the desk asks, once, and no moment is told before the answer.
  ask?: boolean;
};

export type GuideClaim = {
  claimed: boolean;
  why?: 'off' | 'seen' | 'soon' | 'busy' | 'ask';
  view: GuideView;
};
