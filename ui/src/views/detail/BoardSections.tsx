import { type ReactNode, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { RequestChanged } from '../../../../src/core/board/request-changed.ts';
import { ofAnOlderRead, refusalOf } from '../../api.ts';
import { useApp } from '../../app/context.tsx';
import { NoteText } from '../../components/NoteText.tsx';
import { Prof } from '../../components/Prof.tsx';
import { itemWord, momentLabel } from '../../format.ts';
import { listOr, t, tx } from '../../i18n/i18n.ts';
import {
  announce,
  Button,
  ChipButton,
  Dialog,
  Icon,
  MenuItem,
  MenuLabel,
  MenuNote,
  Pop,
  toast,
} from '../../kit/index.ts';
import { lookOf } from '../../lanes/looks.ts';
import { NodeGlyph } from '../../lanes/NodeGlyph.tsx';
import { studioHash } from '../../selection.ts';
import type { Item, ItemView, RelatedItem } from '../../types.ts';
import {
  type BranchStrip,
  branchSaid,
  type DraftRequest,
  type HandRow,
  type ItemLinks,
  type LinkedView,
  localBehindSaid,
  partsCount,
  type Round,
  type RoundNote,
  type StepOutcome,
  type StepRounds,
  type WaitRow,
} from './board-item.ts';
import { type Drift, driftText } from './drift.ts';
import { shortTitle } from './frame.ts';
import type { LocalBehind } from './local-behind.ts';
import { type MergeOnly, mergeOnlyText } from './merge-only.ts';
import type { MergedOutside } from './merged-outside.ts';
import { draftKeyOf, draftStore, dropDraft, keepDraft, readDraft } from './note-draft.ts';
import { type Overlap, overlapNotice } from './overlaps.ts';
import { PhoneLinkSheet } from './PhoneLinkSheet.tsx';
import { type RoundSameView, roundSameText } from './round-same.ts';
import { TechDetails } from './TechDetails.tsx';

// The item page of a Studio board (the mock's itemHtml, 75-cover.js): what its step waits for in
// the checklist's words (F12), the protected branch after the buttons (F10), the notes of every
// round (F9), its parts and its links both ways across boards (F11), and Descartar with a motive.

export const lookOfLinked = (x: LinkedView, now: number) =>
  lookOf(
    {
      turn: x.turn ?? (x.closed ? 'none' : 'agent'),
      closes: x.ended,
      lease: null,
    } as unknown as Item,
    now,
  );

// The handoff checklist of your own step (the mock's itemChecklist): the note, then each part the
// step hands, with Rellenar on a field still missing; it opens in place and saves as you.
export function HandChecklist({
  item,
  rows,
  canWrite,
  notes,
  canWaive = false,
  forAgent = false,
  ask,
}: {
  item: Pick<ItemView, 'id' | 'title' | 'fields'>;
  rows: readonly HandRow[];
  canWrite: boolean;
  // The list is the agent's work, not yours: the heading says so.
  forAgent?: boolean;
  // You may hand the item on without a file the step asks for (an agent with no way to make it).
  canWaive?: boolean;
  // While an agent does the step and you left it notes: the wait for its answers, after a rule.
  notes?: { unanswered: number } | undefined;
  // A move was refused for this part: it is opened and focused, brought into view. `n` counts the
  // presses, so a second one brings it back.
  ask?: { ref: string; n: number } | undefined;
}) {
  const app = useApp();
  const [open, setOpen] = useState<string | null>(null);
  const [value, setValue] = useState('');
  const [failed, setFailed] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [waiving, setWaiving] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const box = useRef<HTMLDivElement>(null);
  const [asked, setAsked] = useState(0);
  if (ask && ask.n !== asked) {
    setAsked(ask.n);
    if (open !== ask.ref && rows.find((r) => r.ref === ask.ref)?.part) {
      setOpen(ask.ref);
      setValue(item.fields[ask.ref] ?? '');
      setFailed(null);
    }
  }
  useLayoutEffect(() => {
    if (!ask?.n) return;
    const row = box.current?.querySelector<HTMLElement>(`[data-ref="${CSS.escape(ask.ref)}"]`);
    const field = row?.querySelector<HTMLElement>('.bi-fill [aria-label]');
    const at = field ?? row?.querySelector('button');
    at?.focus({ preventScroll: true });
    // A phone brings the whole row to the top, under its head: centred, the keyboard or the bar at
    // the foot lay over the field.
    if (app.phone) row?.scrollIntoView?.({ block: 'start' });
    else (at ?? row)?.scrollIntoView?.({ block: 'center' });
  }, [ask?.ref, ask?.n, app.phone]);
  if (!rows.length && !notes) return null;
  const waive = (row: HandRow) => {
    if (saving) return;
    setSaving(true);
    app
      .waive(
        item.id,
        row.name,
        reason,
        t('bi.hand.waived', { part: row.name, title: shortTitle(item.title) }),
      )
      .then(
        () => {
          setWaiving(null);
          setReason('');
        },
        () => setFailed(t('bi.hand.waiveFailed', { part: row.name })),
      )
      .finally(() => setSaving(false));
  };
  const fill = (row: HandRow) => {
    setOpen(open === row.ref ? null : row.ref);
    setValue(item.fields[row.ref] ?? '');
    setFailed(null);
  };
  const save = (row: HandRow) => {
    if (!value.trim() || saving) return;
    setSaving(true);
    app
      .update(item.id, { [row.ref]: value })
      .then(
        () => {
          setOpen(null);
          // The row shows what was saved: only a reader of the screen is told.
          announce(t('bi.hand.saved', { part: row.name, title: shortTitle(item.title) }));
        },
        () => setFailed(t('bi.hand.failed', { part: row.name })),
      )
      .finally(() => setSaving(false));
  };
  return (
    <div className="bi-check bi-hand" data-c ref={box}>
      {rows.length ? (
        <h3 className="bi-hand-h">{t(forAgent ? 'bi.hand.agentTitle' : 'bi.hand.title')}</h3>
      ) : null}
      {rows.map((row) => {
        const editing = open === row.ref && !!row.part;
        const control = row.control ?? null;
        return (
          <div key={row.ref} className="bi-hrow" data-ref={row.ref}>
            <div className={['hc', row.ok ? 'ok' : 'miss', row.required ? 'req' : ''].join(' ')}>
              <span className="bx">{row.ok ? <Icon name="check" /> : null}</span>
              <span className="hn">
                {row.name}
                {!row.ok && row.part && canWrite ? (
                  <>
                    {' '}
                    <button
                      type="button"
                      className="lnk"
                      aria-expanded={editing}
                      onClick={() => fill(row)}
                    >
                      {t('bi.hand.fill')}
                    </button>
                  </>
                ) : null}
                {!row.ok && row.file && row.required && canWaive ? (
                  <>
                    {' '}
                    <button
                      type="button"
                      className="lnk"
                      aria-expanded={waiving === row.ref}
                      onClick={() => {
                        setWaiving(waiving === row.ref ? null : row.ref);
                        setReason('');
                        setFailed(null);
                      }}
                    >
                      {t('bi.hand.waive', { part: row.name })}
                    </button>
                  </>
                ) : null}
              </span>
              <small title={row.waived?.reason}>
                {row.waived
                  ? t('bi.hand.waivedRow')
                  : row.ok
                    ? t('bi.hand.ready')
                    : row.required
                      ? t('bi.hand.missing')
                      : t('bi.hand.optional')}
              </small>
            </div>
            {waiving === row.ref ? (
              <form
                className="bi-fill"
                onSubmit={(e) => {
                  e.preventDefault();
                  waive(row);
                }}
              >
                <input
                  aria-label={t('bi.hand.waiveReason')}
                  type="text"
                  maxLength={500}
                  value={reason}
                  placeholder={t('bi.hand.waiveReason')}
                  onChange={(e) => setReason(e.target.value)}
                  // biome-ignore lint/a11y/noAutofocus: opened by its own button, to type at once
                  autoFocus
                />
                <div className="actions">
                  <Button variant="primary" type="submit" disabled={saving}>
                    {t('bi.hand.waiveDo')}
                  </Button>
                  <Button variant="quiet" type="button" onClick={() => setWaiving(null)}>
                    {t('bi.hand.cancel')}
                  </Button>
                </div>
                {failed ? (
                  <p className="said warn" role="alert">
                    {failed}
                  </p>
                ) : null}
              </form>
            ) : null}
            {editing && row.part ? (
              <form
                className="bi-fill"
                onSubmit={(e) => {
                  e.preventDefault();
                  save(row);
                }}
              >
                {control && 'choices' in control ? (
                  <select
                    aria-label={row.name}
                    value={value}
                    onChange={(e) => setValue(e.target.value)}
                  >
                    <option value="" disabled>
                      {row.name}
                    </option>
                    {control.choices.map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.name}
                      </option>
                    ))}
                  </select>
                ) : control?.input === 'long' ? (
                  <textarea
                    aria-label={row.name}
                    rows={3}
                    value={value}
                    placeholder={row.part.hint || row.name}
                    onChange={(e) => setValue(e.target.value)}
                    // biome-ignore lint/a11y/noAutofocus: opened by its own button, to type at once
                    autoFocus
                  />
                ) : (
                  <input
                    aria-label={row.name}
                    type={control && 'input' in control ? control.input : 'text'}
                    value={value}
                    placeholder={row.part.hint || row.name}
                    onChange={(e) => setValue(e.target.value)}
                    // biome-ignore lint/a11y/noAutofocus: opened by its own button, to type at once
                    autoFocus
                  />
                )}
                <div className="actions">
                  <Button variant="primary" type="submit" disabled={!value.trim() || saving}>
                    {t('bi.hand.save')}
                  </Button>
                  <Button variant="quiet" type="button" onClick={() => setOpen(null)}>
                    {t('bi.hand.cancel')}
                  </Button>
                </div>
                {failed ? (
                  <p className="said warn" role="alert">
                    {failed}
                  </p>
                ) : null}
              </form>
            ) : null}
          </div>
        );
      })}
      {notes ? (
        <>
          {rows.length ? <div className="sep" /> : null}
          <div className={notes.unanswered ? 'hc miss nt-gate' : 'hc ok nt-gate'}>
            <span className="bx">{notes.unanswered ? null : <Icon name="check" />}</span>
            <span className="hn">{t('notes.hand')}</span>
            <small>{notes.unanswered ? t('bi.hand.missing') : t('bi.hand.ready')}</small>
          </div>
        </>
      ) : null}
    </div>
  );
}

