import { backWaysOf, isClosed, positionOf, stateOf } from './engine.ts';
import {
  type BoardDefinition,
  type Cap,
  CHOICE_KINDS,
  DONE,
  type Doer,
  DROPPED,
  type Drop,
  defaultWay,
  type Group,
  guardedBranch,
  isEvidence,
  type ListView,
  MOTIVE,
  type Part,
  type PartKind,
  partOf,
  type Requirement,
  type Reviewer,
  SAME,
  STEP,
  type Step,
  stepById,
  stepIndex,
  type Target,
  usedRefs,
  type Wait,
} from './model.ts';

// What publishing a draft changes, for the Publicar dialog: the changes in order (the UI words each
// kind), the items that need a choice (a removed step's items) and the effects on items in flight.
// The server applies the same functions in the publish transaction, so the dialog never promises
// what publishing does not do.

export type Change =
  | { kind: 'created'; board: string; steps: string[] }
  | { kind: 'board_renamed'; from: string; to: string }
  | { kind: 'item_renamed'; to: string }
  | { kind: 'step_added'; step: string; name: string; doer: Doer; reviewer: Reviewer }
  | { kind: 'step_renamed'; step: string; from: string; to: string }
  | { kind: 'step_doer'; step: string; name: string; doer: Doer }
  | { kind: 'step_reviewer'; step: string; name: string; reviewer: Reviewer }
  | {
      kind: 'hand_added' | 'hand_changed';
      step: string;
      name: string;
      part: string;
      partName: string;
      req: Requirement;
      fresh: boolean;
    }
  | { kind: 'hand_removed'; step: string; name: string; part: string; partName: string }
  // "At least N of" groups of evidence: `parts` are the names of what it picks from.
  | {
      kind: 'group_added' | 'group_changed';
      step: string;
      name: string;
      group: string;
      groupName: string;
      min: number;
      parts: string[];
    }
  | { kind: 'group_removed'; step: string; name: string; group: string; groupName: string }
  | { kind: 'step_instructions'; step: string; name: string }
  // The ways out of a step changed. `skips`: the steps someone reviews that a new way goes past.
  | { kind: 'step_ways'; step: string; name: string; skips: string[] }
  // While a part holds a value, the step leads straight to a later step or Hecho (`on`; off when the
  // lead was taken away). `skips`: the steps someone reviews that it goes past.
  | {
      kind: 'lead';
      step: string;
      name: string;
      on: boolean;
      to: string;
      part: string;
      value: string;
      skips: string[];
    }
  // `to`: the name of the step a send-back now lands on (the step itself for the same one).
  | { kind: 'step_back'; step: string; name: string; to: string }
  | { kind: 'step_removed'; step: string; name: string }
  | { kind: 'steps_reordered' }
  | { kind: 'part_renamed'; part: string; from: string; to: string }
  // A choice of a field is called another thing: agents and the person fill it by its name, so two
  // names swapped change what each item says (and where a lead or a requirement reads it).
  | { kind: 'option_renamed'; part: string; partName: string; from: string; to: string }
  | { kind: 'options'; part: string; partName: string; names: string[] }
  // «Qué va aquí», the line agents read, is another.
  | { kind: 'hint'; part: string; partName: string }
  | { kind: 'part_added'; part: string; name: string; evidence: boolean }
  | { kind: 'form'; names: string[] }
  | { kind: 'layout' }
  | { kind: 'board_instructions' }
  | { kind: 'cap'; cap: Cap }
  // The first step is skipped (or no longer) for items created with everything: `to` is where
  // they start then.
  | { kind: 'skip'; step: string; name: string; to: string; on: boolean }
  // The doer may (or no longer) take the item back to `to` (`you`: the person's own step, Devolver).
  | { kind: 'way_back'; step: string; name: string; to: string; you: boolean; on: boolean }
  | { kind: 'note'; step: string; name: string; on: boolean }
  // `board`: the name of the board the parts are on, when it waits for them.
  | { kind: 'waits'; step: string; name: string; waits: Wait[]; board?: string }
  | { kind: 'doer_drop'; step: string; name: string; on: boolean }
  // The protected branch: the names of the steps it is pushed in; `push: null` when unprotected.
  | { kind: 'guard'; part: string; partName: string; push: string[] | null; base?: string }
  // A start value: the raw value (a level key, yes or no, a choice id) and, for a choice, its name.
  | {
      kind: 'initial';
      part: string;
      partName: string;
      partKind: PartKind;
      value: string | null;
      valueName?: string;
    }
  // What each item divides into: a board's name (this board's own for parts of the same kind), or
  // null when it divides into nothing.
  | { kind: 'split'; board: string | null; always: boolean }
  | { kind: 'motives'; names: string[] }
  | { kind: 'drop_by'; by: Drop['by'] }
  | { kind: 'relay'; on: boolean }
  // `group`: a field's name, STEP or MOTIVE.
  | { kind: 'list'; as: ListView['as']; group?: string };

