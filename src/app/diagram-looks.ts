import {
  ARROW_WIDTHS,
  type ArrowLook,
  type BoxLook,
  HUES,
  ICONS,
  LINES,
  type LookChanges,
  type Looks,
  SHAPES,
  type Style,
} from '../core/diagram-look.ts';
import { OteaError } from '../core/errors.ts';
import type { Actor } from '../core/item.ts';
import { joinTransaction } from '../store/database.ts';
import { selectEvidence } from '../store/queries.ts';
import type { Context } from './context.ts';
import { idsInPlay, requireDiagram } from './diagram-layout.ts';
import type { Files } from './diagrams.ts';
import { requireItem, systemClock } from './items.ts';

// What the person chose for the boxes and arrows of a diagram, and for the diagram as a whole: by
// item, file name and id, beside the places of the boxes, so it holds across rounds and devices. It
// is how they look at it and nothing they ask of anyone: no event, no note, no change, and no agent
// is given it.

// Where the newest version cannot be read, nothing says which left: at most this many for a file.
const KEPT_MAX = 1000;

type Part = 'box' | 'arrow' | 'style';
type Row = { part: Part; target: string; look: string };

// What a stored row holds, read against today's lists: a name this build does not know (a newer
// Otea wrote it) is passed over, never given to the page.
const BOX = { shape: SHAPES, color: [...HUES, 'none'], icon: [...ICONS, 'none'] } as const;
const ARROW = { color: [...HUES, 'none'], line: LINES, width: ARROW_WIDTHS } as const;

function known(
  stored: Record<string, unknown>,
  lists: Record<string, readonly string[]>,
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(lists).flatMap(([key, names]) => {
      const value = stored[key];
      return typeof value === 'string' && names.includes(value) ? [[key, value]] : [];
    }),
  );
}

function rowsOf(ctx: Context, itemId: string, file: string): Row[] {
  return ctx.db
    .prepare('SELECT part, target, look FROM diagram_look WHERE item_id = ? AND file = ?')
    .all(itemId, file) as unknown as Row[];
}

// The pictures of the item a box may wear: its images, whoever attached them, the newest of the
// same bytes first, each with the other entries that are the same picture.
export type ItemPicture = { id: number; name: string; same: number[] };

// A detached file is off the list, and one freed to save space cannot be shown.
const shownImages = (ctx: Context, itemId: string) =>
  selectEvidence(ctx.db, itemId).filter(({ kind, freedAt }) => kind === 'image' && !freedAt);

export function picturesOfItem(ctx: Context, id: string): ItemPicture[] {
  const item = requireItem(ctx.db, id);
  const bySha = new Map<string, ItemPicture>();
  for (const each of shownImages(ctx, item.id).reverse()) {
    const known = bySha.get(each.sha256);
    if (known) known.same.push(each.id);
    else bySha.set(each.sha256, { id: each.id, name: each.filename, same: [] });
  }
  return [...bySha.values()];
}

const imagesOf = (ctx: Context, itemId: string): ReadonlySet<number> =>
  new Set(shownImages(ctx, itemId).map(({ id }) => id));

function looksIn(ctx: Context, itemId: string, file: string): Looks {
  // Read once, and only where a box wears one.
  let images: ReadonlySet<number> | undefined;
  const boxes: [string, BoxLook][] = [];
  const arrows: [string, ArrowLook][] = [];
  let style: Style | undefined;
  for (const { part, target, look } of rowsOf(ctx, itemId, file)) {
    const stored = JSON.parse(look) as Record<string, unknown>;
    if (part === 'style') {
      const { colour, kinds, icons } = stored;
      if ([colour, kinds, icons].every((value) => typeof value === 'boolean'))
        style = { colour, kinds, icons } as Style;
      continue;
    }
    const read: Record<string, string | number> = known(stored, part === 'box' ? BOX : ARROW);
    const { picture } = stored;
    // A picture that left the item leaves the box in its words, not with the file's.
    if (part === 'box' && (typeof picture === 'number' || picture === 'none')) {
      images ??= imagesOf(ctx, itemId);
      read.picture = typeof picture === 'number' && images.has(picture) ? picture : 'none';
    }
    if (Object.keys(read).length === 0) continue;
    if (part === 'box') boxes.push([target, read as BoxLook]);
    else {
      const { words, among } = stored;
      const made = typeof words === 'string' && typeof among === 'number' ? { words, among } : {};
      arrows.push([target, { ...read, ...made } as ArrowLook]);
    }
  }
  return {
    boxes: Object.fromEntries(boxes),
    arrows: Object.fromEntries(arrows),
    ...(style ? { style } : {}),
  };
}

