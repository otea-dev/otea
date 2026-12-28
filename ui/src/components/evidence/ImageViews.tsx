import {
  createContext,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  type SyntheticEvent,
  useContext,
  useRef,
  useState,
} from 'react';
import { byCase, byViewport, comparePair, nudgeSplit, splitAt, stepIndex } from '../../evidence.ts';
import { useFileUrl } from '../../evidence-files.ts';
import { t } from '../../i18n/i18n.ts';
import { Button, Icon } from '../../kit/index.ts';
import { counterpartInEarlierRound, sameBytes } from '../../rounds.ts';
import type { Evidence } from '../../types.ts';
import { StoredMark } from '../mark/StoredMark.tsx';
import { stepWithArrows } from './arrows.ts';
import { BoxMarks } from './box-marks.ts';
import { FileMeta } from './FileMeta.tsx';
import { ItemReview } from './item-evidence.ts';
import { isTall, Pic } from './Pic.tsx';

function altOf(evidence: Evidence): string {
  return evidence.caption ?? evidence.filename;
}

// What a picture needs to say it is tall (a full-page capture): the reader fits it to the width and
// scrolls it down, and the item's page shows its top, where fitting the height left a sliver 130 px
// wide.
function useTall(id: number | undefined): {
  'data-tall'?: '';
  onLoad: (event: SyntheticEvent<HTMLImageElement>) => void;
} {
  const [tall, setTall] = useState<number>();
  return {
    ...(tall !== undefined && tall === id ? { 'data-tall': '' as const } : {}),
    onLoad: (event) => setTall(isTall(event.currentTarget) ? id : undefined),
  };
}

// Opens the reader on a file, for the pictures of an item's page (D-69959e: a tap on a capture there
// did nothing). Provided by the evidence module on the page only: inside the reader a picture takes
// the marks of a note, and a button over it would swallow them.
export const OpenFile = createContext<((evidence: Evidence) => void) | undefined>(undefined);

// The props that make a picture a button to the reader, where one is offered.
function useOpener(evidence: Evidence | undefined): { onOpen?: () => void; openLabel?: string } {
  const open = useContext(OpenFile);
  return open && evidence
    ? {
        onOpen: () => open(evidence),
        openLabel: t('evidence.reader.openAt', { file: evidence.filename }),
      }
    : {};
}

// A picture with what stands on it (the pencil), as wide as the picture and no more; `crop`: only
// the top of a very long one, at a width it reads at (the reader shows it whole).
function Shot({ crop, children }: { crop: boolean; children: ReactNode }) {
  return (
    <div className="ev-shot" data-crop={crop ? '' : undefined}>
      {children}
    </div>
  );
}

export function ImageSingle({ evidence }: { evidence: Evidence }) {
  const fileUrl = useFileUrl();
  const tall = useTall(evidence.id);
  const opener = useOpener(evidence);
  const marks = useContext(BoxMarks)?.get(evidence.id);
  // A picture of an earlier round says which: alone it looks like the one under review.
  const { roundOf } = useContext(ItemReview);
  const round = roundOf?.get(evidence.id);
  const old = round !== undefined && round < Math.max(...(roundOf?.values() ?? []));
  // The overlay takes the size of the picture as it loaded: the pixels its boxes are in are the
  // picture's own, whatever the report said before it was seen.
  const [natural, setNatural] = useState<{ width: number; height: number } | null>(null);
  const picture = (
    <Pic
      className="ev-img ev-set"
      src={fileUrl(evidence)}
      alt={altOf(evidence)}
      name={evidence.filename}
      {...opener}
      {...tall}
      onLoad={(event) => {
        tall.onLoad(event);
        const { naturalWidth: width, naturalHeight: height } = event.currentTarget;
        if (width > 0 && height > 0) setNatural({ width, height });
      }}
    />
  );
  const shown = natural ?? (marks ? { width: marks.width, height: marks.height } : null);
  // On the item's page (where the reader is offered) a very long capture shows its top. One with
  // boxes drawn over it stays whole: the boxes may be anywhere on it.
  const onPage = opener.onOpen !== undefined && !marks;
  const content = (
    <>
      {marks ? (
        // The overlay has the picture's own pixels, and the picture's frame clips it.
        <span className="wl-frame">
          {picture}
          <svg
            className="wl-marks"
            viewBox={`0 0 ${shown?.width ?? marks.width} ${shown?.height ?? marks.height}`}
            preserveAspectRatio="none"
            aria-hidden="true"
            focusable="false"
          >
            {marks.boxes.map((box, at) => (
              <rect
                // biome-ignore lint/suspicious/noArrayIndexKey: boxes have no identity but their place
                key={at}
                x={box.x}
                y={box.y}
                width={box.w}
                height={box.h}
                data-strong={box.strong ? '' : undefined}
              />
            ))}
          </svg>
        </span>
      ) : (
        picture
      )}
      <StoredMark evidence={evidence} />
    </>
  );
  return (
    <figure className="ev-figure">
      <div className="ev-stage well">
        {onPage || evidence.markable ? (
          <Shot crop={onPage && tall['data-tall'] !== undefined}>{content}</Shot>
        ) : (
          content
        )}
        {old ? <span className="ev-tag r">{t('evidence.roundTag', { n: round })}</span> : null}
      </div>
      <figcaption>
        <FileMeta evidence={evidence} />
      </figcaption>
    </figure>
  );
}

