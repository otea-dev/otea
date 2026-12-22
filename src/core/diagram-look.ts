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
