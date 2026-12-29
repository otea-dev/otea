// Routes live in the hash (SPEC §6.2): `#/` Te toca, `#/atasco`, `#/b/<board>` a board, `#/triage`,
// `#/projects`, `#/settings`, `#/performance`, `#/preferences`, `#/computer` (the turns for the
// computer), `#/hablar[/<turn>|/t<topic>]`, `#/lan` (the pairing dialog over Te toca; `#/settings/lan` over Configuración), `#/studio[/...]` (see
// StudioPage), `#/modules[/<name>]` and `#/brief/<id>,<id>`. An open item appends
// `/i/<id>` to Te toca, Atasco, a board and Triage (`#/b/Errores/i/ERR-214`; `#/i/ERR-214` on
// Te toca; `#/triage/i/ERR-214` over the pass, which goes on as it was once it closes). A
// bare `#<id>`, the CLI's deep link, opens the item on Te toca. Item ids never start with a slash.
export type ViewRoute =
  | { view: 'toca' }
  | { view: 'atasco' }
  | { view: 'board'; board: string }
  | { view: 'triage' }
  // Te toca of every project; `list` is the projects themselves (`#/projects/list`).
  | { view: 'projects'; list?: true }
  | { view: 'settings' }
  | { view: 'performance' }
  | { view: 'preferences' }
  // `log`: opened at its log.
  | { view: 'rules'; log?: true }
  | { view: 'guide' }
  | { view: 'computer' }
  // `rules`: the side panel's «Reglas» tab, over the conversation as it stands.
  | { view: 'hablar'; turn?: number; bandeja?: string; topic?: string; rules?: RulesAt }
  | { view: 'lan'; over?: 'settings' }
  | { view: 'studio'; page: StudioPage }
  | { view: 'modules'; name?: string }
  | { view: 'brief'; ids: string[] };

export type Route = ViewRoute & { item?: string };

// What the «Reglas» tab shows: a list, and the rule in it to light.
export type RulesAt = { list?: 'general' | 'project'; rule?: string };

// Studio's pages (ui/src/board-studio): its home (`#/studio`), and a board's editor by the
// board's hidden id (`#/studio/board/<id>`).
export type StudioPage = { kind: 'boards' } | { kind: 'board'; board: string };

const MODULES = '/modules';
const TRIAGE = '/triage';
const BRIEF = '/brief';
const STUDIO = '/studio';
const LAN = '/lan';
const PROJECTS = '/projects';
const SETTINGS = '/settings';
const PERFORMANCE = '/performance';
const PREFERENCES = '/preferences';
const RULES = '/rules';
const GUIDE = '/guide';
const COMPUTER = '/computer';
const HABLAR = '/hablar';

// LAN access: the pairing code for a phone and the paired devices.
export const LAN_HASH = `#${LAN}`;

// What waits for you in every project on this machine.
export const PROJECTS_HASH = `#${PROJECTS}`;

// The projects themselves: each one's state, who works there, adding one.
export const PROJECT_LIST_HASH = `#${PROJECTS}/list`;

// The settings of the project this server serves: its paths, repos and storage.
export const SETTINGS_HASH = `#${SETTINGS}`;

// How each model performs: handoffs, send-backs and rounds per model family and effort.
export const PERFORMANCE_HASH = `#${PERFORMANCE}`;

// What is yours on this browser, not the project's: theme, language, notifications, the window.
export const PREFERENCES_HASH = `#${PREFERENCES}`;

// The person's rules and the log of their comments, reached from Configuración and an item's page.
export const RULES_HASH = `#${RULES}`;

// The «Reglas» tab over where the person is: the conversation, a topic or a turn stays.
export function rulesHash(route: Route | undefined, at: RulesAt = {}): string {
  const place = route?.view === 'hablar' ? route : {};
  return hablarHash({ ...place, rules: at });
}

// The same page at its log of comments.
export const RULES_LOG_HASH = `#${RULES}/log`;

// The on-screen guide's page, reached from Preferences: every moment it tells, in the order they come.
export const GUIDE_HASH = `#${GUIDE}`;

