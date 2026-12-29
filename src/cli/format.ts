import type { Item, ItemView } from '../app/items.ts';
import type { ValidationReport } from '../app/validate.ts';
import { anchorOf } from '../core/board/notes.ts';
import { decisionLines, unreadClause, unreadHowOf } from '../core/board/questions.ts';
import { moreDays } from '../core/disk.ts';
import type { Actor } from '../core/item.ts';
import type { Lease } from '../core/lease.ts';
import { markLines } from '../core/marks.ts';
import type { Layout } from '../core/modules.ts';
import { noteWhere } from '../core/note-place.ts';
import { type EvidenceModuleEntry, groupEvidence } from '../core/placement.ts';
import { DEFAULT_TYPE } from '../core/preset.ts';
import { describeRelation, type Relation, type RelationView } from '../core/relations.ts';
import { isSurface, type Surface } from '../core/surface.ts';
import { timeText } from '../core/time.ts';
import type { EvidenceRecord } from '../store/queries.ts';
import type { GitHookStatus } from './hooks.ts';

type Event = ItemView['events'][number];

export function columns(rows: readonly (readonly string[])[]): string {
  const widths: number[] = [];
  for (const row of rows) {
    row.forEach((cell, index) => {
      widths[index] = Math.max(widths[index] ?? 0, cell.length);
    });
  }
  return rows
    .map((row) =>
      row
        .map((cell, index) => cell.padEnd(widths[index] ?? 0))
        .join('  ')
        .trimEnd(),
    )
    .join('\n');
}

export function indent(text: string): string {
  return text.replace(/^/gm, '  ');
}

function actorLabel(actor: Actor): string {
  return `${actor.kind}:${actor.name}`;
}

export function leaseLabel({ holder, expiresAt }: Lease): string {
  return `held by ${holder} until ${timeText(expiresAt)}`;
}

// What the holder said of its long step, in its own words and under its name.
export function noticeLabel(
  holder: string,
  notice: { doing: string; at: string; until: string },
): string {
  const minutes = Math.round((Date.parse(notice.until) - Date.parse(notice.at)) / 60_000);
  return `${holder} says: "${notice.doing}", since ${timeText(notice.at)}, for about ${minutes} min`;
}

// What is known of a holder that gave no sign for a while though its session runs (`item.quiet`):
// since when, and that the session says nothing of whether it works. Never «working» alone.
export function quietLabel(holder: string, quiet: { since: string; session: string }): string {
  const session = quiet.session === 'open' ? 'its session is open' : 'its session is not known';
  return `${holder} has given no sign since ${timeText(quiet.since)}; ${session}, which says nothing of whether it works. It is not stuck: a long step with no command is normal`;
}

// Whether the text names an item's type. Commands know whether its preset has several types; left
// to itself, the text leaves out only the implicit type, which every item of a preset without types
// has.
export type Typed = (item: Item) => boolean;

const notImplicit: Typed = (item) => item.type !== DEFAULT_TYPE;

function itemRow(item: Item, withType: boolean): string[] {
  const lease = item.lease
    ? `${leaseLabel(item.lease)}${item.quiet ? `, no sign since ${timeText(item.quiet.since)}` : ''}`
    : '';
  const type = withType ? [item.type] : [];
  return [item.id, ...type, item.state, item.turn, item.title, lease];
}

export function formatItem(item: Item, typed: Typed = notImplicit): string {
  return columns([itemRow(item, typed(item))]);
}

// order: the person's order (app/priority.ts), said beside each item it places: "on top 1" for
// what they put on top, "order 2" for the order they fixed on the Matrix. otea next takes them so.
export function formatItems(
  items: readonly Item[],
  typed: Typed = notImplicit,
  order: ReadonlyMap<string, { pin?: number; rank?: number }> = new Map(),
  // Columns padded for a person's eyes; else two spaces between what each row says.
  aligned = true,
): string {
  if (items.length === 0) return 'No items.';
  const withType = items.some(typed);
  const placed = items.some(({ id }) => orderLabel(order.get(id)) !== '');
  const rows = items.map((item) => {
    const [id = '', ...rest] = itemRow(item, withType);
    const title = rest.splice(withType ? 3 : 2);
    return placed
      ? [id, ...rest, orderLabel(order.get(item.id)), ...title]
      : [id, ...rest, ...title];
  });
  return aligned ? columns(rows) : rows.map((row) => row.filter(Boolean).join('  ')).join('\n');
}

