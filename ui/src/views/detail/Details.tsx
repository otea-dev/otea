import { type ReactNode, useLayoutEffect, useRef, useState } from 'react';
import { clockOf } from '../../activity.ts';
import { Prof } from '../../components/Prof.tsx';
import { leaseLeftText, whenText } from '../../derive/when.ts';
import { externalUrl, externalUrls, gateRows } from '../../gates.ts';
import { t } from '../../i18n/i18n.ts';
import { TypeIcon } from '../../icons/TypeIcon.tsx';
import { detailBlocks, type PlacedValue, slotData } from '../../item-types.ts';
import { AgentMark, Icon, Swap } from '../../kit/index.ts';
import { moduleFor } from '../../modules/registry.ts';
import { C } from '../../motion/curves.ts';
import { reduced } from '../../motion/reduced.ts';
import { hushLine, noticeLine, sessionWord } from '../../notice.ts';
import { type Agent, actedWith } from '../../presence.ts';
import { typeWord } from '../../preset-words.ts';
import type { ItemView, TypeView } from '../../types.ts';
import { spanText } from '../toca/words.ts';
import { ClampValue } from './ClampValue.tsx';
import { doerOf, type Facts } from './facts.ts';
import { DETAILS_SHOWN, moreOf } from './frame.ts';

// Details (SPEC §10.3, mock:2703-2720): who does it, who reviews, the lease, the type, the type's
// side fields, the board, who created it, when it changed, its parent, its gates. Stacked: an
// auto-fill grid between hairlines; aside: a list under the serif label, five then "N more", whose
// height glides as the rest resolve.

type Cell = {
  label: string;
  value: ReactNode;
  cls?: string;
  slot?: Record<string, string>;
  key?: string;
};

// Each cell keyed by its label, a repeated label by its place among its namesakes.
const keyed = (cells: Cell[]): (Cell & { key: string })[] => {
  const seen = new Map<string, number>();
  return cells.map((c) => {
    const n = seen.get(c.label) ?? 0;
    seen.set(c.label, n + 1);
    return { ...c, key: n ? `${c.label}#${n}` : c.label };
  });
};

