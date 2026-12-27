// The two lists that stand over the canvas: what a new round changed (the server's comparison),
// with what the person proposes and said before, and every box and arrow by name, which is the way
// into the diagram without a mouse.

import type { ReactNode } from 'react';
import { proposalSay } from '../components/review/diagram-say.ts';
import { NoteRow } from '../components/review/views/Notes.tsx';
import { rv } from '../components/review/words.ts';
import { t } from '../i18n/i18n.ts';
import { Icon } from '../kit/Icon.tsx';
import { markTag, mineTag } from './Box.tsx';
import type { Mine, Said } from './Card.tsx';
import type { DiagramChange } from './format.ts';
import { kindWord } from './kinds.ts';
import { type Drawn, type Target, targetOfProposal } from './model.ts';

const SIGN = { added: '+', changed: '~', moved: '~', removed: '−', retitled: '~' } as const;
const STATUS = {
  added: 'added',
  changed: 'changed',
  moved: 'changed',
  removed: 'removed',
} as const;

export const boxName = (drawn: Drawn, id: string) =>
  drawn.nodes.find((n) => n.id === id)?.label ?? id;

export const targetName = (drawn: Drawn, target: Target): string => {
  if ('node' in target) return boxName(drawn, target.node);
  const e = drawn.edges.find((x) => x.id === target.edge);
  return e ? `${boxName(drawn, e.from)} → ${boxName(drawn, e.to)}` : target.edge;
};

function Panel({
  title,
  onClose,
  head,
  children,
}: {
  title: string;
  onClose: () => void;
  head?: ReactNode;
  children: ReactNode;
}) {
  return (
    <aside className="dl-panel dl-float" aria-label={title}>
      <header>
        <h2>{title}</h2>
        <button type="button" className="dl-x" aria-label={t('live.closeList')} onClick={onClose}>
          <Icon name="close" />
        </button>
        {head}
      </header>
      <div className="dl-panel-body">{children}</div>
    </aside>
  );
}

export type ChangeRow = {
  key: string;
  // A change of how it is told is listed as the title's is.
  change: Exclude<DiagramChange['change'], 'form'>;
  text: string;
  sub?: string;
  target?: Target;
};

const GROUPS = ['changed', 'added', 'removed'] as const;
// Past this, what was removed is folded: a long run of struck names says little more than its count.
const FOLD_OVER = 8;

// The server's changes, each in words with the names the drawing has; `before` names the zones a
// box left.
export function changeRows(
  changes: readonly DiagramChange[],
  drawn: Drawn,
  before: Drawn['zones'] = [],
): ChangeRow[] {
  const zone = (id: string | undefined, zones: Drawn['zones']) =>
    id === undefined ? t('live.noZone') : (zones.find((z) => z.id === id)?.label ?? id);
  return changes.map((c, at): ChangeRow => {
    if (c.change === 'retitled')
      return { key: 'title', change: c.change, text: t('live.retitled') };
    if (c.change === 'form') {
      // Its place in the list: a note read from Mermaid and edited is one removed and one added
      // under the same number.
      const key = `form:${c.what}:${c.id}:${at}`;
      if (c.what === 'order' || c.what === 'boxes') {
        const target: Target = c.what === 'order' ? { edge: c.id ?? '' } : { node: c.id ?? '' };
        return {
          key,
          change: 'changed',
          text: targetName(drawn, target),
          sub: t('live.field.order'),
          target,
        };
      }
      const what = c.what === 'view' ? 'live.reshaped' : (`live.reshaped.${c.what}` as const);
      return { key, change: 'retitled', text: t(what) };
    }
    const key = `${c.change}:${c.what}:${c.id}`;
    if (c.what === 'zone') {
      const label = drawn.zones.find((z) => z.id === c.id)?.label ?? c.id;
      return { key, change: c.change, text: t('live.zoneNamed', { name: label }) };
    }
    let target: Target = { node: c.id };
    if (c.what === 'connection') {
      // A removed arrow may stand under another number than it had (model.ts).
      const ghost = c.change === 'removed' && drawn.edges.some((e) => e.id === `was:${c.id}`);
      target = { edge: ghost ? `was:${c.id}` : c.id };
    }
    const movedTo = (from: string | undefined, to: string | undefined) =>
      t('live.movedZone', {
        from: zone(from, [...before, ...drawn.zones]),
        to: zone(to, drawn.zones),
      });
    const sub =
      c.change === 'changed'
        ? c.fields
            .map((f) =>
              f.field === 'label' && f.before !== undefined
                ? t('live.was', { what: f.before })
                : f.field === 'zone'
                  ? movedTo(f.before, f.after)
                  : t(`live.field.${f.field as 'label'}`),
            )
            .join(', ')
        : c.change === 'moved'
          ? movedTo(c.from, c.to)
          : undefined;
    return {
      key,
      change: c.change,
      text: targetName(drawn, target),
      ...(sub ? { sub } : {}),
      target,
    };
  });
}

type ChangesProps = {
  rows: readonly ChangeRow[];
  // Why there is no comparison to show, when there is not.
  lost?: string | undefined;
  compared: boolean;
  mine: readonly Mine[];
  earlier: readonly Said[];
  drawn: Drawn;
  dim: boolean;
  onDim: (on: boolean) => void;
  onGo: (t: Target) => void;
  onWithdraw: (note: number) => void;
  onClose: () => void;
};