function orderLabel(priority: { pin?: number; rank?: number } | undefined): string {
  if (priority?.pin !== undefined) return `on top ${priority.pin}`;
  if (priority?.rank !== undefined) return `order ${priority.rank}`;
  return '';
}

// The fields as one JSON object line, for a model that parses them (over MCP) rather than reads
// `name: value` lines.
function fieldsJson(fields: Record<string, unknown>): string[] {
  return Object.keys(fields).length > 0 ? ['', `fields: ${JSON.stringify(fields)}`] : [];
}

function fieldLines(
  fields: Record<string, unknown>,
  origins: ReadonlyMap<string, string>,
): string[] {
  const lines = Object.entries(fields).map(([name, value]) => {
    const text = typeof value === 'string' ? value : JSON.stringify(value);
    const from = origins.get(name);
    const label = from === undefined ? name : `${name} (from ${from})`;
    return text.includes('\n') ? `${label}:\n${indent(text)}` : `${label}: ${text}`;
  });
  return lines.length > 0 ? ['', ...lines] : [];
}

function quote(value: unknown): string {
  if (typeof value !== 'string') return '(none)';
  const text = JSON.stringify(value);
  return text.length > 42 ? `${text.slice(0, 40)}…"` : text;
}

function describeChanges(changes: unknown): string {
  const entries = Object.entries(
    (changes ?? {}) as Record<string, { from?: unknown; to?: unknown }>,
  );
  return entries
    .map(([name, { from, to }]) => `${name}: ${quote(from)} -> ${quote(to)}`)
    .join('; ');
}

// A decision relayed from conversation names the agent that relayed it and what the human said.
function relayNote({ via, quote }: Event['data']): string {
  if (typeof via !== 'string') return '';
  const said = typeof quote === 'string' ? `, quoting ${JSON.stringify(quote)}` : '';
  return `, relayed by ${via}${said}`;
}

const SURFACE_WORDS: Record<Surface, string> = {
  desk: 'on the desk',
  phone: 'from the phone',
  api: 'by a direct API call, not from the desk or the phone',
};

// Where a move the person made came from (core/surface.ts); a relayed one names its agent instead.
function surfaceNote({ type, actor, data }: Event): string {
  const { surface, via } = data;
  if (type !== 'transitioned' || actor.kind !== 'human' || via !== undefined) return '';
  return isSurface(surface) ? `, ${SURFACE_WORDS[surface]}` : '';
}

function describeEvent(event: Event): string {
  return `${describeAction(event)}${relayNote(event.data)}${surfaceNote(event)}`;
}

// Why a lease ended: its holder let it go, a move handed it off, or the person put a stuck item
// back in the queue of its step or left it for another agent (from Atasco, in the UI).
function releaseCause(data: Event['data']): string {
  if (data.cause === 'handoff') return 'handed off';
  if (data.cause === 'restart') return 'back in the queue';
  if (data.cause === 'reassign') return `left for ${String(data.next)}`;
  if (data.cause === 'later') return 'set aside for later';
  if (data.cause === 'answer_unread')
    return `Otea gave it back to the queue after the person's answer: ${unreadClause(unreadHowOf(data), 'its asker', 'it')}`;
  return 'released';
}

// Why a set-aside lifted (app/set-aside.ts): what the item waited for closed, or the person acted.
function liftCause(data: Event['data']): string {
  const after = typeof data.after === 'string' ? ` with ${data.after}` : '';
  if (data.cause === 'parts') return `its parts closed${after}`;
  if (data.cause === 'blockers') return `what blocked it closed${after}`;
  if (data.cause === 'note') return `the person left note ${String(data.note)}`;
  if (data.cause === 'answer') return 'the person answered';
  if (data.cause === 'order') return 'the person picked it in the order';
  if (data.cause === 'pin') return 'the person put it on top';
  return 'the person took it up again';
}