export function Value({ placed }: { placed: PlacedValue }) {
  const url = externalUrl(placed.value);
  const urls = externalUrls(placed.value);
  // An empty list (a checklist with nothing ticked) is as empty as no value.
  if (placed.value === '' || placed.value === '[]') return <>—</>;
  // A field of sources holds several addresses: each one a link, one under another.
  if (urls && urls.length > 1)
    return (
      <span className="detail-exts">
        {urls.map((each) => (
          <a
            key={each}
            className="detail-ext"
            href={each}
            target="_blank"
            rel="noreferrer noopener"
          >
            {each.replace(/^https?:\/\//, '')}
            <Icon name="external" />
          </a>
        ))}
      </span>
    );
  if (url)
    return (
      <a className="detail-ext" href={url} target="_blank" rel="noreferrer noopener">
        {url.replace(/^https?:\/\//, '')}
        <Icon name="external" />
      </a>
    );
  const { Detail } = moduleFor(placed.field.module);
  return <Detail field={placed.field} value={placed.value} />;
}

export function detailCells(o: {
  item: ItemView;
  type: TypeView | undefined;
  facts: Facts;
  own: boolean;
  now: number;
  // On a board: who reviews the step it is on (the step engine's word), and no preset gate rows
  // (the branch strip says them).
  // Once the item is closed, who approved it, as its moves say (null: nobody reviewed it).
  board?:
    | {
        reviewer: 'you' | 'none' | 'any';
        reviewedBy?: { kind: 'human' | 'agent'; name: string } | null;
        // The agent that relayed the approval as the person's word: not the person's own.
        relayedBy?: string;
      }
    | undefined;
  agents?: readonly Agent[] | null | undefined;
  // How many types its board holds: the type is said only where there are several (with one it
  // repeats what the board's items are, beside a field such as Qué es).
  types?: number | undefined;
}): (Cell & { key: string })[] {
  const { item, type, facts, now } = o;
  const you = t('sheet.d.you');
  // The profile the doer acted with on this item (agents mock §5), else the one it declares now.
  // On the agent's turn the facts name who has it or whose step it is; otherwise only an agent
  // that took or moved the item did it (a relayed drop is not doing it, UI3-8).
  const doerName = item.turn === 'agent' ? facts.agent : doerOf(facts.agent, item.events);
  const doerProfile = doerName ? actedWith(doerName, item.events, o.agents) : null;
  const doer: Cell = o.own
    ? { label: t('sheet.d.doer'), value: you, cls: 'you' }
    : {
        label: t('sheet.d.doer'),
        value: doerName ? (
          <>
            <AgentMark name={doerName} decorative />
            {doerName}
            {doerProfile ? <Prof profile={doerProfile} small /> : null}
          </>
        ) : (
          '—'
        ),
      };
  // Who holds it and for how long (P2S-10): the time its lease has left, never the item's age; while
  // its question waits for you, the item stays the asker's whatever the lease says.
  const left = leaseLeftText(item.lease, now);
  const said = noticeLine(item);
  const hushed = hushLine(item, now);
  const lease: Cell = {
    label: t('sheet.d.lease'),
    value: item.lease ? (
      item.asks ? (
        t('sheet.d.leaseAsks', { agent: item.lease.holder })
      ) : said ? (
        t('sheet.d.leaseLeft', { agent: item.lease.holder, time: said })
      ) : hushed ? (
        t('sheet.d.leaseLeft', { agent: item.lease.holder, time: hushed })
      ) : left ? (
        t('sheet.d.leaseLeft', { agent: item.lease.holder, time: left })
      ) : (
        <span className="warn">{t('sheet.d.expired')}</span>
      )
    ) : item.expiredLease?.gone ? (
      <span className={item.expiredLease.connected ? undefined : 'warn'}>
        {t('when.gone', { time: clockOf(Date.parse(item.expiredLease.expiresAt)) })}
      </span>
    ) : item.expiredLease?.connected ? (
      <span>{t('when.lapsed')}</span>
    ) : item.expiredLease ? (
      <span className="warn">
        {t('sheet.d.expiredQuiet', {
          agent: item.expiredLease.holder,
          time: spanText(now - Date.parse(item.expiredLease.expiresAt)),
          session: sessionWord(item.expiredLease.session),
        })}
      </span>
    ) : (
      '—'
    ),
  };
  const { head, side, primary, sections } = detailBlocks(type, item.fields);
  // One-line fields read here; the prose ones are the body's.
  const short = [...primary, ...(sections ?? []).flatMap((x) => x.blocks)].flatMap((b) =>
    b.kind === 'fields' ? b.values.filter((v) => v.field.module !== 'markdown') : [],
  );
  const fields: Cell[] = [
    // A board's long text is the body's, wherever its layout keeps it.
    ...head.filter((v) => !o.board || v.field.module !== 'markdown'),
    ...short,
    ...side.flatMap((b) => (b.kind === 'fields' ? b.values : [])),
  ].map((p) => ({
    label: p.label,
    value: (
      <ClampValue>
        <Value placed={p} />
      </ClampValue>
    ),
    slot: slotData(p.at),
  }));
  const parent = item.relations.find((r) => r.kind === 'parent');
  const created = item.createdBy;
  const gates = o.board ? [] : gateRows(type, item.state, item.gates);
  const approved = o.board?.reviewedBy;
  const reviewer: Cell =
    approved !== undefined
      ? approved === null
        ? { label: t('sheet.d.reviewer'), value: '—' }
        : o.board?.relayedBy !== undefined
          ? {
              label: t('sheet.d.reviewer'),
              value: t('sheet.d.relayedBy', { agent: o.board.relayedBy }),
            }
          : approved.kind === 'human'
            ? { label: t('sheet.d.reviewer'), value: you, cls: 'you' }
            : {
                label: t('sheet.d.reviewer'),
                value: (
                  <>
                    <AgentMark name={approved.name} decorative />
                    {approved.name}
                  </>
                ),
              }
      : !o.board || o.board.reviewer === 'you'
        ? { label: t('sheet.d.reviewer'), value: you, cls: 'you' }
        : o.board.reviewer === 'none'
          ? { label: t('sheet.d.reviewer'), value: t('sheet.d.nobody') }
          : { label: t('sheet.d.reviewer'), value: t('sheet.d.anotherAgent') };
  return keyed([
    doer,
    reviewer,
    lease,
    ...((o.types ?? 1) > 1
      ? [
          {
            label: t('sheet.d.type'),
            value: (
              <>
                <TypeIcon name={type?.icon} size={14} />
                {typeWord(type, item.type)}
              </>
            ),
          },
        ]
      : []),
    ...fields,
    { label: t('sheet.d.board'), value: item.collection },
    {
      label: t('sheet.d.createdBy'),
      value: created.kind === 'human' ? t('sheet.d.youLower') : created.name,
    },
    { label: t('sheet.d.updated'), value: whenText({ ...item, turn: 'none' }, now).text },
    ...(parent
      ? [
          {
            label: t('sheet.d.parent'),
            value: (
              <a className="id" href={`#${encodeURIComponent(parent.id)}`}>
                {parent.id}
              </a>
            ),
          },
        ]
      : []),
    ...gates.map((g) => ({
      label: g.action,
      value: (
        <span className={g.allowed ? undefined : 'warn'}>
          {t(g.allowed ? 'gate.allowedShort' : 'gate.blockedShort')}
        </span>
      ),
    })),
  ]);
}

export function Details({ cells, k }: { cells: (Cell & { key: string })[]; k: string }) {
  const [all, setAll] = useState(false);
  const list = useRef<HTMLDListElement>(null);
  const h0 = useRef<number | null>(null);
  const more = moreOf(cells.length);
  useLayoutEffect(() => {
    const el = list.current;
    const from = h0.current;
    h0.current = null;
    if (!el || from == null || reduced()) return;
    const to = el.offsetHeight;
    el.animate(
      [
        { height: `${from}px`, overflow: 'hidden' },
        { height: `${to}px`, overflow: 'hidden' },
      ],
      {
        duration: 440,
        easing: C.settle,
      },
    );
    if (all)
      el.querySelectorAll(':scope > div.cut').forEach((c, i) => {
        c.animate(
          [
            { opacity: 0, transform: 'translateY(-4px)' },
            { opacity: 1, transform: 'none' },
          ],
          { duration: 380, delay: 80 + 34 * Math.min(i, 5), easing: C.glide, fill: 'backwards' },
        );
      });
  }, [all]);
  return (
    <div className="d-details" data-c>
      <div className="dlab">{t('sheet.d.title')}</div>
      <Swap k={k} as="div" dy={3}>
        <dl ref={list} className={all ? 'dlist all' : 'dlist'}>
          {cells.map((c, i) => (
            <div key={c.key} className={i >= DETAILS_SHOWN ? 'cut' : undefined} {...c.slot}>
              <dt>{c.label}</dt>
              <dd className={c.cls}>{c.value}</dd>
            </div>
          ))}
          {more > 0 ? (
            <button
              type="button"
              className="more-t"
              aria-expanded={all}
              onClick={() => {
                h0.current = list.current?.offsetHeight ?? null;
                setAll(!all);
              }}
            >
              {all ? t('sheet.d.fewer') : t('sheet.d.more', { count: more })}
            </button>
          ) : null}
        </dl>
      </Swap>
    </div>
  );
}
