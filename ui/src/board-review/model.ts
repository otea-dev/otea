import type { PhoneBoard } from '../../../src/app/phone-board.ts';
import { changedLines } from '../../../src/core/board/lines.ts';
import { mentionText } from '../../../src/core/board/mentions.ts';
import type { BoardDefinition, Part, Step } from '../../../src/core/board/model.ts';
import { CHOICE_KINDS, DONE, partOf, stepById, usedRefs } from '../../../src/core/board/model.ts';
import { approvedBy, type Reason, routeSum } from '../../../src/core/board/phone-approval.ts';
import { type Change, changePlan, skippedReviews } from '../../../src/core/board/plan.ts';
import { saidValue } from '../board-studio/editor/sentences.ts';
import { effectLines } from '../board-studio/preview/publish.ts';
import { branchWord } from '../board-studio/seen.ts';
import { changeText, kindName, targetName } from '../board-studio/words.ts';
import { boardSpeech } from '../board-words.ts';
import { listOf, t } from '../i18n/i18n.ts';
import { changesSaid, type SaidLine, wholeSaid } from './lines.ts';

// What the phone says of a board an agent drafted, as data and words: the one-line sum, the steps
// with who does and approves each and what each asks for, what the phone does not draw (with its
// full text), the facts of a change, and what changed under the person while they read. The rules
// (when to acknowledge, the sums) are core's (phone-approval.ts); this words them.

// ---- the sum ----

const positions = (list: readonly number[]) => listOf(list.map(String));

// «3 pasos. Tú haces el 2 y apruebas el último.»: only what the steps say.
export function sumLine(def: BoardDefinition): string {
  const sum = routeSum(def);
  const steps = t('br.sum.steps', { count: sum.steps });
  if (sum.does.length === 0 && sum.approves.length === 0)
    return `${steps} ${t('br.sum.none')}${skipsLine(sum.skipped)}`;
  const parts: string[] = [];
  if (sum.does.length > 0) {
    if (sum.steps === 1) parts.push(t('br.sum.does.only'));
    else if (sum.does.length === sum.steps) parts.push(t('br.sum.does.all'));
    else if (sum.does.length === 1) parts.push(t('br.sum.does.one', { list: positions(sum.does) }));
    else parts.push(t('br.sum.does.many', { list: positions(sum.does) }));
  }
  if (sum.approves.length > 0) {
    if (sum.steps === 1) parts.push(t('br.sum.approves.only'));
    else if (sum.approves.length === sum.steps) parts.push(t('br.sum.approves.all'));
    else if (sum.lastOnly) parts.push(t('br.sum.approves.last'));
    else if (sum.approves.length === 1)
      parts.push(t('br.sum.approves.one', { list: positions(sum.approves) }));
    else parts.push(t('br.sum.approves.many', { list: positions(sum.approves) }));
  }
  return `${steps} ${t('br.sum.you', { parts: parts.join(t('br.sum.and')) })}${skipsLine(sum.skipped)}`;
}

// «Hay caminos que se saltan Revisión.»: only when a way or a lead really does.
const skipsLine = (steps: readonly string[]): string =>
  steps.length > 0 ? ` ${t('br.sum.skips', { steps: listOf(steps) })}` : '';

// «Pasa de 4 pasos a 3. Desde ahora apruebas Corregir y Dejarlo listo.»
export function changeSum(live: BoardDefinition, draft: BoardDefinition): string {
  const [before, after] = [live.steps.length, draft.steps.length];
  const first =
    before === after
      ? t('br.sum.change.stay', { after: t('br.n.steps', { count: after }) })
      : t('br.sum.change.moves', {
          before: String(before),
          after: t('br.n.steps', { count: after }),
        });
  const now = approvedBy(draft);
  const was = approvedBy(live);
  if (now.length === 0)
    return `${first} ${t(was.length === 0 ? 'br.sum.change.none' : 'br.sum.change.stop')}`;
  const same = now.length === was.length && now.every((name, i) => name === was[i]);
  const skips = skipsLine(routeSum(draft).skipped);
  return `${first} ${t(same ? 'br.sum.change.keep' : 'br.sum.change.now', { list: listOf(now) })}${skips}`;
}

// ---- the steps ----

export type Ask = { name: string; detail: string };