// How changePlan names the other boards a split leads to.
export type PlanContext = { boardName?: (id: string) => string | undefined };

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export function changePlan(
  live: BoardDefinition | null,
  draft: BoardDefinition,
  context: PlanContext = {},
): Change[] {
  if (!live) return [{ kind: 'created', board: draft.name, steps: draft.steps.map((s) => s.name) }];
  const out: Change[] = [];
  if (live.name !== draft.name)
    out.push({ kind: 'board_renamed', from: live.name, to: draft.name });
  if (live.item !== draft.item) out.push({ kind: 'item_renamed', to: draft.item });
  for (const step of draft.steps) {
    const old = live.steps.find(({ id }) => id === step.id);
    const { id, name } = step;
    if (!old) {
      out.push({ kind: 'step_added', step: id, name, doer: step.doer, reviewer: step.reviewer });
      continue;
    }
    if (old.name !== name) out.push({ kind: 'step_renamed', step: id, from: old.name, to: name });
    if (old.doer !== step.doer) out.push({ kind: 'step_doer', step: id, name, doer: step.doer });
    if (old.reviewer !== step.reviewer)
      out.push({ kind: 'step_reviewer', step: id, name, reviewer: step.reviewer });
    for (const hand of step.hand) {
      const part = partOf(draft, hand.ref);
      if (!part) continue;
      const before = old.hand.find(({ ref }) => ref === hand.ref);
      const base = { step: id, name, part: part.id, partName: part.name };
      if (!before) out.push({ kind: 'hand_added', ...base, req: hand.req, fresh: hand.fresh });
      else if (
        before.req !== hand.req ||
        before.fresh !== hand.fresh ||
        !same(before.when, hand.when)
      )
        out.push({ kind: 'hand_changed', ...base, req: hand.req, fresh: hand.fresh });
    }
    for (const before of old.hand) {
      if (step.hand.some(({ ref }) => ref === before.ref)) continue;
      const partName = partOf(live, before.ref)?.name ?? '';
      out.push({ kind: 'hand_removed', step: id, name, part: before.ref, partName });
    }
    out.push(...groupChanges(live, draft, old, step));
    if (!same(old.instructions, step.instructions))
      out.push({ kind: 'step_instructions', step: id, name });
    if (!same(forward(live, old.id), forward(draft, step.id))) {
      const added = forward(draft, step.id).filter((way) => !forward(live, old.id).includes(way));
      out.push({
        kind: 'step_ways',
        step: id,
        name,
        skips: unique(added.flatMap((way) => skippedReviews(draft, step.id, way))),
      });
    }
    if (!same(old.lead, step.lead)) {
      const lead = step.lead ?? old.lead;
      const side = step.lead ? draft : live;
      if (lead)
        out.push({
          kind: 'lead',
          step: id,
          name,
          on: step.lead !== undefined,
          to: targetLabel(side, lead.to),
          part: partOf(side, lead.when.part)?.name ?? lead.when.part,
          value: valueLabel(partOf(side, lead.when.part), lead.when.value),
          skips: step.lead ? skippedReviews(draft, step.id, step.lead.to) : [],
        });
    }
    if (old.back !== step.back) {
      const to = step.back === SAME ? name : (stepById(draft, step.back)?.name ?? name);
      out.push({ kind: 'step_back', step: id, name, to });
    }
  }
  for (const step of draft.steps) {
    if (stepById(live, step.id)) out.push(...laterStepChanges(live, draft, step.id, context));
  }
  for (const old of live.steps) {
    if (!draft.steps.some(({ id }) => id === old.id))
      out.push({ kind: 'step_removed', step: old.id, name: old.name });
  }
  const kept = (from: BoardDefinition, other: BoardDefinition) =>
    from.steps.filter(({ id }) => other.steps.some((s) => s.id === id)).map(({ id }) => id);
  if (!same(kept(live, draft), kept(draft, live))) out.push({ kind: 'steps_reordered' });

  const used = usedRefs(draft);
  const handed = new Set(draft.steps.flatMap(({ hand }) => hand.map(({ ref }) => ref)));
  for (const part of Object.values(draft.parts)) {
    if (!used.has(part.id)) continue;
    const old = live.parts[part.id];
    if (old && old.name !== part.name)
      out.push({ kind: 'part_renamed', part: part.id, from: old.name, to: part.name });
    if (!old && !handed.has(part.id))
      out.push({ kind: 'part_added', part: part.id, name: part.name, evidence: isEvidence(part) });
  }
  if (!same(live.form, draft.form) || live.title !== draft.title) {
    const names = [draft.title, ...draft.form.map(({ ref }) => partOf(draft, ref)?.name ?? '')];
    out.push({ kind: 'form', names: names.filter(Boolean) });
  }
  if (!same(live.layout, draft.layout) || !same(live.row, draft.row)) out.push({ kind: 'layout' });
  if (live.about !== draft.about || live.idle !== draft.idle)
    out.push({ kind: 'board_instructions' });
  if (!same(live.cap, draft.cap)) out.push({ kind: 'cap', cap: draft.cap });
  out.push(...laterBoardChanges(live, draft, context));
  return out;
}

