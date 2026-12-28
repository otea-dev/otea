// How a diagram may look: closed lists of names, the same for the file an agent writes and for what
// the person picks on the canvas. Otea's blue is not a colour here: on a diagram it says yours. Green
// and red are colours of a drawing that compares nothing; beside a previous version they say added
// and removed, and a chosen one is not drawn there.

export const SHAPES = [
  'rect',
  'rounded',
  'pill',
  'diamond',
  'ellipse',
  'hexagon',
  'drum',
  'queue',
  'document',
  'note',
] as const;
export type BoxShape = (typeof SHAPES)[number];

export const HUES = [
  'amber',
  'copper',
  'rose',
  'plum',
  'violet',
  'teal',
  'olive',
  'slate',
  'green',
  'red',
] as const;
export type Hue = (typeof HUES)[number];

export const ICONS = [
  'box',
  'window',
  'person',
  'users',
  'phone',
  'service',
  'sync',
  'calendar',
  'clock',
  'database',
  'queue',
  'server',
  'cloud',
  'folder',
  'file',
  'external',
  'link',
  'globe',
  'wifi',
  'chip',
  'terminal',
  'code',
  'gear',
  'lock',
  'key',
  'shield',
  'mail',
  'chat',
  'bell',
  'card',
  'coin',
  'cart',
  'package',
  'truck',
  'home',
  'pin',
  'camera',
  'search',
  'chart',
  'upload',
  'bolt',
  'flag',
  'star',
  'check',
  'warning',
] as const;
export type IconName = (typeof ICONS)[number];

export const LINES = ['solid', 'dashed', 'dotted'] as const;
export type Line = (typeof LINES)[number];

// Words an agent is likely to write for a colour that is taken.
export const RESERVED_COLOURS = ['blue'] as const;

// The ones that mean a change in a comparison.
export const CHANGE_HUES: readonly Hue[] = ['green', 'red'];

export const ARROW_WIDTHS = ['thin', 'thick'] as const;
export type ArrowWidth = (typeof ARROW_WIDTHS)[number];

// What the person chose on one box or arrow of a diagram. `picture` is the evidence number of a
// picture of the item, or none where they want the box without one.
export type BoxLook = {
  shape?: BoxShape;
  color?: Hue | 'none';
  icon?: IconName | 'none';
  picture?: number | 'none';
};
export type ArrowLook = {
  color?: Hue | 'none';
  line?: Line;
  width?: ArrowWidth;
  // Where the arrow's id only counts it (a Mermaid file): its words and how many go between its two
  // boxes, so the look is given to no other arrow (core/diagram-hand.ts `lookFits`). No choice of
  // their own.
  words?: string;
  among?: number;
};

// The style the person gave one diagram as a whole: coloured or sober, boxes by what they are or
// all alike, icons or none. It wins over the agent's file; a box chosen by hand wins over it.
export type Style = { colour: boolean; kinds: boolean; icons: boolean };
export const DEFAULT_STYLE: Style = { colour: true, kinds: true, icons: true };
// «Plain boxes», in one tap: no colour, all alike, no icons. On chosen boxes, the same said of each.
export const PLAIN_STYLE: Style = { colour: false, kinds: false, icons: false };
export const PLAIN_BOX = { shape: 'rounded', color: 'none', icon: 'none' } as const;

// What the person chose on one diagram; `style` only where it is not their usual one.
export type Looks = {
  boxes: Record<string, BoxLook>;
  arrows: Record<string, ArrowLook>;
  style?: Style | undefined;
};

// What one change does to the looks kept on the server: `null` takes a choice away, and what is
// not named stays as it is.
export type LookChanges = {
  boxes?: Record<string, BoxLook | null>;
  arrows?: Record<string, ArrowLook | null>;
  style?: Style | null;
};

// The person's usual liking: where a drawing starts, only for what the agent's file leaves unsaid.
// The agent chooses (what nothing said: colour by what each box is), or sober.
export const LIKINGS = ['agent', 'sober'] as const;
export type Liking = (typeof LIKINGS)[number];

// The answers to «how do you like your diagrams?», in the order of LIKINGS, as the question keeps
// their words (the project's language).
export const STYLE_OPTIONS = [
  { en: 'The agent chooses', es: 'Que elija el agente' },
  { en: 'Plain', es: 'Sobrio' },
] as const;

// «In colour» was an answer once; it draws what the agent's choice draws, and is read as it.
const COLOUR_WORDS = ['In color', 'Con color'];

// The liking an answer's words say, those of a question asked with other answers («in colour»,
// boxes alike or not) included, each as the nearest of today's.
export function likingOfWords(words: string): Liking | undefined {
  const said = words.replace(/, (boxes alike|cajas iguales)$/, '');
  if (COLOUR_WORDS.includes(said)) return 'agent';
  const at = STYLE_OPTIONS.findIndex(({ en, es }) => said === en || said === es);
  return at < 0 ? undefined : LIKINGS[at];
}

// A stored liking, or the three switches kept before there were likings, as the nearest one.
export function likingOfStored(value: unknown): Liking | undefined {
  if (value === 'colour') return 'agent';
  if (typeof value === 'string') return LIKINGS.find((each) => each === value);
  const { colour, kinds, icons } = (value ?? {}) as Partial<Style>;
  if (![colour, kinds, icons].every((each) => typeof each === 'boolean')) return undefined;
  return colour ? 'agent' : 'sober';
}