function describeAction({ type, data }: Event): string {
  if (type === 'created') return String(data.state);
  if (type === 'transitioned') {
    const reason = data.reason === undefined ? '' : ` (${String(data.reason)})`;
    return `${String(data.from)} -> ${String(data.to)}${reason}`;
  }
  if (type === 'updated') return describeChanges(data.changes);
  if (type === 'claimed') {
    const previous =
      data.previous === undefined ? '' : `, taken over from ${String(data.previous)}`;
    return `${String(data.holder)} until ${timeText(String(data.expiresAt))}${previous}`;
  }
  if (type === 'released') return `${String(data.holder)} (${releaseCause(data)})`;
  if (type === 'set_aside_lifted') return `${String(data.by)}'s set-aside (${liftCause(data)})`;
  if (type === 'waiting_on') return `the person marked it as waiting on ${String(data.who)}`;
  if (type === 'waiting_on_cleared') return `the person took it back from ${String(data.who)}`;
  if (type === 'relation_added' || type === 'relation_removed') {
    return describeRelation(data as Relation);
  }
  if (type === 'handoff_amended') return JSON.stringify(String(data.note ?? ''));
  if (type === 'progress') return `progress note: ${JSON.stringify(String(data.text ?? ''))}`;
  if (type === 'note_withdrawn') return `note ${String(data.note)}`;
  if (type === 'note_left' || type === 'note_answered' || type === 'note_edited') {
    const anchor = anchorOf(data.anchor);
    const where = anchor ? ` (${noteWhere(anchor)})` : '';
    const words = String(data.text ?? '');
    // A change proposed on a diagram may carry no words: its place says it.
    const quote = words === '' && anchor ? '' : ` ${JSON.stringify(words)}`;
    return `note ${String(data.note)}:${quote}${where}`;
  }
  if (type === 'option_chosen') {
    const comment = typeof data.comment === 'string' ? `: ${JSON.stringify(data.comment)}` : '';
    return `chose ${String(data.option)} · ${String(data.name)}${comment}`;
  }
  if (type === 'evidence_waived') {
    const reason = typeof data.reason === 'string' ? `: ${JSON.stringify(data.reason)}` : '';
    return `waived ${String(data.name)}${reason}`;
  }
  if (type === 'question_asked' || type === 'question_answered')
    return `question ${String(data.question)}: ${JSON.stringify(String(data.text ?? ''))}`;
  if (type === 'point_unproved')
    return `${JSON.stringify(String(data.point))} in ${String(data.part)} is left without proof: ${String(data.file)} was changed, and the new file does not show it (tick it again)`;
  if (type === 'point_proved') {
    const file = String(data.file);
    const proof =
      data.kind === 'log'
        ? `${file} line ${String(data.line)}`
        : data.kind === 'test'
          ? `the test ${JSON.stringify(String(data.test))} of ${file} (passes)`
          : `${file} (#${String(data.evidence)})`;
    return `proved ${JSON.stringify(String(data.point))} in ${String(data.part)} with ${proof}`;
  }
  if (type === 'evidence_added') {
    const caption = typeof data.caption === 'string' ? ` (${JSON.stringify(data.caption)})` : '';
    const { evidenceId, role, kind, filename } = data;
    const into = typeof data.module === 'string' ? ` in ${data.module}` : '';
    return `#${String(evidenceId)} ${String(role)} ${String(kind)} ${String(filename)}${into}${caption}`;
  }
  if (type === 'evidence_computed')
    return `#${String(data.evidenceId)} ${String(data.filename)}: Otea computed the same diff (git diff ${String(data.range)} of ${String(data.branch)})`;
  if (type === 'evidence_detached') {
    const from = typeof data.module === 'string' ? ` from ${data.module}` : '';
    return `#${String(data.evidenceId)} ${String(data.filename)}${from}`;
  }
  return JSON.stringify(data);
}