// «Recursos del equipo»: who works, who waits for room, and what the agents use of the computer.
export const COMPUTER_HASH = `#${COMPUTER}`;

// Hablar: the conversation with the project's assistant, open at a turn (the number of the message
// that began it) or at a Bandeja note (B-3).
export function hablarHash(
  at: { turn?: number; bandeja?: string; topic?: string; rules?: RulesAt } = {},
): string {
  const { rules, ...place } = at;
  if (!rules) return placeHash(place);
  const which = rules.rule ?? rules.list;
  return `${placeHash(place)}/rules${which ? `/${which}` : ''}`;
}

function placeHash(at: { turn?: number; bandeja?: string; topic?: string }): string {
  if (at.topic) return `#${HABLAR}/${encodeURIComponent(at.topic)}`;
  if (at.turn !== undefined) return `#${HABLAR}/${at.turn}`;
  if (at.bandeja) return `#${HABLAR}/${encodeURIComponent(at.bandeja)}`;
  return `#${HABLAR}`;
}

// Swipe triage: what waits for you, one card at a time.
export const TRIAGE_HASH = `#${TRIAGE}`;

// Te toca with nothing open.
export const ITEMS_HASH = '#/';

function decode(text: string): string | undefined {
  try {
    return decodeURIComponent(text);
  } catch {
    return undefined;
  }
}