// "Que terminen Tareas de repo · 2 de 3 sin terminar", "Que nada lo frene · 1 lo frena / listo".
export function WaitChecklist({
  rows,
  child,
  now,
}: {
  rows: readonly WaitRow[];
  child: string;
  now: number;
}) {
  const app = useApp();
  if (!rows.length) return null;
  return (
    <div className="bi-check" data-c>
      {rows.map((row) => {
        const ok = row.open.length === 0;
        const name = row.kind === 'parts' ? t('bi.wait.parts', { child }) : t('bi.wait.blockers');
        const small =
          row.kind === 'parts'
            ? ok
              ? row.total
                ? t('bi.wait.partsClear')
                : t('bi.wait.partsNone')
              : t('bi.wait.partsOpen', { open: row.open.length, total: row.total })
            : ok
              ? t('bi.wait.ready')
              : t('bi.wait.blockersOpen', { count: row.open.length });
        return (
          <div key={row.kind} className={ok ? 'hc ok' : 'hc miss req'}>
            <span className="bx">{ok ? <Icon name="check" /> : null}</span>
            <span className="hn">
              {name}
              {ok ? null : (
                <span className="lks">
                  {row.open.map((x) => (
                    <button
                      key={x.id}
                      type="button"
                      className="lk2"
                      onClick={() => app.openItem(x.id)}
                    >
                      <NodeGlyph look={lookOfLinked(x, now)} size={12} />
                      {x.id}
                      {row.kind === 'blockers' ? ` · ${x.board}` : ''}
                      {x.step ? `${row.kind === 'blockers' ? ',' : ' ·'} ${x.step}` : ''}
                    </button>
                  ))}
                </span>
              )}
            </span>
            <small>{small}</small>
          </div>
        );
      })}
    </div>
  );
}

