import { boardCounts } from '../derive/toca.ts';
import { iconDrawing } from '../icons/TypeIcon.tsx';
import { IC, type MockIconName } from '../kit/Icon.tsx';
import { iconBadges } from '../place-icons.ts';
import type { Route } from '../selection.ts';
import type { CollectionView, Item } from '../types.ts';

// What the rail lists (SPEC §7.2, mock:1420-1458), worked out from the data alone.

export type RailKey =
  'toca' | `board:${string}` | 'studio' | 'settings' | 'performance' | 'hablar' | null;

// The row the selection pill sits on: the view in sight, if the rail lists it.
export function railKey(route: Route): RailKey {
  switch (route.view) {
    case 'toca':
    case 'atasco':
      return 'toca';
    case 'lan':
      return route.over === 'settings' ? 'settings' : 'toca';
    case 'board':
      return `board:${route.board}`;
    case 'studio':
    case 'modules':
      return 'studio';
    case 'settings':
      return 'settings';
    case 'performance':
      return 'performance';
    case 'hablar':
      return 'hablar';
    // Every project's Te toca is Te toca; the projects themselves have no row.
    case 'projects':
      return route.list ? null : 'toca';
    default:
      return null;
  }
}

export type BoardIcon = { kind: 'mock'; name: MockIconName } | { kind: 'type'; name: string };

export type BoardEntry = {
  name: string;
  icon: BoardIcon;
  // The letter that tells it from an earlier board with the same icon (folded, the icons are all
  // that is left).
  letter?: string;
  yours: number;
  open: number;
};

// The mock's own drawing when it has one (bug, paw, book…), else the type catalog's, else a board.
export function boardIcon(icon: string | null | undefined): BoardIcon {
  if (icon && Object.hasOwn(IC, icon)) return { kind: 'mock', name: icon as MockIconName };
  if (icon && iconDrawing(icon)) return { kind: 'type', name: icon };
  return { kind: 'mock', name: 'board' };
}

export function boardEntries(
  collections: readonly CollectionView[],
  items: readonly Item[],
  now: number,
): BoardEntry[] {
  const letters = iconBadges(collections.map((c) => ({ name: c.name, icon: c.icon ?? undefined })));
  return collections.map((c) => {
    const letter = letters.get(c.name);
    return {
      name: c.name,
      icon: boardIcon(c.icon),
      ...(letter ? { letter } : {}),
      ...boardCounts(items, c.name, now),
    };
  });
}

// The rail clips to its 44 px icon strip when it folds (its width less 44), and opens whole
// (mock:160-161). `width` is the rail's own: 228 unless the person sized it.
export function foldClip(folded: boolean, width = 228): string {
  return folded ? `inset(-8px ${width - 44}px -8px -8px)` : 'inset(-8px -8px -8px -8px)';
}
