import { useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useFileUrl } from '../../../evidence-files.ts';
import { Icon } from '../../../kit/Icon.tsx';
import { diffText } from '../../../text-diff.ts';
import { ItemReview } from '../../evidence/item-evidence.ts';
import type { OpenPdf } from '../../evidence/pdf-engine.ts';
import { diffSync } from '../../viewer/diff.ts';
import { composing, placeAsked, type ReviewApi, ReviewContext, useReview } from '../context.tsx';
import { fileRound, type ReviewItem } from '../model.ts';
import type { ReviewNote, Side } from '../notes.ts';
import { plainMarks } from '../redline.ts';
import { fetchBytes } from '../use-text.ts';
import { rv } from '../words.ts';
import { mv } from '../words-media.ts';
import { Unreadable } from './CantShow.tsx';
import { PictureView, type Src } from './PictureView.tsx';
import { listOrder, type PageChange, type PagePair, pageText, pairPages } from './pdf-compare.ts';
import { useHidden } from './use-hidden.ts';

// A PDF at its best: the pages as pictures with the same zoom and ways of comparing as a capture, the
// pages that changed listed first, the words of a page that changed marked, and a note on a point or a
// zone of a page. A forty-page document stays light: only the pictures of the page shown and of the
// ones next to it are kept.

type Docs = { after: OpenPdf; before: OpenPdf | undefined };
// One line of the list: a page of this round, or one of the round before that was taken out.
type Entry = {
  key: string;
  after: number | null;
  before: number | null;
  change: PageChange | 'removed';
};
type Shots = { after?: string; before?: string };

const SCALE = 1.4;
// The scale a page is drawn at only to know whether it changed.
const PROBE = 0.5;
// The share of a page's pixels at or under which its change is a minimal one.
const TINY = 0.0008;
export const COMPARE_LIMIT = 200;
// How many pages on each side of the one shown keep their pictures.
const NEAR = 1;
// The most pixels a page is ever drawn at, however large its paper.
const MAX_CANVAS = 8_000_000;

async function render(doc: OpenPdf, page: number, canvas: HTMLCanvasElement, scale: number) {
  const size = doc.pages[page];
  // The engine draws at the screen's density too (pdf-engine.ts).
  const dpr = Math.min(window.devicePixelRatio || 1, 3);
  const most = size ? Math.sqrt(MAX_CANVAS / (size.width * size.height)) / dpr : scale;
  await doc.draw(page, canvas, Math.min(scale, most));
  return canvas;
}

async function pictureOf(doc: OpenPdf, page: number): Promise<string> {
  const canvas = await render(doc, page, document.createElement('canvas'), SCALE);
  const blob = await new Promise<Blob>((done, fail) =>
    canvas.toBlob((b) => (b ? done(b) : fail(new Error('no page'))), 'image/png'),
  );
  // The canvas's own memory and what the engine keeps of the page go now.
  canvas.width = 0;
  await doc.forget(page);
  return URL.createObjectURL(blob);
}

// What a page is: its words and its picture, small. Equal signatures are equal pages.
async function signature(doc: OpenPdf, page: number, canvas: HTMLCanvasElement) {
  const text = pageText(await doc.text(page));
  await render(doc, page, canvas, PROBE);
  await doc.forget(page);
  let hash = 2166136261;
  const data =
    canvas.width > 0
      ? canvas.getContext('2d')?.getImageData(0, 0, canvas.width, canvas.height).data
      : undefined;
  if (data) for (let i = 0; i < data.length; i++) hash = Math.imul(hash ^ (data[i] ?? 0), 16777619);
  return { text, sign: `${canvas.width}x${canvas.height}:${hash >>> 0}:${text}` };
}

// Whether two drawings of a page differ in so few pixels that a look would not find the change.
async function barely(
  before: OpenPdf,
  was: number,
  a: HTMLCanvasElement,
  after: OpenPdf,
  is: number,
  b: HTMLCanvasElement,
): Promise<boolean> {
  await render(before, was, a, PROBE);
  await before.forget(was);
  await render(after, is, b, PROBE);
  await after.forget(is);
  if (a.width !== b.width || a.height !== b.height) return false;
  const pixels = (c: HTMLCanvasElement) =>
    c.width > 0 ? c.getContext('2d')?.getImageData(0, 0, c.width, c.height).data : undefined;
  const [old, now] = [pixels(a), pixels(b)];
  if (!old || !now) return false;
  const diff = diffSync({ a: old, b: now, w: a.width, h: a.height });
  return diff.changed / diff.total <= TINY;
}