// What changed in a step's "at least N of" groups, by group id: added, changed (its name, its
// minimum or what it picks from) and removed.
function groupChanges(
  live: BoardDefinition,
  draft: BoardDefinition,
  old: Step,
  step: Step,
): Change[] {
  const out: Change[] = [];
  const names = (def: BoardDefinition, group: Group) =>
    group.parts.map((ref) => partOf(def, ref)?.name ?? ref);
  for (const group of step.groups ?? []) {
    const before = old.groups?.find(({ id }) => id === group.id);
    const base = {
      step: step.id,
      name: step.name,
      group: group.id,
      groupName: group.name,
      min: group.min,
      parts: names(draft, group),
    };
    if (!before) out.push({ kind: 'group_added', ...base });
    else if (
      before.name !== group.name ||
      before.min !== group.min ||
      !same(before.parts, group.parts)
    )
      out.push({ kind: 'group_changed', ...base });
  }
  for (const before of old.groups ?? []) {
    if (!step.groups?.some(({ id }) => id === before.id))
      out.push({
        kind: 'group_removed',
        step: step.id,
        name: step.name,
        group: before.id,
        groupName: before.name,
      });
  }
  return out;
}

// Whether a group asks more than it did: a new one, a higher minimum, or fewer parts to pick from.
function stricter(before: Group | undefined, group: Group): boolean {
  if (!before) return true;
  return group.min > before.min || before.parts.some((ref) => !group.parts.includes(ref));
}

