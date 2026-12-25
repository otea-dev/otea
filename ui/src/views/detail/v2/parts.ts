import { evidenceOf, leftovers, moduleTitle } from '../../../evidence.ts';
import { detailBlocks } from '../../../item-types.ts';
import type { Evidence, ItemView, LayoutEntry, TypeView } from '../../../types.ts';
import type { EvidenceGaps } from '../board-item.ts';

// The parts of a delivery, as the redesigned page lists them: every evidence module the type draws
// that holds a file, with this round's files apart from the earlier rounds'. The same reading
// `bodySections` makes of the layout (a part nothing was attached to is drawn only when the step
// asks for it; one only an earlier round met is said as such), as data and not as nodes.

export type DeliveryPart = {
  key: string;
  entry: LayoutEntry;
  title: string;
  // This round's files (all of them before any send-back) and those of the rounds before.
  here: Evidence[];
  before: Evidence[];
  // The board asks for it and it is short.
  required: boolean;
};

export type Delivery = {
  parts: DeliveryPart[];
  // Parts this round brought nothing to, with files from an earlier round.
  earlierOnly: DeliveryPart[];
  // Files no drawn module holds, this round's and the earlier ones'.
  loose: Evidence[];
  looseBefore: Evidence[];
  // The person's own files, in no part and in neither of the two above.
  yours: Evidence[];
};

// Pictures and recordings first (what a person judges), the code and the logs last.
const ORDER: Record<string, number> = {
  images: 0,
  recording: 0,
  diagram: 1,
  files: 2,
  log: 3,
  diff: 4,
};

// The files the person attached that stand in no part: theirs, said apart from what was delivered and
// in none of its counts, on the desk and the phone.
export function personsFiles(
  type: TypeView | undefined,
  evidence: readonly Evidence[],
): { yours: Evidence[]; delivered: Evidence[] } {
  const yours = leftovers(type, evidence).filter(({ actor }) => actor.kind === 'human');
  const ids = new Set(yours.map(({ id }) => id));
  return { yours, delivered: evidence.filter(({ id }) => !ids.has(id)) };
}

export function deliveryOf(o: {
  item: ItemView;
  type: TypeView | undefined;
  // After a send-back: only the files of the round under review count as «here».
  current?: ReadonlySet<number> | undefined;
  gaps?: EvidenceGaps | undefined;
}): Delivery {
  const { item, type, current, gaps } = o;
  const { yours, delivered } = personsFiles(type, item.evidence);
  const here = current ? delivered.filter(({ id }) => current.has(id)) : delivered;
  const before = current ? delivered.filter(({ id }) => !current.has(id)) : [];
  const parts: DeliveryPart[] = [];
  const earlierOnly: DeliveryPart[] = [];
  const { primary, sections } = detailBlocks(type, item.fields);
  const blocks = [...primary, ...(sections ?? []).flatMap((s) => s.blocks)];
  for (const block of blocks) {
    if (block.kind !== 'module') continue;
    const entry = block.entry;
    const mine = evidenceOf(here, entry);
    const earlier = evidenceOf(before, entry);
    const required = gaps?.required.some(({ ref }) => ref === entry.id) === true;
    if (gaps && mine.length + earlier.length === 0 && !required) continue;
    const part = {
      key: `${entry.id ?? entry.module}`,
      entry,
      title: moduleTitle(entry),
      here: mine,
      before: earlier,
      required,
    };
    if (earlier.length > 0 && mine.length === 0) earlierOnly.push(part);
    else parts.push(part);
  }
  parts.sort((a, b) => (ORDER[a.entry.module] ?? 2) - (ORDER[b.entry.module] ?? 2));
  return {
    parts,
    earlierOnly,
    loose: leftovers(type, here),
    looseBefore: leftovers(type, before),
    yours,
  };
}
