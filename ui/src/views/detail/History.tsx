import { useLayoutEffect, useRef } from 'react';
import { Prof } from '../../components/Prof.tsx';
import { t } from '../../i18n/i18n.ts';
import { arrivedSince, type Seen } from '../../motion/arrivals.ts';
import { growLane } from '../../motion/grow.ts';
import type { ItemEvent } from '../../types.ts';
import type { HistoryLine } from './history.ts';
import { decisionHeld } from './item-motion.ts';

// What the person typed comes back to them already read: a note of theirs, a field they filled.
const echoed = (e: ItemEvent) =>
  e.actor.kind === 'human' && (e.type === 'updated' || e.type.startsWith('note_'));

// History (SPEC §10.3, mock:638-649): one lane with dots, mono times, the words, any quote in italic
// serif, who under it. For an event that arrives while the item is open, the lane grows to it.
export function History({
  lines,
  id,
  events,
  offline,
}: {
  lines: HistoryLine[];
  id: string;
  events: readonly ItemEvent[];
  offline: boolean;
}) {
  const seen = useRef<Seen | null>(null);
  const list = useRef<HTMLOListElement>(null);
  const stop = useRef<() => void>(undefined);
  // biome-ignore lint/correctness/useExhaustiveDependencies: once per item
  useLayoutEffect(() => () => stop.current?.(), [id]);
  useLayoutEffect(() => {
    const look = arrivedSince(seen.current, { id, events, offline });
    seen.current = look.seen;
    const ol = list.current;
    if (!ol || look.arrived.length === 0) return;
    const news = new Set(look.arrived.filter((e) => !echoed(e)).map((e) => e.id));
    const fresh = [...ol.querySelectorAll<HTMLElement>('li[data-ev]')].filter((li) =>
      news.has(Number(li.dataset.ev)),
    );
    if (fresh.length === 0) return;
    stop.current?.();
    stop.current = growLane(ol, fresh, decisionHeld(id));
  });
  return (
    <div className="d-hist" data-c>
      <section className="d-sec hist" data-key="history">
        <div className="margin-label">
          {t('sheet.hist.title')}
          <span>{t('detail.events', { count: lines.length })}</span>
        </div>
        <ol className="tl" ref={list}>
          {lines.map((l) => (
            <li
              key={l.id}
              data-ev={l.id}
              className={l.dot === 'agent' ? undefined : l.dot === 'note' ? 'nt' : l.dot}
            >
              <i className="dt" />
              <span className="tm">{l.when}</span>
              <span className="tx">
                {l.text}
                {l.quote ? <q>{l.quote}</q> : null}
                <small>
                  {l.who}
                  {l.profile ? (
                    <>
                      {' '}
                      <Prof profile={l.profile} />
                    </>
                  ) : null}
                  {l.open ? (
                    <>
                      {l.who ? ' · ' : null}
                      <span className="nt-un">{t('notes.open')}</span>
                    </>
                  ) : null}
                </small>
              </span>
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}