export type StepView = {
  n: number;
  id: string;
  name: string;
  doer: 'you' | 'any';
  reviewer: 'none' | 'you' | 'any';
  asks: Ask[];
  // The protected branches pushed while this step is done, and what the step waits for.
  notes: string[];
  // The ways that take an item past the next step (a lead, a way out), and the review they skip.
  routes: string[];
};

function reqWords(def: BoardDefinition, hand: Step['hand'][number]): string {
  const { req, when, fresh } = hand;
  const base =
    req === 'always'
      ? t('br.ask.always')
      : req === 'when' && when
        ? t('br.ask.when', {
            part: partOf(def, when.part)?.name ?? when.part,
            value: saidValue(def, when.part, when.value),
          })
        : t('br.ask.no');
  return fresh ? `${base} · ${t('br.ask.fresh')}` : base;
}

export function stepViews(def: BoardDefinition): StepView[] {
  return def.steps.map((step, index) => {
    const asks: Ask[] = step.hand.flatMap((hand): Ask[] => {
      const part = partOf(def, hand.ref);
      if (!part) return [];
      return [{ name: part.name, detail: `${kindName(part.kind)} · ${reqWords(def, hand)}` }];
    });
    for (const group of step.groups ?? [])
      asks.push({
        name: group.name,
        detail: t('br.ask.group', {
          min: group.min,
          parts: listOf(group.parts.map((ref) => partOf(def, ref)?.name ?? ref)),
        }),
      });
    if (step.note.req === 'always')
      asks.push({ name: t('br.ask.note'), detail: step.note.hint || t('br.ask.always') });
    const used = usedRefs(def);
    const notes = [
      // Only a branch the board really protects: a part nothing uses guards nothing.
      ...Object.values(def.parts).flatMap((part) =>
        used.has(part.id) && part.guard?.push.includes(step.id)
          ? [t('br.guard', { branch: part.guard.base ? branchWord(part.guard.base) : part.name })]
          : [],
      ),
      ...step.waits.map((wait) =>
        t(wait === 'parts' ? 'br.ask.waits.parts' : 'br.ask.waits.blockers'),
      ),
    ];
    return {
      n: index + 1,
      id: step.id,
      name: step.name,
      doer: step.doer,
      reviewer: step.reviewer,
      asks,
      notes,
      routes: routesOf(def, step),
    };
  });
}

// What a step's lead and ways do beyond the next step, and the review each goes past.
function past(def: BoardDefinition, skips: readonly string[]): string {
  if (skips.length === 0) return '';
  const yours = skips.every((name) => def.steps.find((s) => s.name === name)?.reviewer === 'you');
  return t(yours ? 'br.route.pastYou' : 'br.route.pastAny', { steps: listOf(skips) });
}

function routesOf(def: BoardDefinition, step: Step): string[] {
  const out: string[] = [];
  if (step.lead) {
    const part = partOf(def, step.lead.when.part);
    out.push(
      t('br.route.lead', {
        part: part?.name ?? step.lead.when.part,
        value: saidValue(def, step.lead.when.part, step.lead.when.value),
        to: targetName(def, step.lead.to),
      }) + past(def, skippedReviews(def, step.id, step.lead.to)),
    );
  }
  for (const way of step.ways) {
    const skips = skippedReviews(def, step.id, way);
    if (skips.length > 0)
      out.push(t('br.route.way', { to: targetName(def, way) }) + past(def, skips));
  }
  return out;
}

export function whoWord(who: 'you' | 'any' | 'none', otherAgent = false): string {
  if (who === 'you') return t('br.who.you');
  if (who === 'none') return t('br.who.nobody');
  return t(otherAgent ? 'br.who.other' : 'br.who.agent');
}

// ---- what the phone does not draw ----

export type Undrawn = {
  key: string;
  title: string;
  sub: string;
  // What it is, for the line that says what can be read as text.
  what: string;
  textTitle: string;
  text: string;
  // Said in lines of Otea's, each text in a box of its own, in place of one plain text.
  lines?: readonly SaidLine[];
};

const has = (...texts: string[]) => texts.some((text) => text.trim() !== '');