// The review's word when a round holds the very bytes of the round it is compared with (P5-F1).
function SameNote({ from }: { from: number }) {
  return (
    <p className="t-cap ev-same" role="status">
      {t('evidence.sameAsRound', { n: from })}
    </p>
  );
}

// Every image, oldest first: one large, the rest as thumbnails. It opens on the newest (the latest
// round's), and follows a newer one that arrives until another is picked. Left and right step
// through them. On a reviewed item each says the round it came in, the thumbnails too (P5-5), and
// the picture shown compares with its version in the round before, paired by name as the phone
// pairs them (rounds.ts, counterpartInEarlierRound), in the compare the desk has for a before and an after.
export function ImageGallery({ evidence, label }: { evidence: Evidence[]; label: string }) {
  const fileUrl = useFileUrl();
  const { roundOf } = useContext(ItemReview);
  const [comparing, setComparing] = useState(false);
  const roundWord = (entry: Evidence) => {
    const n = roundOf?.get(entry.id);
    return n === undefined ? undefined : t('evidence.roundTag', { n });
  };
  const [picked, setPicked] = useState<number | undefined>(undefined);
  const at = evidence.findIndex(({ id }) => id === picked);
  const index = at >= 0 ? at : evidence.length - 1;
  const current = evidence[index];
  const opener = useOpener(current);
  const tall = useTall(current?.id);
  if (!current) return null;
  const many = evidence.length > 1;
  const earlier = roundOf ? counterpartInEarlierRound(evidence, roundOf, current) : undefined;
  const unchanged = earlier !== undefined && sameBytes(earlier.before, current);
  if (comparing && earlier) {
    const names = {
      before: t('evidence.roundTag', { n: earlier.from }),
      after: t('evidence.roundTag', { n: earlier.to }),
    };
    return (
      <section className="ev-gallery" aria-label={label}>
        <div className="ev-gallery-tools" data-guide="compare">
          <Button size="sm" onClick={() => setComparing(false)}>
            <Icon name="left" />
            {t('evidence.backToGallery')}
          </Button>
        </div>
        <ImageCompare
          evidence={[
            { ...earlier.before, role: 'before' },
            { ...current, role: 'after' },
          ]}
          names={names}
        />
        {unchanged ? <SameNote from={earlier.from} /> : null}
      </section>
    );
  }
  const setIndex = (to: number) => setPicked(evidence[to]?.id);
  const step = (delta: number) => setIndex(stepIndex(index, delta, evidence.length));
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) =>
    stepWithArrows(event, index, evidence.length, setIndex);
  return (
    <section
      className="ev-gallery"
      aria-roledescription={t('evidence.galleryRole')}
      aria-label={label}
      onKeyDown={many ? onKeyDown : undefined}
    >
      <div className="ev-stage well">
        <Shot crop={opener.onOpen !== undefined && tall['data-tall'] !== undefined}>
          <Pic
            key={current.id}
            className="ev-img ev-set"
            src={fileUrl(current)}
            alt={altOf(current)}
            name={current.filename}
            {...opener}
            {...tall}
          />
          <StoredMark key={current.id} evidence={current} />
        </Shot>
        {many ? (
          <>
            <span className="ev-tag r" aria-live="polite">
              {index + 1} / {evidence.length}
              {roundWord(current) ? ` · ${roundWord(current)}` : ''}
            </span>
            <Button
              className="ev-nav l"
              size="sm"
              icon
              aria-label={t('evidence.previous')}
              onClick={() => step(-1)}
            >
              <Icon name="left" />
            </Button>
            <Button
              className="ev-nav r"
              size="sm"
              icon
              aria-label={t('evidence.next')}
              onClick={() => step(1)}
            >
              <Icon name="right" />
            </Button>
          </>
        ) : null}
      </div>
      <FileMeta evidence={current} />
      {earlier ? (
        <div className="ev-gallery-tools" data-guide="compare">
          {unchanged ? <SameNote from={earlier.from} /> : null}
          <Button size="sm" onClick={() => setComparing(true)}>
            {t('evidence.compareWithRound', { n: earlier.from })}
          </Button>
        </div>
      ) : null}
      {many ? (
        <ul className="ev-thumbs">
          {evidence.map((entry, at) => (
            <li key={entry.id}>
              <button
                type="button"
                className="ev-thumb well"
                aria-current={at === index ? 'true' : undefined}
                aria-label={t('evidence.show', { file: entry.filename })}
                onClick={() => setIndex(at)}
              >
                <img src={fileUrl(entry)} alt="" loading="lazy" />
                {roundWord(entry) ? (
                  <span className="ev-thumb-round">{roundWord(entry)}</span>
                ) : null}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

export type CompareMode = 'slider' | 'side';

type Side = 'before' | 'after';

// What each side is called: before and after, A and B on a blind compare (P5-4), or the rounds
// they come from (P5-5).
export type SideNames = Readonly<Record<Side, string>>;

const BLIND: SideNames = { before: 'A', after: 'B' };

const sideNames = (): SideNames => ({ before: t('evidence.before'), after: t('evidence.after') });

const sideAlt = (label: string, evidence: Evidence) =>
  t('evidence.alt', { side: label, alt: altOf(evidence) });

// A side that is not there: a blind A and B keeps its dashed place (the pair is the point), while
// a new figure with no before is the figure alone and one line saying so, not a large empty box
// above it that pushes it below the fold (D-727ca6).
function Missing({ side, blind }: { side: Side; blind: boolean }) {
  if (!blind)
    return (
      <p className="ev-missing-note t-cap">
        {t(side === 'before' ? 'evidence.noBefore' : 'evidence.noAfter')}
      </p>
    );
  return (
    <div className="ev-frame ev-missing well">
      <span className="t-cap">{t('evidence.blindEmpty')}</span>
    </div>
  );
}

function Framed({ evidence, label }: { evidence: Evidence; label: string }) {
  const fileUrl = useFileUrl();
  const opener = useOpener(evidence);
  return (
    <figure className="ev-frame">
      <span className="ev-tag out">{label}</span>
      <div className="ev-stage well">
        <Pic
          className="ev-img"
          src={fileUrl(evidence)}
          alt={sideAlt(label, evidence)}
          name={evidence.filename}
          {...opener}
        />
        <StoredMark evidence={evidence} />
      </div>
      <figcaption>
        <FileMeta evidence={evidence} />
      </figcaption>
    </figure>
  );
}

// A compare part's shots, one compare for each viewport they were taken at (phone first, each named)
// and, inside a viewport, one for each case they show (each named), never a shot of one size or one
// case laid over a shot of another. Shots whose names say no viewport or case are one plain compare.
export function ImageCompares({ evidence }: { evidence: Evidence[] }) {
  const groups = byViewport(evidence).flatMap(({ key, files }) =>
    byCase(files).map(({ name, files: own }) => ({ key, name, files: own })),
  );
  const [only] = groups;
  if (groups.length < 2 || !only) return <ImageCompare evidence={evidence} />;
  return (
    <>
      {groups.map(({ key, name, files }) => (
        <section key={`${key ?? 'any'}/${name}`} className="ev-viewport">
          {key || name ? (
            <h4 className="ev-viewport-h">
              {[key ? t(`evidence.viewport.${key}`) : '', name].filter(Boolean).join(' · ')}
            </h4>
          ) : null}
          <ImageCompare evidence={files} />
        </section>
      ))}
    </>
  );
}

// The latest before and after on one frame, a divider between them: drag it, or focus it and use the
// arrow keys. Side by side shows them apart.
export function ImageCompare({
  evidence,
  blind = false,
  names,
  initial = 'side',
}: {
  evidence: Evidence[];
  blind?: boolean;
  names?: SideNames | undefined;
  initial?: CompareMode;
}) {
  const fileUrl = useFileUrl();
  const { before, after } = comparePair(evidence);
  const [mode, setMode] = useState<CompareMode>(initial);
  const label = names ?? (blind ? BLIND : sideNames());
  const [split, setSplit] = useState(50);
  const [ratio, setRatio] = useState<number | undefined>(undefined);
  const [dragging, setDragging] = useState(false);
  const frame = useRef<HTMLDivElement>(null);
  if (!before || !after) {
    return (
      <div className="ev-pair" data-alone={blind ? undefined : 'true'}>
        {before ? (
          <Framed evidence={before} label={label.before} />
        ) : (
          <Missing side="before" blind={blind} />
        )}
        {after ? (
          <Framed evidence={after} label={label.after} />
        ) : (
          <Missing side="after" blind={blind} />
        )}
      </div>
    );
  }
  const follow = (event: PointerEvent) => {
    const box = frame.current?.getBoundingClientRect();
    if (box) setSplit(splitAt(event.clientX, box.left, box.width));
  };
  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    setDragging(true);
    follow(event);
  };
  const onPointerMove = (event: PointerEvent) => {
    if (dragging) follow(event);
  };
  const stop = () => setDragging(false);
  const onKeyDown = (event: KeyboardEvent) => {
    const to = nudgeSplit(split, event.key, event.shiftKey);
    if (to === undefined) return;
    event.preventDefault();
    setSplit(to);
  };
  const onLoad = (event: SyntheticEvent<HTMLImageElement>) => {
    const { naturalWidth, naturalHeight } = event.currentTarget;
    if (naturalWidth > 0 && naturalHeight > 0) setRatio(naturalWidth / naturalHeight);
  };
  const shown = Math.round(split);
  return (
    <div className="ev-compare" data-mode={mode}>
      <fieldset className="ev-modes" aria-label={t('evidence.howToCompare')}>
        <Button size="sm" aria-pressed={mode === 'slider'} onClick={() => setMode('slider')}>
          {t('evidence.slider')}
        </Button>
        <Button size="sm" aria-pressed={mode === 'side'} onClick={() => setMode('side')}>
          {t('evidence.sideBySide')}
        </Button>
      </fieldset>
      {mode === 'slider' ? (
        <figure className="ev-frame">
          <div className="ev-sides">
            <span className="ev-tag out">{label.before}</span>
            <span className="ev-tag out">{label.after}</span>
          </div>
          <div
            ref={frame}
            className="ev-cmp well"
            data-dragging={dragging ? 'true' : undefined}
            style={ratio ? { aspectRatio: String(ratio) } : undefined}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={stop}
            onPointerCancel={stop}
          >
            <img
              className="ev-img"
              src={fileUrl(after)}
              alt={sideAlt(label.after, after)}
              onLoad={onLoad}
              draggable={false}
            />
            <img
              className="ev-img ev-cmp-before"
              src={fileUrl(before)}
              alt={sideAlt(label.before, before)}
              style={{ clipPath: `inset(0 ${100 - split}% 0 0)` }}
              draggable={false}
            />
            <div
              className="ev-divider"
              style={{ left: `${split}%` }}
              role="slider"
              tabIndex={0}
              aria-label={t(blind ? 'evidence.dividerBlind' : 'evidence.divider')}
              aria-orientation="horizontal"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={shown}
              aria-valuetext={
                names || blind
                  ? `${label.before} ${shown} % · ${label.after} ${100 - shown} %`
                  : t('evidence.split', { before: shown, after: 100 - shown })
              }
              onKeyDown={onKeyDown}
            >
              <span className="ev-knob" aria-hidden="true">
                <Icon name="left" />
                <Icon name="right" />
              </span>
            </div>
          </div>
          <figcaption className="ev-pair-meta">
            <FileMeta evidence={before} />
            <FileMeta evidence={after} />
          </figcaption>
        </figure>
      ) : (
        <div className="ev-pair">
          <Framed evidence={before} label={label.before} />
          <Framed evidence={after} label={label.after} />
        </div>
      )}
    </div>
  );
}