export function ChangesPanel(props: ChangesProps) {
  const { rows, lost, compared, mine, earlier, drawn } = props;
  return (
    <Panel
      title={t('live.changesTitle')}
      onClose={props.onClose}
      head={
        rows.length ? (
          <label className="dl-switch">
            <input
              type="checkbox"
              checked={props.dim}
              onChange={(e) => props.onDim(e.target.checked)}
            />
            {t('live.dim')}
          </label>
        ) : null
      }
    >
      {lost ? <p className="dl-hint">{lost}</p> : null}
      {rows.length ? (
        GROUPS.map((group) => {
          const own = rows.filter(
            (r) => (r.change === 'retitled' ? 'changed' : STATUS[r.change]) === group,
          );
          if (!own.length) return null;
          const list = (
            <ul key="list" className="dl-changed">
              {own.map((r) => (
                <li key={r.key} data-mark={group}>
                  <button
                    type="button"
                    disabled={!r.target}
                    onClick={() => r.target && props.onGo(r.target)}
                  >
                    <span className="dl-sign" aria-hidden="true">
                      {SIGN[r.change]}
                    </span>
                    <span className="visually-hidden">
                      {r.change === 'retitled' ? '' : markTag(group).slice(2)}
                    </span>
                    <span>
                      <b>{r.text}</b>
                      {r.sub ? <i>{r.sub}</i> : null}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          );
          const head = (
            <>
              {t(`live.group.${group}`)} <span className="dl-count">{own.length}</span>
            </>
          );
          return group === 'removed' && own.length > FOLD_OVER ? (
            <details key={group} className="dl-group">
              <summary>{head}</summary>
              {list}
            </details>
          ) : (
            <section key={group} className="dl-group">
              <h3>{head}</h3>
              {list}
            </section>
          );
        })
      ) : compared && !lost ? (
        <p className="dl-hint">{rv('diagram.same')}</p>
      ) : null}
      {mine.length ? (
        <>
          <h3>{t('live.yours')}</h3>
          <ul className="dl-asked">
            {mine.map((m) => {
              const target = targetOfProposal(m.proposal);
              return (
                <li key={m.note} className="dl-mine">
                  <button
                    type="button"
                    disabled={!target}
                    onClick={() => target && props.onGo(target)}
                  >
                    {proposalSay(m.proposal)}
                  </button>
                  {m.sent || m.fixed ? null : (
                    <button type="button" onClick={() => props.onWithdraw(m.note)}>
                      {t('live.card.undo')}
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        </>
      ) : null}
      {earlier.length ? (
        <>
          <h3>{t('live.earlierNotes')}</h3>
          {/* Said as the review says a note of before, wherever it stands. */}
          {earlier.map((n) => {
            const { target } = n;
            return (
              <NoteRow
                key={n.id}
                number={n.number}
                text={n.text}
                earlier={n.earlier}
                stale={!!n.stale}
                there={n.there}
                where={target ? targetName(drawn, target) : n.where}
                onShow={target ? () => props.onGo(target) : undefined}
              />
            );
          })}
        </>
      ) : null}
    </Panel>
  );
}

export function ListPanel({
  drawn,
  onGo,
  onClose,
}: {
  drawn: Drawn;
  onGo: (t: Target) => void;
  onClose: () => void;
}) {
  const zoneName = (id: string | undefined) =>
    drawn.zones.find((z) => z.id === id)?.label ?? t('live.noZone');
  return (
    <Panel title={t('live.listTitle')} onClose={onClose}>
      <h3>{t(drawn.form === 'sequence' ? 'live.listParticipants' : 'live.listBoxes')}</h3>
      <ul className="dl-names">
        {drawn.nodes.map((n) => (
          <li key={n.id}>
            <button type="button" onClick={() => onGo({ node: n.id })}>
              <b>{n.label}</b>
              <i>
                {[
                  n.when,
                  n.row,
                  kindWord(n.kind),
                  zoneName(n.zone),
                  n.mark && markTag(n.mark),
                  mineTag(n),
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </i>
            </button>
          </li>
        ))}
      </ul>
      {drawn.edges.length ? (
        <h3>{t(drawn.form === 'sequence' ? 'live.listMessages' : 'live.listEdges')}</h3>
      ) : null}
      <ul className="dl-names">
        {drawn.edges.map((e, i) => (
          <li key={e.id}>
            <button type="button" onClick={() => onGo({ edge: e.id })}>
              <b>
                {drawn.form === 'sequence' ? `${i + 1}. ` : ''}
                {targetName(drawn, { edge: e.id })}
              </b>
              <i>{[e.label, e.mark && markTag(e.mark), mineTag(e)].filter(Boolean).join(' · ')}</i>
            </button>
          </li>
        ))}
      </ul>
      {drawn.notes?.length ? (
        <ul className="dl-names">
          {drawn.notes.map((n, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: the notes of one file, never reordered
            <li key={i}>
              <p>
                <b>{n.over.map((id) => boxName(drawn, id)).join(', ')}</b>
                <i>{n.text}</i>
              </p>
            </li>
          ))}
        </ul>
      ) : null}
    </Panel>
  );
}
