import { type ReactNode, type Ref, useLayoutEffect, useRef, useState } from 'react';
import { useApp } from '../../../app/context.tsx';
import { t } from '../../../i18n/i18n.ts';
import { NodeGlyph } from '../../../lanes/NodeGlyph.tsx';
import { lookOfLinked } from '../BoardSections.tsx';
import type { WaitRow } from '../board-item.ts';

// The redesigned item page, as a skeleton: the head, what holds the item back, what was asked, the
// delivery and the decision (the decision first when there is nothing to review), then everything
// else folded under one heading. The parts come in as nodes: ItemSheet reads the item once and both
// pages draw what it read.

export type Fold = {
  key: string;
  title: string;
  // One line that says what is inside, so a closed fold never hides a problem.
  summary?: ReactNode;
  // A warning the summary carries in the warn tone.
  warn?: boolean;
  // The on-screen guide's name for this fold's summary, when a moment lights it.
  guide?: string | undefined;
  node: ReactNode;
};

// A closed fold: its title, what it holds in one line, a chevron. Open, it draws its node.
export function FoldRow({ fold }: { fold: Fold }) {
  return (
    <details className="iv2-fold" data-key={fold.key}>
      <summary data-guide={fold.guide}>
        <span className="iv2-fold-t">{fold.title}</span>
        {fold.summary ? (
          <small className={fold.warn ? 'iv2-fold-s warn' : 'iv2-fold-s'}>{fold.summary}</small>
        ) : null}
      </summary>
      <div className="iv2-fold-body">{fold.node}</div>
    </details>
  );
}

// What stops the item, at the top, before anything is read: the items it waits for, each one a way
// to it. The words say what it costs (it cannot be approved), never only that there is a link.
export function BlockedBand({
  rows,
  now,
  approving,
}: {
  rows: readonly WaitRow[];
  now: number;
  // Aprobar is offered here: only then does the band say it cannot be.
  approving: boolean;
}) {
  const app = useApp();
  const open = rows.filter((row) => row.open.length > 0);
  if (open.length === 0) return null;
  return (
    <div className="iv2-blocked" role="status" data-c>
      {open.map((row) => (
        <div key={row.kind} className="iv2-blocked-row">
          <span className="iv2-blocked-k">
            {row.kind === 'blockers' ? t('iv2.blockedBy') : t('iv2.blockedParts')}
          </span>
          <span className="iv2-blocked-l">
            {row.open.map((x) => (
              <button
                key={x.id}
                type="button"
                className="iv2-blk"
                onClick={() => app.openItem(x.id)}
              >
                <NodeGlyph look={lookOfLinked(x, now)} size={12} />
                <span className="id">{x.id}</span>
                {x.title ? <span className="iv2-blk-t">{x.title}</span> : null}
                <span className="iv2-blk-w">
                  {[row.kind === 'blockers' ? x.board : '', x.step].filter(Boolean).join(', ')}
                </span>
              </button>
            ))}
          </span>
          {approving ? (
            <span className="iv2-blocked-n">
              {t('iv2.blockedTail', { count: row.open.length })}
            </span>
          ) : null}
        </div>
      ))}
    </div>
  );
}

// A long text held to a few lines, with «show all» when that cuts it.
export function Clamp({ children }: { children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [cut, setCut] = useState(false);
  const [open, setOpen] = useState(false);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el || open) return;
    const measure = () => setCut(el.scrollHeight > el.clientHeight + 1);
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, [open]);
  return (
    <div
      className="iv2-clamp"
      data-open={open ? 'true' : undefined}
      data-cut={cut && !open ? 'true' : undefined}
    >
      <div ref={box} className="iv2-clamp-box">
        {children}
      </div>
      {cut || open ? (
        <button
          type="button"
          className="lnk iv2-clamp-more"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          {open ? t('sheet.d.lessValue') : t('sheet.d.allValue')}
        </button>
      ) : null}
    </div>
  );
}

export function ItemDesk({
  rootRef,
  head,
  blocked,
  asked,
  decision,
  decisionFirst,
  delivery,
  folds,
}: {
  rootRef: Ref<HTMLDivElement>;
  head: ReactNode;
  blocked: ReactNode;
  asked: ReactNode;
  decision: ReactNode;
  // Nothing to review (a question, a stuck item, work in progress): the decision leads.
  decisionFirst: boolean;
  delivery: ReactNode;
  folds: readonly Fold[];
}) {
  return (
    <div className="d-grid iv2" ref={rootRef}>
      <div className="iv2-head">{head}</div>
      {blocked}
      {decisionFirst ? decision : null}
      {asked}
      {delivery}
      {decisionFirst ? null : decision}
      {folds.length > 0 ? (
        <section className="iv2-more" aria-labelledby="iv2-more-h">
          <h2 id="iv2-more-h" className="iv2-sec-h">
            {t('iv2.moreInfo')}
          </h2>
          {folds.map((fold) => (
            <FoldRow key={fold.key} fold={fold} />
          ))}
        </section>
      ) : null}
    </div>
  );
}