// Who an event was by. What an agent relayed as the person's word is the agent's to answer for: it
// reads `relay:<agent>`, never as the person's own (`human:human`), since Otea cannot check it.
function eventActor(event: Event): string {
  const { via } = event.data;
  return event.actor.kind === 'human' && typeof via === 'string'
    ? `relay:${via}`
    : actorLabel(event.actor);
}

function eventRow(event: Event): string[] {
  return [timeText(event.at), eventActor(event), event.type, describeEvent(event)];
}

// Whether Next: already printed these words as `lead"words"`, line for line.
function saidAbove(next: string, lead: string, words: string): boolean {
  if (words.trim() === '') return false;
  const flat = (text: string) => text.split(/\r?\n/).map((line) => line.trimStart());
  return flat(next)
    .join('\n')
    .includes(`${lead}"${flat(words.trim()).join('\n')}"`);
}

// What Next: printed whole of a move or a note, said in place of its words: the move's reason (the
// send-back, approval or reopening the step began with) on its latest event, and a note of this
// round. Undefined for anything it did not print.
function aboveLines(events: readonly Event[], next: string): Map<Event, string> {
  const out = new Map<Event, string>();
  const moves = [
    ['Sent back to you: ', 'sent back: above'],
    ['Reopened: ', 'reopened: above'],
    ['Approved with a note: ', 'note: above'],
  ] as const;
  for (const [lead, said] of moves) {
    const move = events.findLast(
      ({ type, data }) =>
        type === 'transitioned' &&
        typeof data.reason === 'string' &&
        saidAbove(next, lead, data.reason),
    );
    if (move) {
      const { data } = move;
      out.set(
        move,
        `${String(data.from)} -> ${String(data.to)} (${said})${relayNote(data)}${surfaceNote(move)}`,
      );
    }
  }
  for (const event of events) {
    if (event.type !== 'note_left') continue;
    const note = String(event.data.note);
    // The note's line in the notes block: its number, where it is when it says, then its words.
    const line = next
      .split('\n')
      .find((each) => each.trimStart().startsWith(`${note} · `) && each.includes('"'));
    if (line === undefined) continue;
    const lead = line.trimStart().slice(0, line.trimStart().indexOf('"'));
    if (saidAbove(next, lead, String(event.data.text ?? '')))
      out.set(event, `note ${note} (above)${relayNote(event.data)}`);
  }
  return out;
}

// show's table of events: the date once a day, and without the lines that say what another line of
// the same answer says: a lease a handoff ended, a claim before the latest (never one that took the
// item over from another agent or was relayed), and words Next: printed whole. otea events keeps all.
function showEvents(events: readonly Event[], next: string, last = events.length): string[] {
  const claimed = events.findLast(({ type }) => type === 'claimed');
  const above = aboveLines(events, next);
  const kept = events.filter(({ type, actor, data }, index) => {
    if (type === 'released')
      return !(data.cause === 'handoff' && actor.kind === 'agent' && actor.name === data.holder);
    if (type === 'claimed')
      return (
        events[index] === claimed || data.previous !== undefined || typeof data.via === 'string'
      );
    return true;
  });
  const rows = kept.slice(-last).map((event) => {
    const [at = '', actor = '', type = '', said = ''] = eventRow(event);
    return { day: at.slice(0, 10), cells: [at.slice(11, 16), actor, type], event, said };
  });
  // Aligned without what each says, which may run over several lines.
  const heads = columns(rows.map(({ cells }) => [...cells, '|'])).split('\n');
  return rows.flatMap(({ day, event, said }, index) => [
    ...(day === rows[index - 1]?.day ? [] : [`${day} UTC`]),
    `${heads[index]?.slice(0, -1)}${above.get(event) ?? said}`,
  ]);
}