function laterBoardChanges(
  live: BoardDefinition,
  draft: BoardDefinition,
  context: PlanContext,
): Change[] {
  const out: Change[] = [];
  const used = usedRefs(draft);
  const wasUsed = usedRefs(live);
  // A branch that stops being protected without the draft using its part any more (the part removed,
  // or left in the board's parts that no handoff or form uses): the protection is gone all the same.
  for (const part of Object.values(live.parts)) {
    if (!part.guard || !wasUsed.has(part.id)) continue;
    if (used.has(part.id) && draft.parts[part.id]) continue;
    out.push({ kind: 'guard', part: part.id, partName: part.name, push: null });
  }
  for (const part of Object.values(draft.parts)) {
    if (!used.has(part.id)) continue;
    // A part the live board did not use was no field of it, and guarded nothing.
    const old = wasUsed.has(part.id) ? live.parts[part.id] : undefined;
    if (old) {
      const about = { part: part.id, partName: part.name };
      for (const { id, name } of part.options) {
        const from = old.options.find((option) => option.id === id)?.name;
        if (from !== undefined && from !== name)
          out.push({ kind: 'option_renamed', ...about, from, to: name });
      }
      const ids = (options: typeof part.options) => options.map(({ id }) => id);
      if (!same(ids(old.options), ids(part.options)))
        out.push({ kind: 'options', ...about, names: part.options.map(({ name }) => name) });
      if (old.hint !== part.hint) out.push({ kind: 'hint', ...about });
    }
    const pushNames = (def: BoardDefinition, guard: typeof part.guard) =>
      guard ? guard.push.flatMap((s) => stepById(def, s)?.name ?? []) : null;
    const now = pushNames(draft, part.guard);
    // The steps it is pushed in are told apart by id, so renaming one is no change of the guard.
    const movedPush = !same(old?.guard?.push ?? null, part.guard?.push ?? null);
    const moved = (key: 'repo' | 'base' | 'commit') => !same(old?.guard?.[key], part.guard?.[key]);
    if (movedPush || moved('repo') || moved('base') || moved('commit'))
      out.push({
        kind: 'guard',
        part: part.id,
        partName: part.name,
        push: now,
        ...(part.guard?.base === undefined ? {} : { base: part.guard.base }),
      });
    if ((old?.initial ?? null) !== (part.initial ?? null)) {
      // Only a choice has choices (valueLabel): a level's stray option names no start value.
      const choice = CHOICE_KINDS.includes(part.kind as never)
        ? part.options.find(({ id }) => id === part.initial)
        : undefined;
      out.push({
        kind: 'initial',
        part: part.id,
        partName: part.name,
        partKind: part.kind,
        value: part.initial ?? null,
        ...(choice ? { valueName: choice.name } : {}),
      });
    }
  }
  if (!same(live.split, draft.split))
    out.push({
      kind: 'split',
      board: splitName(draft, context),
      always: draft.split?.always ?? false,
    });
  const motiveNames = (def: BoardDefinition) => def.drop.motives.map(({ name }) => name);
  if (!same(motiveNames(live), motiveNames(draft)))
    out.push({ kind: 'motives', names: motiveNames(draft) });
  if (live.drop.by !== draft.drop.by) out.push({ kind: 'drop_by', by: draft.drop.by });
  if (live.relay !== draft.relay) out.push({ kind: 'relay', on: draft.relay });
  if (!same(live.list, draft.list)) {
    const group = draft.list.group;
    const named =
      group === undefined || group === STEP || group === MOTIVE
        ? group
        : (partOf(draft, group)?.name ?? group);
    out.push({ kind: 'list', as: draft.list.as, ...(named === undefined ? {} : { group: named }) });
  }
  return out;
}

const unique = (list: readonly string[]) => [...new Set(list)];

// The name a target is told by: the step's name, or Hecho's id as it is.
function targetLabel(def: BoardDefinition, target: Target): string {
  return target === DONE ? DONE : (stepById(def, target)?.name ?? target);
}

// A value of a field as its name says it: a choice's name, else the value as it is.
function valueLabel(part: Part | undefined, value: string): string {
  // Only a choice has choices: on a level or a yes or no, the options a draft may carry name nothing.
  if (!part || !CHOICE_KINDS.includes(part.kind as never)) return value;
  return part.options.find(({ id }) => id === value)?.name ?? value;
}

// The steps someone reviews that going from `stepId` straight to `target` goes past: every step
// strictly between them (all the steps after it, for Hecho) that a person or an agent reviews.
export function skippedReviews(def: BoardDefinition, stepId: string, target: Target): string[] {
  const from = stepIndex(def, stepId);
  if (from < 0) return [];
  const to = target === DONE ? def.steps.length : stepIndex(def, target);
  if (to < 0 || to <= from + 1) return [];
  return def.steps
    .slice(from + 1, to)
    .filter((step) => step.reviewer !== 'none')
    .map(({ name }) => name);
}

// Every way a draft sends an item past a step someone reviews: a forward way that is not the next
// step, or a lead, each with the names of the steps it skips (a new board's tick reads it).
export function skippingWays(
  def: BoardDefinition,
): Array<{ step: string; to: string; skips: string[]; lead: boolean }> {
  return def.steps.flatMap((step) => {
    const ways = forward(def, step.id).filter((way) => way !== defaultWay(def, step.id));
    const targets = [
      ...ways.map((to) => ({ to, lead: false })),
      ...(step.lead ? [{ to: step.lead.to, lead: true }] : []),
    ];
    return targets.flatMap(({ to, lead }) => {
      const skips = skippedReviews(def, step.id, to);
      return skips.length > 0 ? [{ step: step.name, to: targetLabel(def, to), skips, lead }] : [];
    });
  });
}