export function idFromHash(hash: string): string | undefined {
  return decode(hash.replace(/^#/, '')) || undefined;
}

export function hashFor(id: string): string {
  return `#${encodeURIComponent(id)}`;
}

// The conversation as it stands: at a turn, in a topic, at a Bandeja note.
function placeFrom(rest: string): ViewRoute & { view: 'hablar' } {
  const at = decode(rest);
  if (!at) return { view: 'hablar' };
  if (/^[1-9]\d*$/.test(at)) return { view: 'hablar', turn: Number(at) };
  // t12 is a topic (core/topics.ts), open in the place of the conversation.
  if (/^t[1-9]\d*$/i.test(at)) return { view: 'hablar', topic: at.toLowerCase() };
  // B-3 is a Bandeja note (core/bandeja.ts); anything else is the conversation itself.
  return /^b-[1-9]\d*$/i.test(at)
    ? { view: 'hablar', bandeja: at.toUpperCase() }
    : { view: 'hablar' };
}

// A rule's ref says its list (core/rules.ts): g1 is of all projects, p3 of this one.
export function rulesAt(which: string | undefined): RulesAt {
  if (which === 'general' || which === 'project') return { list: which };
  if (which === undefined || !/^[gp][1-9]\d*$/.test(which)) return {};
  return { list: which.startsWith('g') ? 'general' : 'project', rule: which };
}

export function routeFromHash(hash: string): Route {
  const path = hash.replace(/^#/, '');
  if (path === MODULES || path.startsWith(`${MODULES}/`)) {
    const name = decode(path.slice(MODULES.length + 1));
    return name ? { view: 'modules', name } : { view: 'modules' };
  }
  if (path === TRIAGE || path.startsWith(`${TRIAGE}/`)) {
    return withItem({ view: 'triage' }, path.slice(TRIAGE.length));
  }
  if (path === BRIEF || path.startsWith(`${BRIEF}/`)) {
    const ids = path
      .slice(BRIEF.length + 1)
      .split(',')
      .map(decode)
      .filter((id): id is string => !!id);
    return { view: 'brief', ids };
  }
  if (path === STUDIO || path.startsWith(`${STUDIO}/`)) {
    return { view: 'studio', page: studioPage(path.slice(STUDIO.length + 1).split('/')) };
  }
  if (path === LAN) return { view: 'lan' };
  if (path === `${SETTINGS}${LAN}`) return { view: 'lan', over: 'settings' };
  if (path === `${PROJECTS}/list`) return { view: 'projects', list: true };
  if (path === PROJECTS || path.startsWith(`${PROJECTS}/`)) {
    return withItem({ view: 'projects' }, path.slice(PROJECTS.length));
  }
  if (path === SETTINGS) return { view: 'settings' };
  if (path === PERFORMANCE) return { view: 'performance' };
  if (path === PREFERENCES) return { view: 'preferences' };
  if (path === GUIDE) return { view: 'guide' };
  if (path === RULES) return { view: 'rules' };
  if (path === `${RULES}/log`) return { view: 'rules', log: true };
  if (path === COMPUTER) return { view: 'computer' };
  if (path === HABLAR || path.startsWith(`${HABLAR}/`)) {
    const rest = path.slice(HABLAR.length + 1);
    const tab = /^(?:(.*)\/)?rules(?:\/([^/]*))?$/.exec(rest);
    if (!tab) return placeFrom(rest);
    return { ...placeFrom(tab[1] ?? ''), rules: rulesAt(tab[2]) };
  }
  if (path === ATASCO || path.startsWith(`${ATASCO}/`)) {
    return withItem({ view: 'atasco' }, path.slice(ATASCO.length));
  }
  if (path.startsWith(BOARD)) {
    const rest = path.slice(BOARD.length);
    const cut = rest.indexOf('/');
    const board = decode(cut < 0 ? rest : rest.slice(0, cut));
    if (!board) return { view: 'toca' };
    return withItem({ view: 'board', board }, cut < 0 ? '' : rest.slice(cut));
  }
  if (path.startsWith(ITEM)) return withItem({ view: 'toca' }, path);
  if (path.startsWith('/')) return { view: 'toca' };
  const id = idFromHash(hash);
  return id ? { view: 'toca', item: id } : { view: 'toca' };
}

const ATASCO = '/atasco';
const BOARD = '/b/';
const ITEM = '/i/';

// The item an open view holds: `<view>/i/<id>`. Anything else after a view is not a route.
function withItem(route: ViewRoute, rest: string): Route {
  if (rest === '') return route;
  if (!rest.startsWith(ITEM)) return { view: 'toca' };
  const item = decode(rest.slice(ITEM.length));
  return item ? { ...route, item } : route;
}

// A board, with nothing open.
export function boardHash(board: string): string {
  return `#${BOARD}${encodeURIComponent(board)}`;
}

// The hash of a route; an open item only on the views that list items, and over Triage.
export function hashOf(route: Route): string {
  const item = route.item ? `${ITEM}${encodeURIComponent(route.item)}` : '';
  switch (route.view) {
    case 'toca':
      return item ? `#${item}` : ITEMS_HASH;
    case 'atasco':
      return `#${ATASCO}${item}`;
    case 'board':
      return `${boardHash(route.board)}${item}`;
    case 'triage':
      return `${TRIAGE_HASH}${item}`;
    case 'projects':
      return route.list ? PROJECT_LIST_HASH : `${PROJECTS_HASH}${item}`;
    case 'settings':
      return SETTINGS_HASH;
    case 'performance':
      return PERFORMANCE_HASH;
    case 'preferences':
      return PREFERENCES_HASH;
    case 'rules':
      return route.log ? RULES_LOG_HASH : RULES_HASH;
    case 'guide':
      return GUIDE_HASH;
    case 'computer':
      return COMPUTER_HASH;
    case 'hablar':
      return hablarHash(route);
    case 'lan':
      return route.over === 'settings' ? `#${SETTINGS}${LAN}` : LAN_HASH;
    case 'studio':
      return studioHash(route.page);
    case 'modules':
      return modulesHash(route.name);
    case 'brief':
      return briefHash(route.ids);
  }
}

// Any other Studio path is its home.
function studioPage([kind, name]: string[]): StudioPage {
  const board = kind === 'board' && name ? decode(name) : undefined;
  return board ? { kind: 'board', board } : { kind: 'boards' };
}

export function studioHash(page: StudioPage = { kind: 'boards' }): string {
  return page.kind === 'board'
    ? `#${STUDIO}/board/${encodeURIComponent(page.board)}`
    : `#${STUDIO}`;
}

export function modulesHash(name?: string): string {
  return name === undefined ? `#${MODULES}` : `#${MODULES}/${encodeURIComponent(name)}`;
}

// A brief for the items given, in that order.
export function briefHash(ids: readonly string[]): string {
  return `#${BRIEF}/${ids.map(encodeURIComponent).join(',')}`;
}