function instructionsText(def: BoardDefinition, only?: ReadonlySet<string>): Undrawn | null {
  const blocks: string[] = [];
  let withText = 0;
  def.steps.forEach((step, index) => {
    if (only && !only.has(step.id)) return;
    const said = (text: string) => mentionText(def, text);
    const [take, before, review] = [
      said(step.instructions.take),
      said(step.instructions.before),
      said(step.instructions.review),
    ];
    const head = t('br.text.stepOf', { n: index + 1, name: step.name });
    if (!has(take, before, review)) {
      if (step.doer === 'you') blocks.push(`${head}\n${t('br.text.noInstr')}`);
      return;
    }
    withText++;
    const lines = [head];
    if (has(take)) lines.push(t('br.text.take'), take.trim());
    if (has(before)) lines.push(t('br.text.before'), before.trim());
    if (has(review)) lines.push(t('br.text.review'), review.trim());
    blocks.push(lines.join('\n'));
  });
  if (withText === 0) return null;
  const text = blocks.join('\n\n');
  const names = def.steps.filter((s) => only?.has(s.id) && has(...Object.values(s.instructions)));
  return {
    key: 'instr',
    title: only
      ? t('br.not.instrChanged', { steps: listOf(names.map(({ name }) => name)) })
      : t('br.not.instr'),
    sub: only
      ? t('br.not.instrChangedSub', { chars: text.length })
      : t('br.not.instrSub', { count: withText, chars: text.length }),
    what: t('br.not.what.instr'),
    textTitle: only
      ? t('br.not.instrChanged', { steps: listOf(names.map(({ name }) => name)) })
      : t('br.not.instr'),
    text,
  };
}

function fieldsText(def: BoardDefinition): Undrawn | null {
  const parts = Object.values(def.parts);
  if (parts.length === 0) return null;
  const asked = new Map(def.form.map(({ ref, required }) => [ref, required]));
  const ordered = [
    ...def.form.flatMap(({ ref }) => (def.parts[ref] ? [def.parts[ref]] : [])),
    ...parts.filter((part) => !asked.has(part.id)),
  ];
  const lead =
    ordered.length === 0
      ? t('br.text.fieldsLead.none', { item: def.item, title: def.title })
      : ordered.length === 1
        ? t('br.text.fieldsLead.one', { item: def.item, title: def.title })
        : t('br.text.fieldsLead', { item: def.item, title: def.title, count: ordered.length });
  const lines = ordered.map((part) => {
    const kind =
      // Only a choice has choices: on a level they name nothing.
      CHOICE_KINDS.includes(part.kind as never) && part.options.length > 0
        ? `${kindName(part.kind)}: ${part.options.map(({ name }) => name).join(', ')}`
        : kindName(part.kind);
    const filledBy = def.steps.filter((step) => step.hand.some(({ ref }) => ref === part.id));
    const where = asked.has(part.id)
      ? t('br.text.asked')
      : def.anytime.includes(part.id)
        ? t('br.text.anytime')
        : filledBy.length > 0
          ? t('br.text.filledBy', { step: filledBy.map(({ name }) => name).join(', ') })
          : t('br.text.askedNot');
    return [part.name, kind, where].join(' · ');
  });
  const text = [lead, '', `${def.title} · ${t('br.text.asked')}`, ...lines].join('\n');
  return {
    key: 'fields',
    title: t('br.not.fields'),
    sub: t('br.not.fieldsSub', { count: ordered.length, chars: text.length }),
    what: t('br.not.what.fields'),
    textTitle: t('br.not.fields'),
    text,
  };
}

function aboutText(def: BoardDefinition): Undrawn | null {
  if (!has(def.about, def.idle)) return null;
  const blocks = [
    ...(has(def.about) ? [`${t('br.text.about')}\n${def.about.trim()}`] : []),
    ...(has(def.idle) ? [`${t('br.text.idle')}\n${def.idle.trim()}`] : []),
  ];
  const text = blocks.join('\n\n');
  return {
    key: 'texts',
    title: t('br.not.texts'),
    sub: t('br.not.textsSub', { chars: text.length }),
    what: t('br.not.what.texts'),
    textTitle: t('br.not.texts'),
    text,
  };
}

function settingsText(def: BoardDefinition): Undrawn | null {
  const lines: string[] = [t('br.text.set.item', { item: def.item })];
  if (def.cap.on) lines.push(t('br.text.set.cap', { n: def.cap.n }));
  lines.push(t(def.relay ? 'br.text.set.relay' : 'br.text.set.noRelay'));
  lines.push(t(def.drop.by === 'page' ? 'br.text.set.dropPage' : 'br.text.set.dropAny'));
  if (def.drop.motives.length > 0)
    lines.push(
      t('br.text.set.motives', { list: listOf(def.drop.motives.map(({ name }) => name)) }),
    );
  lines.push(t('br.text.set.list', { as: t(`br.text.set.as.${def.list.as}`) }));
  if (def.split && def.split.board !== 'same')
    lines.push(t('br.text.set.split', { board: def.split.board }));
  for (const part of Object.values(def.parts))
    if (part.guard)
      lines.push(
        t('br.text.set.guard', {
          part: part.name,
          steps: listOf(part.guard.push.map((id) => stepById(def, id)?.name ?? id)),
          base: part.guard.base ? branchWord(part.guard.base) : '—',
        }),
      );
  const text = lines.join('\n');
  return {
    key: 'settings',
    title: t('br.not.settings'),
    sub: t('br.not.settingsSub', { chars: text.length }),
    what: t('br.not.what.settings'),
    textTitle: t('br.not.settings'),
    text,
  };
}