// The latest `count` of the events show's table keeps, printed as it prints them.
export function lastEventRows(events: readonly Event[], count: number): string[] {
  return showEvents(events, '', count);
}

export function formatEvent(event: Event): string {
  return [String(event.id), event.itemId, ...eventRow(event)].join('  ');
}

function byteSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function evidenceRow(entry: EvidenceRecord & { noPath?: string }): string[] {
  const { id, role, kind, filename, size, caption, freedAt, trashDaysLeft } = entry;
  // A freed file says so: its entry stays, the file is away (app/disk.ts).
  const trash =
    trashDaysLeft === undefined
      ? ''
      : trashDaysLeft === 0
        ? ', in the trash until the next check'
        : `, in the trash for ${moreDays(trashDaysLeft)}`;
  const freed = freedAt === undefined ? '' : `(file freed ${freedAt.slice(0, 10)}${trash}) `;
  const changed = entry.changed ? '(not the file handed in) ' : '';
  const none = entry.noPath === undefined ? '' : `(no path: ${entry.noPath}) `;
  return [
    `#${id}`,
    role,
    kind,
    filename,
    byteSize(size),
    `${freed}${changed}${none}${caption ?? ''}`,
  ];
}

// Where an agent opens the files, when show gives their paths (P5-R2-4): one line with the first
// file's path as the example, since every path differs only by the number and the name. A path on
// each row cost about 25 tokens a file on every show.
function openLine(evidence: readonly (EvidenceRecord & { path?: string })[]): string[] {
  const first = evidence.find((entry) => entry.path !== undefined);
  return first?.path ? [`Open a file at its number and name: #${first.id} is ${first.path}`] : [];
}

// What the person marked on an item's pictures: each picture by its number and name, then their
// numbered notes as they typed them.
export function markedLines(evidence: readonly (EvidenceRecord & { path?: string })[]): string[] {
  return evidence.flatMap(({ id, filename, path, marks }) =>
    marks
      ? [`#${id} ${filename}${path === undefined ? '' : `: ${path}`}`, ...markLines(marks, '  ')]
      : [],
  );
}

// An attached entry, led by the module it went to.
export function formatEvidence(evidence: EvidenceRecord): string {
  const [id = '', ...rest] = evidenceRow(evidence);
  return columns([evidence.module === null ? [id, ...rest] : [id, evidence.module, ...rest]]);
}

// `named`: on a board, evidence goes by its name; its hidden id is not a reader's word.
function moduleHeading(
  { id, module, variant, required, label }: EvidenceModuleEntry,
  named: boolean,
): string {
  const traits = [module, ...(variant ? [variant] : []), ...(required ? ['required'] : [])];
  if (named && label) return `${label} (${traits.join(', ')})`;
  return `${id} (${traits.join(', ')})${label ? `: ${label}` : ''}`;
}

function evidenceLines(
  evidence: EvidenceRecord[],
  layout: Layout | undefined,
  named = false,
): string[] {
  const rows = (entries: EvidenceRecord[]) => columns(entries.map(evidenceRow));
  const groups = layout
    ? groupEvidence(layout, evidence, named)
    : { modules: [], others: evidence };
  const open = openLine(evidence).map(indent);
  const marked = markedLines(evidence);
  if (marked.length > 0) open.push(indent(['marked pictures:', ...marked].join('\n')));
  if (groups.modules.length === 0) {
    return evidence.length > 0 ? ['Evidence:', indent(rows(evidence)), ...open, ''] : [];
  }
  const sections = groups.modules
    .filter((group) => group.evidence.length > 0)
    .map(({ module, evidence: held }) =>
      [moduleHeading(module, named), indent(rows(held))].join('\n'),
    );
  // The empty ones by name alone, on one line: their kind is in otea board.
  const empty = groups.modules
    .filter((group) => group.evidence.length === 0)
    .map(({ module: { id, label, required } }) => {
      const name = named && label ? label : id;
      return required ? `${name} (required)` : name;
    });
  if (empty.length > 0) sections.push(`Nothing yet: ${empty.join(', ')}`);
  if (groups.others.length > 0) {
    sections.push(['other files', indent(rows(groups.others))].join('\n'));
  }
  return ['Evidence:', indent(sections.join('\n')), ...open, ''];
}