const pageOf = (entry: Entry, side: Side) => (side === 'before' ? entry.before : entry.after);

// How many pages a card holds one under another; past them the whole view is the way to see them.
const CARD_PAGES = 20;

// `compact`: a card of the phone's column, its changed pages one under another.
export function PdfView({ item, compact = false }: { item: ReviewItem; compact?: boolean }) {
  const review = useReview();
  const { roundOf } = useContext(ItemReview);
  const [cardSide, setCardSide] = useState<Side>('after');
  // The phone's sheet of pages, over the whole view.
  const [listOpen, setListOpen] = useState(false);
  const fileUrl = useFileUrl();
  const [docs, setDocs] = useState<Docs | null>(null);
  const [failed, setFailed] = useState(false);
  const [tries, setTries] = useState(0);
  const [done, setDone] = useState(0);
  const [compared, setCompared] = useState<{
    pages: PagePair[];
    removed: number[];
    texts: { before: string[]; after: string[] };
  } | null>(null);
  const [at, setAt] = useState<string | null>(null);
  const [onlyChanged, setOnlyChanged] = useState(!!item.before);
  const [way, setWay] = useState<'pictures' | 'redline'>('pictures');
  const [shots, setShots] = useState<ReadonlyMap<string, Shots>>(new Map());
  const kept = useRef(new Map<string, Shots>());

  const afterUrl = fileUrl(item.after);
  const beforeUrl = item.before ? fileUrl(item.before) : undefined;
  // biome-ignore lint/correctness/useExhaustiveDependencies: `tries` only asks again
  useEffect(() => {
    let live = true;
    const open: OpenPdf[] = [];
    setDocs(null);
    setCompared(null);
    setFailed(false);
    (async () => {
      const { openPdf } = await import('../../evidence/pdf-engine.ts');
      const after = await openPdf(await fetchBytes(afterUrl));
      open.push(after);
      const before = beforeUrl ? await openPdf(await fetchBytes(beforeUrl)) : undefined;
      if (before) open.push(before);
      if (live) setDocs({ after, before });
      else for (const d of open) d.close();
    })().catch(() => live && setFailed(true));
    return () => {
      live = false;
      for (const d of open) d.close();
    };
  }, [afterUrl, beforeUrl, tries]);

  // Which pages changed: each read and drawn small, one at a time, then matched.
  useEffect(() => {
    if (!docs?.before) return;
    const { after, before } = docs;
    let live = true;
    const canvas = document.createElement('canvas');
    (async () => {
      const read = async (doc: OpenPdf, count: number) => {
        const out: { text: string; sign: string }[] = [];
        for (let i = 0; i < count && live; i++) {
          out.push(await signature(doc, i, canvas));
          setDone((n) => n + 1);
          await new Promise((ok) => window.setTimeout(ok, 0));
        }
        return out;
      };
      setDone(0);
      const old = await read(before, Math.min(before.pages.length, COMPARE_LIMIT));
      const now = await read(after, Math.min(after.pages.length, COMPARE_LIMIT));
      if (!live) return;
      const paired = pairPages(old, now, {
        before: before.pages.length > COMPARE_LIMIT,
        after: after.pages.length > COMPARE_LIMIT,
      });
      // The words the same and the drawing not: how little of the page differs is said of it.
      const other = document.createElement('canvas');
      for (const pair of paired.pages) {
        if (pair.change !== 'changed' || pair.before === null) continue;
        if (old[pair.before]?.text !== now[pair.after]?.text) continue;
        if (await barely(before, pair.before, other, after, pair.after, canvas)) {
          pair.change = 'minimal';
        }
        if (!live) return;
      }
      canvas.width = 0;
      other.width = 0;
      setCompared({
        ...paired,
        texts: { before: old.map((p) => p.text), after: now.map((p) => p.text) },
      });
    })().catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [docs]);

  const total = docs?.after.pages.length ?? 0;
  const entries: Entry[] = useMemo(() => {
    if (!docs) return [];
    if (!compared) {
      return Array.from({ length: docs.after.pages.length }, (_, i) => ({
        key: `a${i}`,
        after: i,
        before: null,
        change: 'same' as const,
      }));
    }
    // Past the limit nothing was compared; those pages are listed and open all the same.
    const past = Array.from(
      { length: Math.max(0, docs.after.pages.length - compared.pages.length) },
      (_, i) => ({
        after: compared.pages.length + i,
        before: null,
        change: 'uncompared' as const,
      }),
    );
    const pairs = listOrder([...compared.pages, ...past]).map((p) => ({
      key: `a${p.after}`,
      ...p,
    }));
    const gone = compared.removed.map((i) => ({
      key: `b${i}`,
      after: null,
      before: i,
      change: 'removed' as const,
    }));
    const moved = pairs.filter((p) => p.change !== 'same' && p.change !== 'uncompared');
    return [...moved, ...gone, ...pairs.filter((p) => !moved.includes(p))];
  }, [docs, compared]);
  const moved = entries.filter((e) => e.change !== 'same');
  const list = compared && onlyChanged && moved.length > 0 ? moved : entries;
  // Until the pages are matched nothing is shown of a document with an earlier round: the first page
  // to see is the first that changed.
  const waiting = !!docs?.before && !compared;
  const current = waiting ? undefined : (list.find((e) => e.key === at) ?? list[0]);
  const index = current ? list.indexOf(current) : -1;

  const uncompared = moved.filter((e) => e.change === 'uncompared').length;
  const changedCount = moved.length - uncompared;
  // One idea in words for the rail: the pages that changed, else how many there are; the ones not
  // compared are always said.
  const sizeWord = !docs
    ? ''
    : [
        compared && changedCount > 0
          ? rv('pdf.changedPages', { count: changedCount })
          : rv('pdf.pages', { count: total }),
        ...(uncompared ? [mv('pdf.uncomparedPages', { count: uncompared })] : []),
      ].join(' · ');
  // biome-ignore lint/correctness/useExhaustiveDependencies: said when the size is known
  useEffect(() => {
    if (sizeWord) review.size(item, sizeWord);
  }, [sizeWord]);

  // The pictures of the page shown and of its neighbours; the rest are let go, and all of them while
  // the tab is hidden.
  const hidden = useHidden();
  const near = list.slice(Math.max(0, index - NEAR), index + NEAR + 1);
  const card = !compact || waiting || hidden ? [] : list.slice(0, CARD_PAGES);
  const around = current && !hidden ? [current, ...near.filter((e) => e !== current)] : [];
  const wanted = compact ? card : around;
  const wantedKey = wanted.map((e) => e.key).join();
  // biome-ignore lint/correctness/useExhaustiveDependencies: when the pages near the one shown change
  useEffect(() => {
    if (!docs) return;
    let live = true;
    const publish = () => setShots(new Map(kept.current));
    const release = (shot: Shots) => {
      if (shot.after) URL.revokeObjectURL(shot.after);
      if (shot.before) URL.revokeObjectURL(shot.before);
    };
    for (const [key, shot] of kept.current) {
      if (wanted.some((e) => e.key === key)) continue;
      release(shot);
      kept.current.delete(key);
    }
    publish();
    (async () => {
      for (const entry of wanted) {
        if (!live) return;
        if (kept.current.has(entry.key)) continue;
        const shot: Shots = {
          ...(entry.after === null ? {} : { after: await pictureOf(docs.after, entry.after) }),
          ...(entry.before === null || !docs.before
            ? {}
            : { before: await pictureOf(docs.before, entry.before) }),
        };
        // Asked for something else meanwhile, or made twice: these are not kept.
        if (!live || kept.current.has(entry.key)) release(shot);
        else {
          kept.current.set(entry.key, shot);
          publish();
        }
      }
    })().catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [docs, wantedKey]);
  useEffect(
    () => () => {
      for (const shot of kept.current.values()) {
        if (shot.after) URL.revokeObjectURL(shot.after);
        if (shot.before) URL.revokeObjectURL(shot.before);
      }
      kept.current.clear();
    },
    [],
  );

  const go = (dir: 1 | -1) => {
    const next = list[Math.min(list.length - 1, Math.max(0, index + dir))];
    if (next) setAt(next.key);
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest?.('input, textarea') || composing()) return;
      if (e.key === 'PageDown' || e.key === 'PageUp') {
        e.preventDefault();
        e.stopPropagation();
        go(e.key === 'PageDown' ? 1 : -1);
      }
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  });

  // A note chosen in the list, or cited on the page, brings its page into sight.
  // biome-ignore lint/correctness/useExhaustiveDependencies: on the place asked for, once read
  useEffect(() => {
    const asked = placeAsked(review.focus, review.notesOf(item));
    if (asked?.t !== 'zone' || !asked.page) return;
    const { page, side } = asked;
    const entry = entries.find((e) => pageOf(e, side ?? 'after') === page - 1);
    if (!entry) return;
    setOnlyChanged(false);
    setWay('pictures');
    setAt(entry.key);
  }, [review.focus, compared]);

  // Seen by the person: a page is drawn on the screen (its picture, or its words marked) and every
  // page could be compared. A cut document never counts.
  const [pictures, setPictures] = useState(0);
  // A card holds every page listed: all of them have to be drawn, and none left out of it.
  const cardDrawn =
    card.length > 0 && card.length === list.length && card.every((e) => shots.has(e.key));
  const pageOnScreen =
    !!current &&
    uncompared === 0 &&
    (compact
      ? cardDrawn
      : way === 'redline' && compared && current.change !== 'uncompared'
        ? true
        : pictures > 0);
  const { showing: report } = review;
  useEffect(
    () => (pageOnScreen ? report(item.after.id) : undefined),
    [pageOnScreen, report, item.after.id],
  );

  // The picture tools know one page number for the two sides. A note on the earlier round keeps that
  // round's own page and file, and is shown where that page is.
  const pictureApi: ReviewApi = {
    ...review,
    // The pictures of a page are of this view: it says itself when the file was seen.
    showing: () => {
      setPictures((n) => n + 1);
      return () => setPictures((n) => n - 1);
    },
    pin: (on, evidence, anchor) => {
      if (anchor.t !== 'zone' || anchor.side !== 'before' || !current || current.before === null) {
        return review.pin(on, evidence, anchor);
      }
      review.pin(on, item.before ?? evidence, { ...anchor, page: current.before + 1 });
    },
    notesOf: (on) =>
      review.notesOf(on).map((n): ReviewNote => {
        const a = n.anchor;
        if (a.t !== 'zone' || a.side !== 'before' || !current) return n;
        if (current.before === null || current.after === null || a.page !== current.before + 1) {
          // Another page of the earlier round: never drawn on this one.
          return current.after === null ? n : { ...n, anchor: { ...a, page: -1 } };
        }
        return { ...n, anchor: { ...a, page: current.after + 1 } };
      }),
  };

  if (failed)
    return (
      <Unreadable
        file={item.after.id}
        name={item.after.filename}
        onRetry={() => setTries((n) => n + 1)}
      />
    );
  if (!docs) return <p className="rv-wait">{rv('pdf.loading')}</p>;
  const shot = current ? shots.get(current.key) : undefined;
  // A file the round did not hand in is its own round's, or none's: never the one under review.
  const afterRound = fileRound(item, roundOf) ?? 0;
  const mk = (file: ReviewItem['after'], url: string, round: number, page: number): Src => ({
    src: url,
    name: `${file.filename} · ${rv('pdf.page', { n: page + 1 })}`,
    evidence: file,
    round,
    page: page + 1,
  });
  const numberOf = (e: Entry) => (e.after ?? e.before ?? 0) + 1;
  const row = (e: Entry) => (
    <li key={e.key}>
      <button
        type="button"
        aria-current={e.key === current?.key ? 'true' : undefined}
        data-changed={e.change === 'same' ? undefined : 'true'}
        onClick={() => {
          setAt(e.key);
          setListOpen(false);
        }}
      >
        <span>{rv('pdf.page', { n: numberOf(e) })}</span>
        {e.change === 'new' ? (
          <em className="rv-tag" data-k="add">
            {rv('pdf.newPage')}
          </em>
        ) : e.change === 'uncompared' ? (
          <em className="rv-tag">{mv('pdf.notCompared')}</em>
        ) : e.change === 'removed' ? (
          <em className="rv-tag" data-k="del">
            {mv('pdf.del')}
          </em>
        ) : e.change === 'minimal' ? (
          <em className="rv-tag">{mv('pdf.minimal')}</em>
        ) : // Under «changed pages»: a dot here would read as «not seen».
        e.change === 'changed' && e.before !== e.after ? (
          <small>{mv('pdf.was', { n: (e.before ?? 0) + 1 })}</small>
        ) : null}
      </button>
    </li>
  );
  const changedRows = list.filter((e) => e.change !== 'same' && e.change !== 'uncompared');
  const openRows = list.filter((e) => e.change === 'uncompared');
  const sameRows = list.filter((e) => e.change === 'same');
  const readable = !!current && current.change !== 'uncompared';
  const comparingTotal = docs.before
    ? Math.min(total, COMPARE_LIMIT) + Math.min(docs.before.pages.length, COMPARE_LIMIT)
    : 0;

  const texts = compared?.texts;
  const redline = () => {
    if (!current || !texts) return null;
    const now = current.after === null ? '' : (texts.after[current.after] ?? '');
    const was = current.before === null ? '' : (texts.before[current.before] ?? '');
    if (!now && !was) return <p className="rv-dim">{mv('pdf.noText')}</p>;
    const { blocks } = diffText(was, now, 'words');
    return (
      <>
        {current.change !== 'new' &&
        current.change !== 'same' &&
        blocks.every((b) => b.kind === 'same') ? (
          <p className="rv-dim">{mv('pdf.sameText')}</p>
        ) : null}
        {blocks.map((block, i) => {
          const key = `${i}:${block.kind}`;
          if (block.kind === 'same') return <p key={key}>{block.text}</p>;
          if (block.kind === 'added' || block.kind === 'removed') {
            const Mark = block.kind === 'added' ? 'ins' : 'del';
            return (
              <p key={key}>
                <Mark>{block.text}</Mark>
              </p>
            );
          }
          return (
            <p key={key}>
              {plainMarks(block.before, block.after).map((w, k) => {
                const Mark = w.op === 'ins' ? 'ins' : w.op === 'del' ? 'del' : 'span';
                // biome-ignore lint/suspicious/noArrayIndexKey: nor its words
                return <Mark key={k}>{w.text}</Mark>;
              })}
            </p>
          );
        })}
      </>
    );
  };

  if (compact) {
    const notes = review.notesOf(item);
    const cardPage = (e: Entry) => {
      // A page of one round only is shown as it is.
      const side: Side =
        pageOf(e, cardSide) !== null ? cardSide : cardSide === 'after' ? 'before' : 'after';
      const page = (pageOf(e, side) ?? 0) + 1;
      const url = shots.get(e.key)?.[side];
      const marks = notes.flatMap((n, i) =>
        n.anchor.t === 'zone' && n.anchor.page === page && (n.anchor.side ?? 'after') === side
          ? [{ id: n.id, n: i + 1, at: n.anchor }]
          : [],
      );
      return (
        <figure key={e.key} data-changed={e.change === 'same' ? undefined : e.change}>
          {url ? (
            <span className="rv-card-shot">
              <img src={url} alt={rv('pdf.page', { n: page })} />
              {marks.map((m) => (
                <span
                  key={m.id}
                  className="rv-card-pin"
                  style={{
                    left: `${m.at.x}%`,
                    top: `${m.at.y}%`,
                    width: `${m.at.w}%`,
                    height: `${m.at.h}%`,
                  }}
                >
                  <b>{m.n}</b>
                </span>
              ))}
            </span>
          ) : (
            <p className="rv-wait" role="status">
              {rv('opening')}
            </p>
          )}
          <figcaption>{rv('pdf.page', { n: numberOf(e) })}</figcaption>
        </figure>
      );
    };
    return (
      <div className="rv-pdfcard">
        {item.before ? (
          <fieldset className="vw-ui vw-flip rv-flip-card" aria-label={rv('flip')}>
            {(['before', 'after'] as const).map((w) => (
              <button
                key={w}
                type="button"
                aria-pressed={cardSide === w}
                onClick={() => setCardSide(w)}
              >
                {(w === 'before' ? item.priorRound : afterRound)
                  ? rv('round', { n: (w === 'before' ? item.priorRound : afterRound) ?? 0 })
                  : rv(w === 'before' ? 'before' : 'now')}
              </button>
            ))}
          </fieldset>
        ) : null}
        {waiting ? (
          <p className="rv-wait" role="status">
            {mv('pdf.comparing', { done, total: comparingTotal })}
          </p>
        ) : (
          card.map(cardPage)
        )}
        <button type="button" className="rv-card-open" onClick={() => review.openFull?.(item)}>
          {mv(item.before ? 'phone.openCompare' : 'phone.open')} ·{' '}
          {mv('phone.pages', { count: total })}
        </button>
      </div>
    );
  }

  const pagesButton = review.phone ? (
    <button
      type="button"
      className="btn quiet vw-ui"
      aria-haspopup="dialog"
      aria-expanded={listOpen}
      aria-label={mv('phone.pages', { count: total })}
      onClick={() => setListOpen((o) => !o)}
    >
      <Icon name="list" />
      <span aria-hidden="true">{total}</span>
    </button>
  ) : null;
  // The pages as pictures, or their words with the changes: on the desk a part of the strip over
  // them, on the phone in the pages' sheet.
  const ways =
    compared && readable ? (
      <fieldset
        className={review.phone ? 'vw-mini rv-pdf-ways' : 'vw-mini rv-seg'}
        aria-label={rv('mode.label')}
      >
        {(['pictures', 'redline'] as const).map((w) => (
          <button
            key={w}
            type="button"
            aria-pressed={way === w}
            onClick={() => {
              setWay(w);
              setListOpen(false);
            }}
          >
            {mv(`pdf.${w}`)}
          </button>
        ))}
      </fieldset>
    ) : null;

  return (
    <div className="rv-pdf" data-phone={review.phone ? 'true' : undefined}>
      <nav
        className="rv-pages"
        aria-label={mv('pdf.list')}
        data-open={listOpen ? 'true' : undefined}
      >
        {review.phone ? ways : null}
        {item.before && compared ? (
          <fieldset className="vw-mini rv-pdf-which" aria-label={rv('pdf.onlyChanged')}>
            {([true, false] as const).map((only) => (
              <button
                key={String(only)}
                type="button"
                aria-pressed={(onlyChanged && moved.length > 0) === only}
                disabled={only && moved.length === 0}
                onClick={() => setOnlyChanged(only)}
              >
                {mv(only ? 'pdf.changedOnly' : 'pdf.allPages')}
              </button>
            ))}
          </fieldset>
        ) : null}
        {item.before && !compared ? (
          <p className="rv-dim" role="status">
            {mv('pdf.comparing', { done, total: comparingTotal })}
          </p>
        ) : null}
        {compared && moved.length === 0 ? <p className="rv-dim">{mv('pdf.none')}</p> : null}
        {compared && (total > COMPARE_LIMIT || (docs.before?.pages.length ?? 0) > COMPARE_LIMIT) ? (
          <p className="rv-dim">{mv('pdf.cut', { count: COMPARE_LIMIT })}</p>
        ) : null}
        {waiting ? null : compared && changedRows.length + openRows.length > 0 ? (
          <>
            {changedRows.length > 0 ? (
              <>
                <h4>{mv('pdf.changed')}</h4>
                <ul>{changedRows.map(row)}</ul>
              </>
            ) : null}
            {openRows.length > 0 ? (
              <>
                <h4>{mv('pdf.notCompared')}</h4>
                <ul>{openRows.map(row)}</ul>
              </>
            ) : null}
            {sameRows.length > 0 ? (
              <>
                <h4>{mv('pdf.unchanged', { count: sameRows.length })}</h4>
                <ul>{sameRows.map(row)}</ul>
              </>
            ) : null}
          </>
        ) : (
          <ul>{list.map(row)}</ul>
        )}
      </nav>
      <div className="rv-pdf-page">
        {!review.phone && way === 'redline' && ways ? (
          <div className="rv-bar rv-tools">
            <div className="rv-tools-l">{ways}</div>
          </div>
        ) : null}
        <div className="rv-pdf-view">
          {way === 'redline' && compared && readable ? (
            <>
              <div className="rv-redline">{redline()}</div>
              {pagesButton ? <div className="rvp-tools">{pagesButton}</div> : null}
            </>
          ) : current && shot && (shot.after || shot.before) ? (
            <ReviewContext.Provider value={pictureApi}>
              <PictureView
                key={current.key}
                item={item}
                tools={pagesButton}
                quiet
                lead={review.phone ? undefined : ways}
                variants={[
                  {
                    key: current.key,
                    label: rv('pdf.page', { n: numberOf(current) }),
                    ...(shot.before && item.before && current.before !== null
                      ? {
                          before: mk(
                            item.before,
                            shot.before,
                            item.priorRound ?? 0,
                            current.before,
                          ),
                        }
                      : {}),
                    ...(shot.after && current.after !== null
                      ? { after: mk(item.after, shot.after, afterRound, current.after) }
                      : {}),
                  },
                ]}
              />
            </ReviewContext.Provider>
          ) : (
            <p className="rv-wait">{rv('opening')}</p>
          )}
        </div>
      </div>
    </div>
  );
}