// The forward alternatives of a step, which step_ways reports (ways back are their own change).
function forward(def: BoardDefinition, stepId: string): string[] {
  const index = stepIndex(def, stepId);
  return (stepById(def, stepId)?.ways ?? []).filter(
    (way) => way === DONE || stepIndex(def, way) > index,
  );
}

// The name of the board a definition's items divide into, or null.
function splitName(def: BoardDefinition, context: PlanContext): string | null {
  const split = def.split;
  if (split === undefined) return null;
  if (split.board === SAME) return def.name;
  return context.boardName?.(split.board) ?? split.board;
}

function laterStepChanges(
  live: BoardDefinition,
  draft: BoardDefinition,
  id: string,
  context: PlanContext,
): Change[] {
  const out: Change[] = [];
  const old = stepById(live, id);
  const step = stepById(draft, id);
  if (!old || !step) return out;
  const { name } = step;
  const skips = (def: BoardDefinition, s: typeof step) =>
    def.steps[0]?.id === s.id && s.skipWhenReady && s.reviewer === 'none';
  if (skips(live, old) !== skips(draft, step)) {
    const to = defaultWay(draft, id);
    out.push({
      kind: 'skip',
      step: id,
      name,
      to: stepById(draft, to)?.name ?? to,
      on: skips(draft, step),
    });
  }
  const before = backWaysOf(live, id);
  const after = backWaysOf(draft, id);
  const you = step.doer === 'you';
  for (const to of after.filter((target) => !before.includes(target)))
    out.push({
      kind: 'way_back',
      step: id,
      name,
      to: stepById(draft, to)?.name ?? to,
      you,
      on: true,
    });
  for (const to of before.filter((target) => !after.includes(target)))
    out.push({
      kind: 'way_back',
      step: id,
      name,
      to: stepById(live, to)?.name ?? to,
      you,
      on: false,
    });
  if (old.note.req !== step.note.req)
    out.push({ kind: 'note', step: id, name, on: step.note.req === 'always' });
  if (!same(old.waits, step.waits)) {
    const board = step.waits.includes('parts') ? splitName(draft, context) : null;
    out.push({ kind: 'waits', step: id, name, waits: step.waits, ...(board ? { board } : {}) });
  }
  if (old.doerMayDrop !== step.doerMayDrop)
    out.push({ kind: 'doer_drop', step: id, name, on: step.doerMayDrop });
  return out;
}

// `openParts` and `openBlockers`: how many of the item's parts are open, and how many open items
// block it (for the effects of a new wait); left out, none.
export type ItemState = { id: string; state: string; openParts?: number; openBlockers?: number };

export type ItemEffects = {
  // Items in steps the draft removes: where they go needs a choice; `suggested` is the next step
  // that stays, or Hecho.
  moves: { step: string; name: string; items: string[]; suggested: Target }[];
  // Items being worked on in a step whose handoff now requires more.
  needs: { step: string; name: string; items: string[]; parts: string[] }[];
  // Items waiting in a review the draft no longer has: they go back to work in the same step.
  reopened: { step: string; name: string; items: string[] }[];
  // Items being worked on in a step that now waits, whose parts or blockers are still open: they
  // cannot be handed off until those finish.
  waiting: { step: string; name: string; wait: Wait; items: string[] }[];
  // Items in the review of a step the protected branch is now pushed in: their branch is frozen.
  frozen: { step: string; name: string; items: string[] }[];
};

function suggestion(live: BoardDefinition, draft: BoardDefinition, stepId: string): Target {
  const index = live.steps.findIndex(({ id }) => id === stepId);
  const next = live.steps.slice(index + 1).find(({ id }) => draft.steps.some((s) => s.id === id));
  return next?.id ?? DONE;
}

// Whether the draft still has the phase an open item stands in.
function phaseSurvives(draft: BoardDefinition, stepId: string, phase: string): boolean {
  const step = draft.steps.find(({ id }) => id === stepId);
  if (!step) return false;
  if (phase === 'review') return step.reviewer !== 'none';
  return true;
}