const VIEW_HEADING: Readonly<Record<RelationView, string>> = {
  parent: 'parent',
  child: 'children',
  blocks: 'blocks',
  blocked_by: 'blocked by',
  duplicates: 'duplicates',
  duplicated_by: 'duplicated by',
  implements: 'implements',
  implemented_by: 'implemented by',
  relates: 'related',
};

// The children summary of a parent, then its relations grouped by kind, each other item as a row.
function relationLines({ relations, children }: ItemView): string[] {
  const lines: string[] = [];
  if (children) {
    const closed = children.total - children.open;
    lines.push(
      `Children: ${closed} of ${children.total} closed (${children.done} done, ${children.discarded} discarded)`,
    );
  }
  if (relations.length > 0) {
    const groups = new Map<RelationView, string[][]>();
    for (const { kind, id, state, turn, title } of relations) {
      groups.set(kind, [...(groups.get(kind) ?? []), [id, state, turn, title]]);
    }
    const sections = [...groups].map(
      ([kind, rows]) => `${VIEW_HEADING[kind]}\n${indent(columns(rows))}`,
    );
    lines.push('Relations:', indent(sections.join('\n')));
  }
  return lines.length > 0 ? [...lines, ''] : [];
}

// A drop with motives (named once, `motives` its names) says how to give one.
function movesLine(
  label: string,
  moves: readonly (ItemView['transitions'][number] & { motives?: readonly string[] })[],
): string {
  const targets = moves.map(({ to, reasonRequired, motives }) => {
    const said = [
      ...(reasonRequired ? ['reason required'] : []),
      ...(motives?.length ? [`--motive "${motives.join('|')}"`] : []),
    ];
    return said.length > 0 ? `${to} (${said.join('; ')})` : to;
  });
  return `Agent can ${label} to: ${targets.length > 0 ? targets.join(', ') : 'nothing'}`;
}

function gatesLine(gates: Record<string, boolean>): string {
  const verdicts = Object.entries(gates).map(
    ([action, allowed]) => `${action} ${allowed ? 'allowed' : 'blocked'}`,
  );
  return `Gates: ${verdicts.join(', ')}`;
}

// Whether the checkouts of the item's repo have Otea's pre-push hook (show, on a repo task).
export function gitHookLine({
  repo,
  installed,
  missing,
  foreign = [],
  outdated = [],
}: GitHookStatus): string {
  if ([installed, missing, foreign, outdated].every((paths) => paths.length === 0))
    return `Git hook: no checkout of ${repo} is known to the project (otea repos add)`;
  const said = [
    ...(installed.length > 0 ? [`installed in ${installed.join(', ')}`] : []),
    ...(outdated.length > 0
      ? [
          `outdated in ${outdated.join(', ')} (it lets a push through when Otea cannot check it): run otea hook install --git there`,
        ]
      : []),
    ...(missing.length > 0
      ? [`not installed in ${missing.join(', ')}: run otea hook install --git there`]
      : []),
    ...(foreign.length > 0
      ? [
          `${foreign.join(', ')} ${foreign.length === 1 ? 'has a pre-push hook' : 'have pre-push hooks'} of its own: add Otea's check to it (otea hook install --git prints the lines)`,
        ]
      : []),
  ];
  return `Git hook: ${said.join('; ')}`;
}

function createdLine({ createdBy, createdAt, events }: ItemView): string {
  const data = events.find(({ type }) => type === 'created')?.data;
  const channel = data?.channel;
  const via =
    data?.via === 'terminal'
      ? ' from a terminal, with no name given'
      : typeof channel === 'string'
        ? ` via ${channel}`
        : '';
  return `created by ${actorLabel(createdBy)}${via} at ${timeText(createdAt)}`;
}