// What the phone does not draw of a board, each with its full text. For a change, only what the
// change touches (the instructions of the steps that changed, the texts, the fields, the settings).
// Before them all, everything: each line that differs from the board in use, or the new board whole,
// so nothing is published that could not be read here.
export function undrawn(
  def: BoardDefinition,
  changes: readonly Change[] | null = null,
  live: BoardDefinition | null = null,
): Undrawn[] {
  const kinds = new Set(changes?.map(({ kind }) => kind));
  const touched = (...list: Change['kind'][]) => changes === null || list.some((k) => kinds.has(k));
  const changedSteps = new Set(
    changes?.flatMap((change) => (change.kind === 'step_instructions' ? [change.step] : [])),
  );
  return [
    allText(def, live),
    touched('step_instructions') ? instructionsText(def, changes ? changedSteps : undefined) : null,
    touched('form', 'part_added', 'part_renamed', 'options', 'option_renamed')
      ? fieldsText(def)
      : null,
    touched('board_instructions') ? aboutText(def) : null,
    touched(
      'cap',
      'relay',
      'drop_by',
      'motives',
      'list',
      'split',
      'guard',
      'item_renamed',
      'layout',
    )
      ? settingsText(def)
      : null,
  ].filter((row): row is Undrawn => row !== null);
}

function allText(def: BoardDefinition, live: BoardDefinition | null): Undrawn | null {
  const { count, lines } = live ? changesSaid(live, def) : wholeSaid(def);
  if (count === 0) return null;
  const title = t(live ? 'br.not.all' : 'br.not.whole');
  return {
    key: 'all',
    title,
    sub: t('br.not.allSub', { count }),
    what: t(live ? 'br.not.what.all' : 'br.not.what.whole'),
    textTitle: title,
    text: '',
    lines,
  };
}

// The rows of every board the publish takes, each told by its board when there are several.
export function undrawnOf(boards: readonly PhoneBoard[]): Undrawn[] {
  return boards.flatMap(({ id, name, definition, live, changes }) =>
    undrawn(definition, live ? changes : null, live).map((row) => ({
      ...row,
      key: `${id}-${row.key}`,
      ...(boards.length > 1
        ? { title: `${name} · ${row.title}`, textTitle: `${name} · ${row.textTitle}` }
        : {}),
    })),
  );
}

export function notShownWhat(rows: readonly Undrawn[]): string {
  return listOf([...new Set(rows.map(({ what }) => what))]);
}

// ---- the facts of a change ----

export type Fact = { text: string; why?: string; ids: string[] };
export type Approval = { step: string; role: 'approves' | 'does'; was: string; now: string };

export type ChangeFacts = {
  moved: Fact[];
  reopened: Fact[];
  needs: Fact[];
  // The sentences of what holds items in flight (a wait, a frozen branch).
  holds: Fact[];
  approvals: Approval[];
  removed: Array<{ name: string; doer: string; reviewer: string }>;
  // Every other change the plan lists, in its words, so nothing published is hidden.
  others: string[];
};

// The changes that have a place of their own on the page: they are not listed twice.
const OWN_PLACE: ReadonlySet<Change['kind']> = new Set([
  'step_doer',
  'step_reviewer',
  'step_removed',
  'step_instructions',
  'board_instructions',
  'form',
  'layout',
  'created',
]);