// How many notices a branch line carries besides the branch itself (what a closed «Detalles
// técnicos» says on its summary, so the fold never hides a problem).
export function branchNoticeCount(o: {
  behind?: unknown;
  drift?: unknown;
  same?: unknown;
  merge?: unknown;
  waits?: unknown;
  overlaps?: readonly unknown[];
}): number {
  return [o.behind, o.drift, o.same, o.merge, o.waits, (o.overlaps?.length ?? 0) > 0].filter(
    Boolean,
  ).length;
}

// "Rama feat/x en api · se puede subir / congelada mientras la revisas / se puede fusionar".
// Under it, what a clone without Otea's hook pushed to the branch since the handoff (P3C-R3-1).
// In its land step, when the PC saw it merged outside Otea, it says so instead (P1-R3-9). What is
// said of the attached diff is no longer here: it stands beside Aprobar (ReviewNotices).
export function BranchLine({
  strip,
  drift = null,
  outside = null,
  same = null,
  item = '',
  overlaps = [],
  merge = null,
  waits,
  behind = null,
  plain = false,
}: {
  strip: BranchStrip | null;
  // The review is in plain words (the phone, or the person chose it): the branch and everything
  // that speaks of it sit folded behind «Detalles técnicos», their count on its summary.
  plain?: boolean;
  // A Done item landed on the remote's base while the local one stayed behind.
  behind?: LocalBehind | null;
  drift?: Drift | null;
  outside?: MergedOutside | null;
  same?: RoundSameView | null;
  item?: string;
  overlaps?: readonly Overlap[];
  merge?: MergeOnly | null;
  // Why it waits to land after another item (src/app/land-order.ts), as the PC words it.
  waits?: string | undefined;
}) {
  if (!strip && !behind) return null;
  const line = strip ? (
    <div className={`bstrip ${strip.tone}`} data-c title={t('bi.branch.label')}>
      <Icon name="branch" />
      <span className="mono">{strip.value}</span>
      {strip.repo ? <span className="pvtag">{t('bi.branch.in', { repo: strip.repo })}</span> : null}
      <span className="sep">·</span>
      <span className="bsaid">{branchSaid(strip, outside)}</span>
    </div>
  ) : null;
  if (!behind && !drift && !same && !merge && !waits && overlaps.length === 0)
    return plain ? <TechDetails>{line}</TechDetails> : line;
  const notices = branchNoticeCount({ behind, drift, same, merge, waits, overlaps });
  const lines = (
    <>
      {line}
      {behind ? (
        <div className="bstrip drift" data-c role="status">
          <Icon name="warn" />
          <span>{localBehindSaid(behind)}</span>
        </div>
      ) : null}
      {drift ? (
        <div className="bstrip drift" data-c role="status">
          <Icon name="warn" />
          <span>{driftText(drift)}</span>
        </div>
      ) : null}
      {same ? (
        <div className={same.fresh ? 'bstrip note' : 'bstrip drift'} data-c role="status">
          <Icon name={same.fresh ? 'note' : 'warn'} />
          <span>{roundSameText(same)}</span>
        </div>
      ) : null}
      {waits ? (
        <div className="bstrip drift" data-c role="status">
          <Icon name="warn" />
          <span>{waits}</span>
        </div>
      ) : null}
      {merge ? (
        <div className="bstrip drift merge" data-c role="status">
          <Icon name="branch" />
          <span>{mergeOnlyText(merge)}</span>
          {merge.diff === '' ? null : (
            <details>
              <summary>{t('bi.branch.mergeOnlyDiff')}</summary>
              <pre className="mono">{merge.diff}</pre>
            </details>
          )}
        </div>
      ) : null}
      <OverlapLine item={item} overlaps={overlaps} />
    </>
  );
  return plain ? <TechDetails notices={notices}>{lines}</TechDetails> : lines;
}