export function itemEffects(
  live: BoardDefinition,
  draft: BoardDefinition,
  items: readonly ItemState[],
): ItemEffects {
  const out: ItemEffects = { moves: [], needs: [], reopened: [], waiting: [], frozen: [] };
  const open = items.flatMap((item) => {
    const at = positionOf(item.state);
    return isClosed(at) ? [] : [{ ...item, step: at.step, phase: at.phase }];
  });
  const wasPushed = new Set(guardedBranch(live)?.guard.push ?? []);
  for (const stepId of guardedBranch(draft)?.guard.push ?? []) {
    const step = stepById(draft, stepId);
    if (!step || wasPushed.has(stepId)) continue;
    const here = open.filter((item) => item.step === stepId && item.phase !== 'doing');
    if (here.length > 0)
      out.frozen.push({ step: stepId, name: step.name, items: here.map(({ id }) => id) });
  }
  for (const step of draft.steps) {
    const old = stepById(live, step.id);
    for (const wait of step.waits) {
      if (old?.waits.includes(wait)) continue;
      const count = (item: ItemState) => (wait === 'parts' ? item.openParts : item.openBlockers);
      const held = open.filter(
        (item) => item.step === step.id && item.phase === 'doing' && (count(item) ?? 0) > 0,
      );
      if (held.length > 0)
        out.waiting.push({ step: step.id, name: step.name, wait, items: held.map(({ id }) => id) });
    }
  }
  for (const old of live.steps) {
    const here = open.filter(({ step }) => step === old.id);
    const step = draft.steps.find(({ id }) => id === old.id);
    if (!step) {
      if (here.length > 0)
        out.moves.push({
          step: old.id,
          name: old.name,
          items: here.map(({ id }) => id),
          suggested: suggestion(live, draft, old.id),
        });
      continue;
    }
    const doing = here.filter(({ phase }) => phase === 'doing').map(({ id }) => id);
    const required = (list: typeof step.hand) =>
      new Set(list.filter(({ req }) => req === 'always').map(({ ref }) => ref));
    const before = required(old.hand);
    const added = [...required(step.hand)].filter((ref) => !before.has(ref));
    // A new or stricter group is one more thing the handoff needs, named by the group.
    const groups = (step.groups ?? []).filter((group) =>
      stricter(
        old.groups?.find(({ id }) => id === group.id),
        group,
      ),
    );
    if (doing.length > 0 && (added.length > 0 || groups.length > 0))
      out.needs.push({
        step: step.id,
        name: step.name,
        items: doing,
        parts: [
          ...added.map((ref) => partOf(draft, ref)?.name ?? ''),
          ...groups.map(({ name }) => name),
        ],
      });
    const lost = here.filter(({ phase }) => !phaseSurvives(draft, step.id, phase));
    if (lost.length > 0)
      out.reopened.push({ step: step.id, name: step.name, items: lost.map(({ id }) => id) });
  }
  return out;
}

export type ItemMove = { id: string; from: string; to: string };

// The state changes publishing makes to open items: those of removed steps go where `moves` says
// (or to the suggestion), and reviews the draft no longer has go back to work in their step.
export function itemMoves(
  live: BoardDefinition,
  draft: BoardDefinition,
  items: readonly ItemState[],
  moves: Readonly<Record<string, Target>>,
): { ok: true; moves: ItemMove[] } | { ok: false; step: string } {
  const out: ItemMove[] = [];
  const motives = new Set(draft.drop.motives.map(({ id }) => id));
  for (const item of items) {
    const at = positionOf(item.state);
    // A discard whose motive the draft no longer has reads as plain Descartado.
    if (isClosed(at)) {
      if (at.motive !== undefined && !motives.has(at.motive))
        out.push({ id: item.id, from: item.state, to: DROPPED });
      continue;
    }
    const kept = draft.steps.some(({ id }) => id === at.step);
    if (!kept) {
      if (!live.steps.some(({ id }) => id === at.step)) continue;
      const target = moves[at.step] ?? suggestion(live, draft, at.step);
      if (target !== DONE && !draft.steps.some(({ id }) => id === target))
        return { ok: false, step: at.step };
      const to = target === DONE ? DONE : stateOf({ step: target, phase: 'doing' });
      out.push({ id: item.id, from: item.state, to });
      continue;
    }
    if (!phaseSurvives(draft, at.step, at.phase))
      out.push({ id: item.id, from: item.state, to: stateOf({ step: at.step, phase: 'doing' }) });
  }
  return { ok: true, moves: out };
}