export function changeFacts(board: PhoneBoard): ChangeFacts {
  const { live, definition: draft, effects, changes } = board;
  const out: ChangeFacts = {
    moved: [],
    reopened: [],
    needs: [],
    holds: [],
    approvals: [],
    removed: [],
    others: [],
  };
  if (!live) return out;
  for (const move of effects.moves) {
    const to = targetName(draft, move.suggested);
    out.moved.push({
      text: t('br.facts.moved', { count: move.items.length, from: move.name, to }),
      why: t(move.suggested === DONE ? 'br.facts.movedWhyDone' : 'br.facts.movedWhy', {
        from: move.name,
      }),
      ids: move.items,
    });
  }
  for (const reopened of effects.reopened)
    out.reopened.push({
      text: t('br.facts.reopened', { count: reopened.items.length, step: reopened.name }),
      ids: reopened.items,
    });
  for (const need of effects.needs)
    out.needs.push({
      text: t('br.facts.needs', {
        count: need.items.length,
        step: need.name,
        parts: listOf(need.parts),
      }),
      ids: need.items,
    });
  for (const held of effects.waiting)
    out.holds.push({
      text: String(effectLines({ waiting: [held], frozen: [] }, null)[0] ?? ''),
      ids: held.items,
    });
  for (const frozen of effects.frozen)
    out.holds.push({
      text: String(effectLines({ waiting: [], frozen: [frozen] }, null)[0] ?? ''),
      ids: frozen.items,
    });
  for (const step of draft.steps) {
    const old = stepById(live, step.id);
    if (!old) continue;
    if (old.reviewer !== step.reviewer)
      out.approvals.push({
        step: step.name,
        role: 'approves',
        was: whoWord(old.reviewer, old.reviewer === 'any'),
        now: whoWord(step.reviewer, step.reviewer === 'any'),
      });
    if (old.doer !== step.doer)
      out.approvals.push({
        step: step.name,
        role: 'does',
        was: whoWord(old.doer),
        now: whoWord(step.doer),
      });
  }
  for (const old of live.steps)
    if (!stepById(draft, old.id))
      out.removed.push({
        name: old.name,
        doer: whoWord(old.doer),
        reviewer: whoWord(old.reviewer, old.reviewer === 'any'),
      });
  out.others = changes.filter(({ kind }) => !OWN_PLACE.has(kind)).map(changeText);
  return out;
}

// ---- why the computer ----

function reasonLine(reason: Reason): string {
  switch (reason.kind) {
    case 'change':
      return changeText(reason.change);
    case 'lines':
      return t('br.reason.lines', { count: reason.count });
    case 'items_move':
      return t('br.reason.moves', { count: reason.items, steps: listOf(reason.steps) });
    case 'needs':
      return t('br.reason.needs', {
        count: reason.items,
        steps: listOf(reason.steps),
        parts: listOf(reason.parts),
      });
    case 'waiting':
      return t('br.reason.waiting', { count: reason.items, steps: listOf(reason.steps) });
    case 'frozen':
      return t('br.reason.frozen', { count: reason.items, steps: listOf(reason.steps) });
    case 'new_guard':
      return t('br.reason.newGuard', { parts: listOf(reason.parts) });
    case 'new_skip':
      return reason.ways
        .map((way) =>
          t(way.lead ? 'br.reason.newLead' : 'br.reason.newWay', {
            step: way.step,
            to: way.to === DONE ? boardSpeech().done : way.to,
            skips: listOf(way.skips),
          }),
        )
        .join(' ');
  }
}

export function reasonLines(reasons: readonly Reason[]): string[] {
  return reasons.map(reasonLine);
}

// What the sheet says: each reason in plain words, one line each, and why the computer.
export function recommendation(reasons: readonly Reason[]): { lines: string[]; end: string } {
  return { lines: reasonLines(reasons), end: t('br.rec.end') };
}

// ---- what changed under the person ----

// What changed in the drafts since the one the person read, in the words of Publicar's plan: a line
// per change. Empty when the drafts say the same (it was only saved again).
export function sinceRead(read: readonly PhoneBoard[], latest: readonly PhoneBoard[]): string[] {
  const lines: string[] = [];
  for (const now of latest) {
    const was = read.find(({ id }) => id === now.id);
    if (!was) continue;
    const said = changePlan(was.definition, now.definition).map(changeText);
    // A difference the plan has no sentence for is still one: never «it says the same».
    const count = changedLines(was.definition, now.definition).length;
    lines.push(...(said.length === 0 && count > 0 ? [t('br.stale.lines', { count })] : said));
  }
  return lines;
}

// The stamps of a review, to tell whether the draft the person reads is still the draft.
export const stampsOf = (boards: readonly PhoneBoard[]): string =>
  boards.map(({ id, draftStamp }) => `${id}:${draftStamp}`).join('|');