function sameAsFirstEvent({ createdBy, createdAt, events: [first] }: ItemView): boolean {
  return (
    first?.type === 'created' &&
    first.data.via !== 'terminal' &&
    actorLabel(first.actor) === actorLabel(createdBy) &&
    timeText(first.at) === timeText(createdAt)
  );
}

// With the item type's layout, evidence is grouped by the module that draws it.
// `named`: the item is on a board and reads by names (states, fields and moves already are).
export function formatItemWithEvents(
  item: ItemView & { hint?: string; gitHook?: GitHookStatus },
  layout?: Layout,
  typed: Typed = notImplicit,
  named = false,
  asJson = false,
  // The step that filled a field, by field name: said beside it, as Starts with would.
  origins: ReadonlyMap<string, string> = new Map(),
): string {
  return [
    `${item.id}  ${item.title}`,
    `state: ${item.state}  turn: ${item.turn}  ${typed(item) ? `type: ${item.type}  ` : ''}collection: ${item.collection}`,
    ...(item.lease ? [leaseLabel(item.lease)] : []),
    ...(item.lease && item.notice ? [noticeLabel(item.lease.holder, item.notice)] : []),
    ...(item.lease && item.quiet ? [quietLabel(item.lease.holder, item.quiet)] : []),
    // The person asked someone else: not their turn to act, so never remind them (D-2e8543).
    ...(item.waitingOn
      ? [
          `waiting on ${item.waitingOn.who} since ${timeText(item.waitingOn.at)}: the person marked it, it is no wait of theirs until they take it back (do not remind them of it)`,
        ]
      : []),
    // Parked for later: no agent takes it until it is taken up (otea claim) or the person acts.
    ...(item.setAside
      ? [
          `set aside for later by ${item.setAside.by} since ${timeText(item.setAside.at)}: no agent is offered it and nobody is working on it until it is taken up again (otea claim ${item.id}) or the person acts on it`,
        ]
      : []),
    // The first event says who created it and when; only «from a terminal» adds to it.
    ...(sameAsFirstEvent(item) ? [] : [createdLine(item)]),
    // On a board the hint is next's whole answer, indented under its heading.
    ...(item.hint
      ? [
          item.hint.includes('\n')
            ? `Next:\n${indent(item.hint).replace(/^ +$/gm, '')}`
            : `Next: ${item.hint}`,
        ]
      : []),
    ...(asJson ? fieldsJson(item.fields) : fieldLines(item.fields, origins)),
    '',
    ...(item.missing.length > 0 && item.turn !== 'none'
      ? [`Missing to complete: ${item.missing.join(', ')}`]
      : []),
    // On a board, Next: says how to finish the step; what is left to relay still shows.
    ...(named ? [] : [movesLine('move', item.transitions)]),
    ...(named && item.relayable.length === 0 ? [] : [movesLine('relay', item.relayable)]),
    ...(item.gates ? [gatesLine(item.gates)] : []),
    ...(item.gitHook ? [gitHookLine(item.gitHook)] : []),
    '',
    ...relationLines(item),
    ...evidenceLines(item.evidence, layout, named),
    ...decisionLines(item.events),
    'Events:',
    indent(showEvents(item.events, item.hint ?? '').join('\n')),
    // showEvents keeps the latest claim, and of the earlier ones only those that took it from someone.
    ...(item.events.some(
      (event) =>
        event.type === 'claimed' &&
        event.data.previous === undefined &&
        typeof event.data.via !== 'string' &&
        event !== item.events.findLast(({ type }) => type === 'claimed'),
    )
      ? [indent(`Earlier claims are left out: otea events --item ${item.id}`)]
      : []),
  ].join('\n');
}

function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`;
}

export function formatReport({ errors, warnings, findings }: ValidationReport): string {
  if (findings.length === 0) return 'No problems found.';
  const rows = findings.map(({ severity, subject, message }) => [severity, subject, message]);
  return `${columns(rows)}\n${plural(errors, 'error')}, ${plural(warnings, 'warning')}`;
}
