// How a diagram may look: closed lists of names, the same for the file an agent writes and for what
// the person picks on the canvas. Green, red and Otea's blue are not colours here: on a diagram they
// say new, removed and yours.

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
export const RESERVED_COLOURS = ['green', 'red', 'blue'] as const;

export const ARROW_WIDTHS = ['thin', 'thick'] as const;
export type ArrowWidth = (typeof ARROW_WIDTHS)[number];

// What the person chose on one box or arrow of a diagram.
export type BoxLook = { shape?: BoxShape; color?: Hue | 'none'; icon?: IconName | 'none' };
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

// The whole diagram's: coloured or sober, boxes by what they are or all alike, icons or none.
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

// The four answers to «how do you like your diagrams?», in the order they are drawn.
export const STYLE_ANSWERS: readonly Style[] = [
  { colour: true, kinds: true, icons: true },
  { colour: false, kinds: true, icons: true },
  { colour: true, kinds: false, icons: true },
  { colour: false, kinds: false, icons: true },
];

// ...and their words, as the question keeps them (the project's language).
export const STYLE_OPTIONS = [
  { en: 'In color', es: 'Con color' },
  { en: 'Plain', es: 'Sobrio' },
  { en: 'In color, boxes alike', es: 'Con color, cajas iguales' },
  { en: 'Plain, boxes alike', es: 'Sobrio, cajas iguales' },
] as const;