// Every other open change that shares files, said once: a line, and the files of each folded. It is
// information, not a fault in this change: the neutral note, never the warn tone (DESIGN).
export function OverlapLine({ item, overlaps }: { item: string; overlaps: readonly Overlap[] }) {
  const notice = overlapNotice(item, overlaps);
  if (!notice) return null;
  return (
    <div className="bstrip note" data-c role="status">
      <Icon name="branch" />
      <span>{notice.text}</span>
      {notice.each.length === 0 ? null : (
        <details>
          <summary>{t('bi.branch.overlapEach')}</summary>
          <ul>
            {notice.each.map((text) => (
              <li key={text}>{text}</li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

// «El pedido cambió después de esta entrega»: the request was rewritten while its delivery waits for
// review, so the diff and the branch answer the earlier one. Says what changed (U5, field study 4).
export function RequestChangedLine({ changed }: { changed?: RequestChanged | undefined }) {
  const app = useApp();
  if (!changed) return null;
  const shown = (value: string | null) =>
    value === null
      ? t('bi.changed.empty')
      : `«${value.length > 90 ? `${value.slice(0, 90)}…` : value}»`;
  return (
    <div className="bstrip drift changed" data-c role="status">
      <Icon name="warn" />
      <span>
        {t(changed.afterApproval ? 'bi.changed.leadApproved' : 'bi.changed.lead', {
          by: changed.by,
          time: momentLabel(changed.changedAt, app.now),
        })}
      </span>
      <ul>
        {changed.changes.map(({ field, from, to }) => (
          <li key={field}>
            {t('bi.changed.line', {
              field: field === 'title' ? t('bi.changed.title') : field,
              from: shown(from),
              to: shown(to),
            })}
          </li>
        ))}
      </ul>
    </div>
  );
}

// The board a Pedido asks an agent to draft, in one line under the title: its name, where the draft
// stands and, where Studio is open to this browser and the decision bar has no button for it
// (`inBar`), a way to it. Once publishing it closed the Pedido, the board it published.
// «It arrived, publish it» is said only while the Pedido is the person's turn (`turn`): sent back
// it is an agent's, and closed with the draft unpublished, the draft is only still in Studio.
export function DraftLine({
  request,
  turn,
  canConfigure,
  onPhone = false,
  inBar = false,
}: {
  request: DraftRequest;
  turn: Item['turn'];
  canConfigure: boolean;
  // A phone that cannot publish this draft: it is read and published on the computer.
  onPhone?: boolean;
  inBar?: boolean;
}) {
  const link = canConfigure && !inBar;
  const stands =
    turn === 'none'
      ? 'bi.request.stillInStudio'
      : !request.arrived
        ? 'bi.request.waiting'
        : turn === 'agent'
          ? 'bi.request.agentTurn'
          : onPhone
            ? 'bi.request.onComputer'
            : 'bi.request.arrived';
  return (
    <p className="relln bi-draftline" data-c>
      <Icon name="board" />
      {/* One run of text, so it wraps as a sentence does. */}
      <span>
        {tx(request.published ? 'bi.request.published' : 'bi.request.board', {
          name: <b>{request.name}</b>,
        })}
        {request.published ? null : (
          <>
            {' · '}
            {t(stands)}
          </>
        )}
        {link ? (
          <>
            {' '}
            <a className="lnk" href={studioHash({ kind: 'board', board: request.board })}>
              {t(request.published ? 'bi.request.openPublished' : 'bi.request.open')}
            </a>
          </>
        ) : null}
      </span>
    </p>
  );
}

// How to hand the draft in, folded: the step's instructions, which the agent reads, kept out of the
// person's words.
export function DraftInstructions({ request }: { request: DraftRequest }) {
  return (
    <div className="bi-draft" data-c>
      <details className="bi-instr">
        <summary>
          <Icon name="chevron" />
          {t('bi.request.instructions')}
          <span className="pvtag">{t('bi.request.reader')}</span>
        </summary>
        <p className="mono" lang="en">
          {request.instructions}
        </p>
      </details>
    </div>
  );
}

// "Parte de CAM-1 · Ajustar la nube", under the standfirst of a part.
export function PartOfLine({ parent }: { parent: LinkedView | null }) {
  const app = useApp();
  if (!parent) return null;
  return (
    <p className="relln" data-c>
      {t('bi.partOf')}{' '}
      <button type="button" className="lnk" onClick={() => app.openItem(parent.id)}>
        {parent.id}
        {parent.title ? ` · ${parent.title}` : ''}
      </button>{' '}
      <span className="pvtag">
        {parent.board}
        {parent.step ? `, ${parent.step}` : ''}
      </span>
    </p>
  );
}

// `said`: the label is already written over the section (the phone's fold).
function Sec({
  label,
  gloss,
  said,
  children,
}: {
  label: string;
  gloss: string;
  said?: boolean | undefined;
  children: ReactNode;
}) {
  return (
    <section className="isec" data-key={`isec:${label}`}>
      <div className="ch">
        {said ? null : <span className="margin-label">{label}</span>}
        <span className="gloss">{gloss}</span>
      </div>
      {children}
    </section>
  );
}

function Prow({ x, now, extra }: { x: LinkedView; now: number; extra?: ReactNode }) {
  const app = useApp();
  const look = lookOfLinked(x, now);
  return (
    <div className="prow" data-link={x.id}>
      <button type="button" className="pmain" onClick={() => app.openItem(x.id)}>
        <NodeGlyph look={look} size={16} />
        <span className="pid">{x.id}</span>
        <span className="pt2">{x.title ?? ''}</span>
        <span className={look === 'yours' ? 'pst you' : 'pst'}>{x.step ?? x.board}</span>
      </button>
      {extra}
    </div>
  );
}

// Partes: the parts with their step, how many have finished, and "+ Crear tarea de repo, parte
// de CAM-1" (the create dialog on the parts' board, the parent filled in).
export function PartsSection({
  item,
  links,
  boardName,
  childItem,
  childCollection,
  canWrite,
  now,
}: {
  item: ItemView;
  links: ItemLinks;
  boardName: string;
  childItem: string;
  // Null on a board that does not split: nothing to make another on.
  childCollection: string | null;
  canWrite: boolean;
  now: number;
}) {
  const app = useApp();
  const n = partsCount(links.parts);
  return (
    <Sec
      label={boardName}
      gloss={n.total ? t('bi.parts.gloss', { ended: n.ended, total: n.total }) : t('bi.parts.none')}
    >
      <div className="plist">
        {links.parts.map((x) => (
          <Prow key={x.id} x={x} now={now} />
        ))}
      </div>
      {canWrite && childCollection ? (
        <div className="addrow">
          <button
            type="button"
            className="addbtn"
            onClick={() =>
              app.newItem({
                board: childCollection,
                parent: {
                  id: item.id,
                  title: item.title,
                  collection: item.collection,
                  type: item.type,
                },
              })
            }
          >
            <Icon name="plus" />
            {t('bi.parts.add', { item: itemWord(childItem), id: item.id })}
          </button>
        </div>
      ) : null}
    </Sec>
  );
}

// Enlaces: "Lo frena" and "Frena a", each with its picker and its note (F11), across boards; then
// what it implements, duplicates or relates to, and what implements it (an idea's tasks).
export function LinksSection({
  item,
  links,
  canWrite,
  now,
  boardOf,
  phone = false,
}: {
  item: ItemView;
  links: ItemLinks;
  canWrite: boolean;
  now: number;
  boardOf: (x: Item) => string;
  // The phone's page: the pickers are a sheet, and its fold says «Enlaces».
  phone?: boolean;
}) {
  const app = useApp();
  const [pick, setPick] = useState<{ kind: 'blocked_by' | 'blocks'; anchor: HTMLElement } | null>(
    null,
  );
  // What the sheet was last opened for, so it says it still while it closes.
  const [asked, setAsked] = useState<'blocked_by' | 'blocks'>('blocked_by');
  const relation = (kind: RelatedItem['kind'], id: string) =>
    item.relations.find((r) => r.kind === kind && r.id === id);
  const unlink = (kind: 'blocked_by' | 'blocks', x: LinkedView) => {
    const r = relation(kind, x.id);
    if (!r) return;
    const [a, b] = kind === 'blocked_by' ? [x.id, item.id] : [item.id, x.id];
    void app.unlink(item.id, r).then(() =>
      toast({
        msg: tx('bi.links.removed', { a: <b>{a}</b>, b: <b>{b}</b> }),
        undo: () => void app.link(item.id, kind, x.id),
      }),
    );
  };
  const un = (kind: 'blocked_by' | 'blocks', x: LinkedView) =>
    canWrite ? (
      <button
        type="button"
        className="x"
        aria-label={t('bi.links.remove')}
        title={t('bi.links.remove')}
        onClick={() => unlink(kind, x)}
      >
        <Icon name="x" />
      </button>
    ) : null;
  const linked = new Set([
    item.id,
    ...item.relations.filter((r) => r.kind === 'parent' || r.kind === 'child').map((r) => r.id),
  ]);
  const candidates = (kind: 'blocked_by' | 'blocks') => {
    const taken = new Set(item.relations.filter((r) => r.kind === kind).map((r) => r.id));
    return app.all.filter((x) => !linked.has(x.id) && !taken.has(x.id) && !x.closes);
  };
  const add = (kind: 'blocked_by' | 'blocks', x: Item) => {
    setPick(null);
    const [a, b] = kind === 'blocked_by' ? [x.id, item.id] : [item.id, x.id];
    void app
      .link(item.id, kind, x.id)
      // The link shows in the item's page: only a reader of the screen is told.
      .then(() => announce(t('bi.links.added', { a, b })));
  };
  return (
    <Sec label={t('bi.links.title')} gloss={t('bi.links.gloss')} said={phone}>
      {links.blockers.length ? (
        <>
          <p className="lsub">{t('bi.links.by')}</p>
          <div className="plist">
            {links.blockers.map((x) => (
              <Prow key={x.id} x={x} now={now} extra={un('blocked_by', x)} />
            ))}
          </div>
        </>
      ) : null}
      {links.blocking.length ? (
        <>
          <p className="lsub">{t('bi.links.to')}</p>
          <div className="plist">
            {links.blocking.map((x) => (
              <Prow key={x.id} x={x} now={now} extra={un('blocks', x)} />
            ))}
          </div>
        </>
      ) : null}
      {links.related.map(({ kind, items }) => (
        <div key={kind} className="lrel">
          <p className="lsub">{t(`bi.links.${kind}`)}</p>
          <div className="plist">
            {items.map((x) => (
              <Prow
                key={x.id}
                x={{ ...x, step: x.step ? `${x.board} · ${x.step}` : x.board }}
                now={now}
              />
            ))}
          </div>
        </div>
      ))}
      {!links.parts.length &&
      !links.blockers.length &&
      !links.blocking.length &&
      !links.related.length ? (
        <p className="emptyx">{t('bi.links.none')}</p>
      ) : null}
      {canWrite ? (
        <div className="addrow">
          {(['blocked_by', 'blocks'] as const).map((kind) => (
            <button
              key={kind}
              type="button"
              className="addbtn"
              aria-haspopup={phone ? 'dialog' : 'menu'}
              aria-expanded={pick?.kind === kind}
              onClick={(e) => {
                setAsked(kind);
                setPick(pick?.kind === kind ? null : { kind, anchor: e.currentTarget });
              }}
            >
              <Icon name="plus" />
              {kind === 'blocked_by' ? t('bi.links.addBy') : t('bi.links.addTo')}
            </button>
          ))}
        </div>
      ) : null}
      {phone ? (
        <PhoneLinkSheet
          open={!!pick}
          title={asked === 'blocks' ? t('bi.links.addTo') : t('bi.links.addBy')}
          note={asked === 'blocks' ? t('bi.links.noteTo', { id: item.id }) : t('bi.links.noteBy')}
          items={candidates(asked)}
          boardOf={boardOf}
          now={now}
          onPick={(x) => add(asked, x)}
          onClose={() => setPick(null)}
        />
      ) : null}
      <Pop
        open={!phone && !!pick}
        anchor={pick?.anchor ?? null}
        place="below-left"
        label={pick?.kind === 'blocks' ? t('bi.links.to') : t('bi.links.by')}
        onClose={() => setPick(null)}
      >
        <MenuLabel>{pick?.kind === 'blocks' ? t('bi.links.addTo') : t('bi.links.addBy')}</MenuLabel>
        {pick && candidates(pick.kind).length === 0 ? (
          <MenuNote>{t('bi.links.nothing')}</MenuNote>
        ) : null}
        {pick
          ? candidates(pick.kind)
              .slice(0, 9)
              .map((x) => (
                <MenuItem key={x.id} small={boardOf(x)} onPick={() => add(pick.kind, x)}>
                  <span className="bi-mi">
                    <NodeGlyph look={lookOf(x, now)} size={14} />
                    {x.id} · {x.title}
                  </span>
                </MenuItem>
              ))
          : null}
        <MenuNote>
          {pick?.kind === 'blocks' ? t('bi.links.noteTo', { id: item.id }) : t('bi.links.noteBy')}
        </MenuNote>
      </Pop>
    </Sec>
  );
}

// Who wrote a round's note: you, or the agent by name.
const bylineOf = (n: RoundNote): string => {
  // An agent's word that the person said it: never «you».
  if (n.relayedBy !== undefined)
    return t(
      n.reopened
        ? 'bi.rounds.reopenedRelayed'
        : n.kind === 'back'
          ? 'bi.rounds.backRelayed'
          : 'bi.rounds.handoffRelayed',
      { by: n.relayedBy },
    );
  if (n.reopened)
    return n.person ? t('bi.rounds.reopenedYou') : t('bi.rounds.reopened', { by: n.by });
  // An agent bringing main into approved work: nobody sent anything back.
  if (n.merged) return t('bi.rounds.mergedBy', { by: n.by });
  // An agent taking the approved item back after a conflict: nobody sent anything back either.
  if (n.bounced) return t('bi.rounds.bouncedBy', { by: n.by });
  if (n.person) return n.kind === 'back' ? t('bi.rounds.backYou') : t('bi.rounds.handoffYou');
  return n.kind === 'back'
    ? t('bi.rounds.back', { by: n.by })
    : t('bi.rounds.handoff', { by: n.by });
};

// How the item left a step, in the words of the folded line.
const outcomeWord = (o: StepOutcome): string =>
  o.kind === 'back' ? t('bi.rounds.sentBack', { step: o.to }) : t(`bi.rounds.${o.kind}`);

// Rondas: every step the item went through with its rounds. While it has never left its step,
// that step's rounds alone, as they always were; else one fold per step, the step it is on (or a
// closed item's last) open, each earlier one a line: the step, its rounds, how it left it.
// `rail`: the step whose rounds the compare rail below shows (railStep); `onFold` tells it which
// step was unfolded or folded, so the rail follows it (selectOnFold).
// `notes`: what a round's card adds for the person's notes left in it (the step by id, the round).
type NotesOf = (step: string, round: number) => ReactNode;

// `above`: the words of the round under review that already stand at the top of the page (what you
// asked, what the agent said): its card keeps who said it and says «said above», never the words
// again. The notes of the rounds before stay in full.
export function RoundNotes({
  steps,
  rail,
  onFold,
  notes,
  above,
}: {
  steps: readonly StepRounds[];
  rail?: string | undefined;
  onFold?: (step: string, opening: boolean) => void;
  notes?: NotesOf | undefined;
  above?: readonly string[] | undefined;
}) {
  const only = steps.length === 1 ? steps[0] : undefined;
  if (only?.current)
    return (
      <StepRoundCards
        rounds={only.rounds}
        step={only.name}
        current
        above={above}
        notes={notes ? (round) => notes(only.step, round) : undefined}
      />
    );
  return (
    <div className="bi-steps" title={t('bi.rounds.glossAll')}>
      {steps.map((group) => (
        <StepFold
          key={group.step}
          group={group}
          rail={group.step === rail}
          above={above}
          {...(onFold ? { onFold } : {})}
          {...(notes ? { notes } : {})}
        />
      ))}
    </div>
  );
}

function StepFold({
  group,
  rail,
  onFold,
  notes,
  above,
}: {
  group: StepRounds;
  rail: boolean;
  onFold?: (step: string, opening: boolean) => void;
  notes?: NotesOf;
  above?: readonly string[] | undefined;
}) {
  const [open, setOpen] = useState(group.open);
  const body = useId();
  return (
    <div
      className="bi-step"
      data-open={open || undefined}
      data-current={group.current || undefined}
      data-rail={rail || undefined}
    >
      <button
        type="button"
        className="bi-step-head"
        aria-expanded={open}
        aria-controls={body}
        onClick={() => {
          setOpen(!open);
          onFold?.(group.step, !open);
        }}
      >
        <Icon name="chevron" />
        <b>{group.name}</b>
        <span className="bc">{t('rounds.count', { count: group.rounds.length })}</span>
        {group.outcome ? <span className="bo">{outcomeWord(group.outcome)}</span> : null}
      </button>
      <div className="bi-step-body" id={body}>
        <div className="bi-step-inner">
          <StepRoundCards
            rounds={group.rounds}
            step={group.name}
            current={group.current}
            above={above}
            notes={notes ? (round) => notes(group.step, round) : undefined}
          />
        </div>
      </div>
    </div>
  );
}

// One step's rounds, newest first; on the step it is on, its latest round marked, a first round
// with nothing said yet says so.
function StepRoundCards({
  rounds,
  step,
  current,
  notes,
  above,
}: {
  rounds: readonly Round[];
  step: string;
  current: boolean;
  notes?: ((round: number) => ReactNode) | undefined;
  above?: readonly string[] | undefined;
}) {
  const last = current ? rounds.length : 0;
  const first = current && rounds.length === 1 && (rounds[0]?.notes.length ?? 0) === 0;
  return (
    <div
      className="bi-rounds"
      title={t('bi.rounds.gloss', { step })}
      // The on-screen guide lights the rounds of an item that came back (the second round or later).
      data-guide={rounds.length > 1 ? 'compare' : undefined}
    >
      {first ? (
        <div className="rd on">
          <span className="rk">{t('bi.rounds.round', { n: 1 })}</span>
          <span className="rs">{t('bi.rounds.now')}</span>
          <p>{t('bi.rounds.first')}</p>
          {notes?.(1)}
        </div>
      ) : (
        [...rounds].reverse().map((r) => (
          <div key={r.round} className={r.round === last ? 'rd on' : 'rd'}>
            <span className="rh">
              <span className="rk">{t('bi.rounds.round', { n: r.round })}</span>
              {r.doer ? (
                <span className="rw">
                  · <b>{r.doer.name}</b>
                  {r.doer.profile ? (
                    <>
                      {' '}
                      <Prof profile={r.doer.profile} paren />
                    </>
                  ) : null}
                </span>
              ) : null}
            </span>
            <span className="rs">{r.round === last ? t('bi.rounds.now') : ''}</span>
            {r.notes.length ? (
              r.notes.map((n) =>
                current && r.round === last && above?.includes(n.text.trim()) ? (
                  <div key={`${n.at}:${n.kind}`} className="rn above">
                    <small>
                      {bylineOf(n)} · {t('bi.rounds.above')}
                    </small>
                  </div>
                ) : (
                  <div key={`${n.at}:${n.kind}`} className="rn">
                    <NoteText text={n.text} />
                    <small>{bylineOf(n)}</small>
                  </div>
                ),
              )
            ) : (
              <p className="none">{t('bi.rounds.none')}</p>
            )}
            {notes?.(r.round)}
          </div>
        ))
      )}
    </div>
  );
}

// Descartar: the motives as a radio, a reason always. Each motive is its closed state
// dropped__<id>; a board without motives discards to plain dropped.
export type DropChoice = { to: string; name: string };

// Discarding never touches git: the item's branch, pushed or not, stays for the person to delete.
export function dropBranchNote(branch: string | undefined): string | null {
  return branch ? t('bi.drop.branch', { branch }) : null;
}

export function DropDialog({
  open,
  item,
  choices,
  branch,
  onClose,
  onDrop,
  onSeeNew,
}: {
  open: boolean;
  item: ItemView;
  branch?: string | undefined;
  choices: readonly DropChoice[];
  onClose: () => void;
  // What it sends; the dialog stands until that answers, and stays with the words if it refuses.
  onDrop: (choice: DropChoice, reason: string) => unknown;
  // To the page, after a refusal for what it was opened on.
  onSeeNew?: () => void;
}) {
  return (
    <Dialog
      open={open}
      label={t('bi.drop.title', { id: item.id })}
      onClose={onClose}
      className="bi-dlg"
    >
      <DropForm
        key={String(open)}
        item={item}
        choices={choices}
        branch={branch}
        onClose={onClose}
        onDrop={onDrop}
        onSeeNew={onSeeNew}
      />
    </Dialog>
  );
}

function DropForm({
  item,
  choices,
  branch,
  onClose,
  onDrop,
  onSeeNew,
}: {
  item: ItemView;
  branch?: string | undefined;
  choices: readonly DropChoice[];
  onClose: () => void;
  // What it sends; the dialog stands until that answers, and stays with the words if it refuses.
  onDrop: (choice: DropChoice, reason: string) => unknown;
  onSeeNew?: (() => void) | undefined;
}) {
  const motives = choices.length > 1 || choices[0]?.to !== 'dropped';
  const [picked, setPicked] = useState<DropChoice | null>(motives ? null : (choices[0] ?? null));
  const kept = draftKeyOf(item.id, 'drop');
  const [why, setWhy] = useState(() => readDraft(draftStore(), kept));
  const [hint, setHint] = useState('');
  const [busy, setBusy] = useState(false);
  // Refused for what it was opened on: the way out is to the page, where the new one is.
  const [old, setOld] = useState(false);
  // Closed before the server answered: a refusal is said in a notice instead.
  const gone = useRef(false);
  useEffect(() => {
    gone.current = false;
    return () => {
      gone.current = true;
    };
  }, []);
  const ok = () => {
    if (busy) return;
    if (!picked) {
      setHint(t('bi.drop.pick', { list: listOr(choices.map((c) => c.name)) }));
      return;
    }
    // A motive picked among several is the reason (D-1af9f1); the box adds to it, never demands it.
    const reason = why.trim() || (motives ? picked.name : '');
    if (!reason) {
      setHint(t('bi.drop.needWhy'));
      return;
    }
    setBusy(true);
    setHint('');
    new Promise((resolve) => resolve(onDrop(picked, reason))).then(
      () => {
        dropDraft(draftStore(), kept);
        onClose();
      },
      (error: unknown) => {
        keepDraft(draftStore(), kept, why);
        const said = refusalOf(error, t('sheet.refused'));
        if (gone.current) toast({ msg: said, id: item.id, fail: `move:${item.id}` });
        setBusy(false);
        setHint(said);
        setOld(ofAnOlderRead(error));
      },
    );
  };
  return (
    <>
      <h4 data-i="">{t('bi.drop.title', { id: item.id })}</h4>
      <p className="lede" data-i="">
        {t('bi.drop.lede')}
      </p>
      {dropBranchNote(branch) ? (
        <p className="lede" data-i="">
          {dropBranchNote(branch)}
        </p>
      ) : null}
      {motives ? (
        <div data-i="">
          <span className="flab">{t('bi.drop.motive')}</span>
          <div className="radios" role="radiogroup" aria-label={t('bi.drop.motive')}>
            {choices.map((c) => (
              <ChipButton
                key={c.to}
                on={picked?.to === c.to}
                onClick={() => {
                  setPicked(c);
                  setHint('');
                }}
              >
                {c.name}
              </ChipButton>
            ))}
          </div>
        </div>
      ) : null}
      <div data-i="">
        <label className="flab" htmlFor="bi-drop-why">
          {t('bi.drop.why')}
        </label>
        <textarea
          id="bi-drop-why"
          rows={2}
          value={why}
          placeholder={t('bi.drop.placeholder')}
          onChange={(e) => {
            setWhy(e.target.value);
            setHint('');
          }}
        />
      </div>
      <p className="dhint" role="alert">
        {hint}
      </p>
      {old ? (
        <Button
          size="sm"
          onClick={() => {
            keepDraft(draftStore(), kept, why);
            onClose();
            onSeeNew?.();
          }}
        >
          {t('sheet.seeNew')}
        </Button>
      ) : null}
      <div className="dbtns" data-i="">
        <Button variant="quiet" onClick={onClose}>
          {t('common.cancel')}
        </Button>
        <Button variant="danger" disabled={busy} onClick={ok}>
          {t('bi.drop.ok')}
        </Button>
      </div>
    </>
  );
}