export function looksOf(ctx: Context, id: string, file: string): Looks {
  return looksIn(ctx, requireDiagram(ctx, id, file).itemId, file);
}

export type KeepLooksInput = {
  id: string;
  file: string;
  changes: LookChanges;
  actor: Actor;
  surface?: string;
};

// An id that is no box or arrow of the diagram is passed over, and the looks of the ones that left
// it, in the newest version and in the one handed in, are dropped.
export function keepLooks(ctx: Files, input: KeepLooksInput, now = systemClock): Looks {
  if (input.actor.kind !== 'human')
    throw new OteaError('forbidden', 'Only the person says how their diagram looks');
  // Read before the write begins: the files are parsed with no lock held.
  const { there, held } = idsInPlay(ctx, input.id, input.file);
  const lacks = (ids: typeof there, part: Part, target: string) =>
    part !== 'style' && ids !== undefined && !ids[part].has(target);
  return joinTransaction(ctx.db, () => {
    const { itemId } = requireDiagram(ctx, input.id, input.file);
    const at = now();
    const put = ctx.db.prepare(
      `INSERT INTO diagram_look (item_id, file, part, target, look, at, surface)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (item_id, file, part, target)
       DO UPDATE SET look = excluded.look, at = excluded.at, surface = excluded.surface`,
    );
    const drop = ctx.db.prepare(
      'DELETE FROM diagram_look WHERE item_id = ? AND file = ? AND part = ? AND target = ?',
    );
    const set = (part: Part, target: string, look: object | null) => {
      // An arrow's words are no choice of their own.
      if (look === null || Object.keys(look).every((key) => key === 'words' || key === 'among'))
        drop.run(itemId, input.file, part, target);
      else if (!lacks(there, part, target))
        put.run(itemId, input.file, part, target, JSON.stringify(look), at, input.surface ?? null);
    };
    for (const { part, target } of rowsOf(ctx, itemId, input.file))
      if (lacks(held, part, target)) drop.run(itemId, input.file, part, target);
    // Every picture the item ever had: one that has left it since is stale, not another item's,
    // and refuses nothing (an undo, a batch).
    const had = new Set(
      ctx.db
        .prepare("SELECT id FROM evidence WHERE item_id = ? AND kind = 'image'")
        .all(itemId)
        .map(({ id }) => id as number),
    );
    const images = imagesOf(ctx, itemId);
    const wore = new Map(
      rowsOf(ctx, itemId, input.file)
        .filter(({ part }) => part === 'box')
        .map(({ target, look }) => [target, (JSON.parse(look) as BoxLook).picture]),
    );
    for (const [target, look] of Object.entries(input.changes.boxes ?? {})) {
      if (typeof look?.picture === 'number' && !had.has(look.picture))
        throw new OteaError('invalid_fields', `${itemId} has no picture #${look.picture}`);
      // The page reads a picture that left as none and says so back with any other change: the
      // one kept stays, and comes back if the file does.
      const kept = wore.get(target);
      const left = typeof kept === 'number' && !images.has(kept);
      set('box', target, left && look?.picture === 'none' ? { ...look, picture: kept } : look);
    }
    for (const [target, look] of Object.entries(input.changes.arrows ?? {}))
      set('arrow', target, look);
    if (input.changes.style !== undefined) set('style', '', input.changes.style);
    if (rowsOf(ctx, itemId, input.file).length > KEPT_MAX)
      throw new OteaError(
        'invalid_fields',
        `${itemId}: at most ${KEPT_MAX} boxes and arrows are dressed by hand on one diagram`,
      );
    return looksIn(ctx, itemId, input.file);
  });
}
