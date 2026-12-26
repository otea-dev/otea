import { useCallback, useContext, useEffect, useRef, useState } from 'react';
import { useFileUrl } from '../../../evidence-files.ts';
import { t as appWord, language } from '../../../i18n/i18n.ts';
import { Icon } from '../../../kit/Icon.tsx';
import type { Evidence } from '../../../types.ts';
import { ItemReview } from '../../evidence/item-evidence.ts';
import { composing, placeAsked, useReview } from '../context.tsx';
import { fileRound, type ReviewItem } from '../model.ts';
import { type Box, momentWord, type Side } from '../notes.ts';
import { Zoomable } from '../phone/Zoomable.tsx';
import { rv } from '../words.ts';
import { mv } from '../words-media.ts';
import { readTime, timeAnchor } from './anchors.ts';
import { Unreadable } from './CantShow.tsx';
import { type GifShare, type GifSource, useGif } from './use-gif.ts';
import { type FilesOfHandIn, useHandInFiles } from './use-hand-in.ts';
import { useHidden } from './use-hidden.ts';
import { stepTime, type Track, videoTrack } from './video-math.ts';

// A recording or a GIF at its best: a position that can be put on any frame, the two rounds side by
// side or one over the other on one clock, and a note that goes on the frame (and on a box of it). The
// frames are counted at the rate Otea read from the file; a GIF's are timed by its own delays. Where
// no rate could be read there is no frame number, only the time.

type Mode = 'one' | 'side' | 'overlay';
const MODES: readonly Mode[] = ['one', 'side', 'overlay'];
const PANES: readonly Side[] = ['before', 'after'];

// `shown`: its first picture has been drawn.
type Meta = { duration: number; width: number; height: number; failed?: true; shown?: true };
const NO_META: Meta = { duration: 0, width: 0, height: 0 };

function usePane(
  file: Evidence | undefined,
  facts: FilesOfHandIn | null,
  isGif: boolean,
  phone: boolean,
  meta: Meta,
  // While the tab is hidden nothing is held: no frames, no video buffers.
  hidden: boolean,
  share: GifShare,
  side: Side,
) {
  const fileUrl = useFileUrl();
  const read = file ? facts?.get(file.id)?.facts : undefined;
  const url = file && !hidden ? fileUrl(file) : undefined;
  const gif = useGif(
    isGif ? file : undefined,
    isGif ? url : undefined,
    read?.previews?.frames?.made,
    phone,
    share,
    side,
  );
  const track: Track | null = !file
    ? null
    : isGif
      ? gif.state === 'ready'
        ? gif.track
        : null
      : videoTrack(meta.duration || read?.duration || 0, read?.fps, read?.frames);
  return {
    file,
    url,
    track,
    source: isGif && gif.state === 'ready' ? gif.source : null,
    // Why its frames are not stepped through, when it is a GIF that plays as it is.
    asIs: isGif && gif.state === 'as-is' ? gif.why : null,
    loading: isGif && !!file && gif.state === 'loading',
    width: meta.width || read?.width || 0,
    height: meta.height || read?.height || 0,
    failed: !!meta.failed,
  };
}
type PaneData = ReturnType<typeof usePane>;

function GifFrame({
  source,
  frame,
  alt,
  onSize,
}: {
  source: GifSource;
  frame: number;
  alt: string;
  onSize: (width: number, height: number) => void;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: drawn when the frame changes
  useEffect(() => {
    if (source.kind !== 'bitmaps') return;
    const picture = source.frames[frame];
    const canvas = ref.current;
    if (!canvas || !picture) return;
    canvas.width = picture.width;
    canvas.height = picture.height;
    onSize(picture.width, picture.height);
    canvas.getContext('2d')?.drawImage(picture, 0, 0);
  }, [source, frame]);
  return source.kind === 'server' ? (
    <img
      className="rv-canvas"
      src={source.urlOf(frame)}
      alt={alt}
      onLoad={(e) => onSize(e.currentTarget.naturalWidth, e.currentTarget.naturalHeight)}
    />
  ) : (
    <canvas ref={ref} className="rv-canvas" role="img" aria-label={alt} />
  );
}

// `compact`: a card of the phone's column, the player with one row.
export function VideoView({ item, compact = false }: { item: ReviewItem; compact?: boolean }) {
  const review = useReview();
  const { roundOf } = useContext(ItemReview);
  const phone = review.phone;
  // The phone's sheet over the whole view: the ways to compare, or what to mark.
  const [sheet, setSheet] = useState<'compare' | 'mark' | null>(null);
  const isGif = /\.gif$/i.test(item.after.filename) || item.after.contentType === 'image/gif';
  const { after, before } = item;
  const both = !!before;
  const facts = useHandInFiles(after.itemId, [item.round, item.priorRound]);
  const fileUrl = useFileUrl();
  const players = useRef<Record<Side, HTMLVideoElement | null>>({ before: null, after: null });
  const [meta, setMeta] = useState<Record<Side, Meta>>({ before: NO_META, after: NO_META });
  const [tries, setTries] = useState(0);
  const hidden = useHidden();
  const [share] = useState<GifShare>(() => new Map());
  const panes: Record<Side, PaneData> = {
    after: usePane(after, facts, isGif, phone, meta.after, hidden, share, 'after'),
    before: usePane(before, facts, isGif, phone, meta.before, hidden, share, 'before'),
  };
  const [t, setT] = useState(0);
  const at = useRef(0);
  at.current = t;
  const [playing, setPlaying] = useState(false);
  const [rate, setRate] = useState(1);
  const [modePick, setMode] = useState<Mode | null>(null);
  const mode: Mode = both ? (modePick ?? (phone ? 'one' : 'side')) : 'one';
  const [showing, setShowing] = useState<Side>('after');
  const [mix, setMix] = useState(50);
  const [boxing, setBoxing] = useState(false);
  const [draft, setDraft] = useState<(Box & { pane: Side }) | null>(null);
  const notes = review.notesOf(item);

  // The pane the frame numbers and the steps are of: the one looked at, else the longer one.
  const longer: Side =
    both && (panes.before.track?.duration ?? 0) > (panes.after.track?.duration ?? 0)
      ? 'before'
      : 'after';
  const lead: Side = mode === 'one' ? (both ? showing : 'after') : longer;
  const leadTrack = panes[lead].track;
  const duration = Math.max(panes.after.track?.duration ?? 0, panes.before.track?.duration ?? 0);
  const within = (seconds: number, track: Track) =>
    Math.min(seconds, Math.max(0, track.duration - 0.001));
  const frameOf = (side: Side): number | undefined => {
    const track = panes[side].track;
    return track ? track.frameAt(within(t, track)) : undefined;
  };
  const frame = leadTrack ? frameOf(lead) : undefined;
  const clamp = (s: number) => Math.min(Math.max(0, s), Math.max(0, duration - 0.001));

  // Hidden, the players give up what they have loaded; back, their source returns and they are put
  // where they were (onLoadedMetadata).
  useEffect(() => {
    if (!hidden) return;
    setPlaying(false);
    for (const side of PANES) {
      const player = players.current[side];
      player?.removeAttribute('src');
      player?.load();
    }
  }, [hidden]);

  // Paused, both players stand on the same time.
  useEffect(() => {
    if (isGif || playing) return;
    for (const side of PANES) {
      const player = players.current[side];
      if (player && Number.isFinite(player.duration)) {
        player.currentTime = Math.min(t, Math.max(0, player.duration - 0.001));
      }
    }
  }, [t, playing, isGif]);

  // Playing, the longer recording leads and the other is kept on its time.
  const tolerance = 1.5 / (leadTrack?.count ? leadTrack.count / leadTrack.duration : 10);
  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    if (isGif) {
      let last = performance.now();
      const tick = (now: number) => {
        const passed = ((now - last) / 1000) * rate;
        last = now;
        setT((x) => (duration > 0 ? (x + passed) % duration : 0));
        raf = requestAnimationFrame(tick);
      };
      raf = requestAnimationFrame(tick);
      return () => cancelAnimationFrame(raf);
    }
    const main = players.current[longer];
    const other = players.current[longer === 'after' ? 'before' : 'after'];
    if (!main) return;
    main.playbackRate = rate;
    if (other) other.playbackRate = rate;
    void main.play()?.catch(() => setPlaying(false));
    void other?.play()?.catch(() => undefined);
    const tick = () => {
      if (other && !other.ended && Math.abs(other.currentTime - main.currentTime) > tolerance) {
        other.currentTime = main.currentTime;
      }
      setT(main.currentTime);
      if (main.ended) setPlaying(false);
      else raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      main.pause();
      other?.pause();
    };
  }, [playing, rate, isGif, duration, longer, tolerance]);

  const step = (frames: number) => {
    if (!leadTrack) return;
    setPlaying(false);
    setT((x) => clamp(stepTime(leadTrack, within(x, leadTrack), frames)));
  };

  const note = (box: Box | null, side: Side = lead) => {
    const pane = panes[side];
    if (!pane.file) return;
    setPlaying(false);
    setBoxing(false);
    // A GIF that plays as it is has no moment to point at: the note is on the file.
    if (!pane.track) return review.pin(item, pane.file, { t: 'item' });
    review.pin(
      item,
      pane.file,
      timeAnchor({
        seconds: within(t, pane.track),
        frame: frameOf(side),
        pane: side,
        box: box ?? undefined,
      }),
    );
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (target.closest?.('input[type="text"], textarea, select') || composing()) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const used = () => {
        e.preventDefault();
        e.stopPropagation();
      };
      // Space presses the button in focus; anywhere else it plays.
      if (e.key === ' ' && !target.closest?.('button')) {
        setPlaying((p) => !p);
        used();
      } else if (e.key === 'ArrowRight' || e.key === '.') {
        step(e.shiftKey ? 10 : 1);
        used();
      } else if (e.key === 'ArrowLeft' || e.key === ',') {
        step(e.shiftKey ? -10 : -1);
        used();
      } else if (e.key === 'c' || e.key === 'C') {
        note(null);
        used();
      } else if ((e.key === 'm' || e.key === 'M') && both) {
        setMode(MODES[(MODES.indexOf(mode) + 1) % MODES.length] ?? 'one');
        used();
      }
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  });

  // A note chosen in the list, or cited on the page, brings its moment and its round into sight.
  // biome-ignore lint/correctness/useExhaustiveDependencies: on the place asked for
  useEffect(() => {
    const asked = placeAsked(review.focus, notes);
    const at = asked && readTime(asked);
    if (!at) return;
    setPlaying(false);
    setShowing(at.pane);
    setT(at.seconds);
  }, [review.focus]);

  const decimal = language() === 'es' ? ',' : '.';
  const frames = panes[lead].track?.count;
  // The size, for the rail.
  const sizeWord =
    duration > 0
      ? `${duration.toFixed(1).replace('.', decimal)} ${rv('video.seconds')}${
          frames ? ` · ${mv('video.frames', { count: frames })}` : ''
        }`
      : '';
  // biome-ignore lint/correctness/useExhaustiveDependencies: said when the size is known
  useEffect(() => {
    if (sizeWord) review.size(item, sizeWord);
  }, [sizeWord]);

  const whole = (side: Side) => (side === 'after' ? fileRound(item, roundOf) : item.priorRound);
  const resize = useCallback((side: Side, width: number, height: number) => {
    setMeta((was) =>
      was[side].width === width && was[side].height === height
        ? was
        : { ...was, [side]: { ...was[side], width, height } },
    );
  }, []);

  // The new round's own picture is drawn and in sight: a GIF's once a frame of it has a size.
  const onScreen =
    !hidden &&
    !panes.after.failed &&
    (mode !== 'one' || lead === 'after') &&
    (isGif ? !panes.after.loading && meta.after.width > 0 : !!meta.after.shown);
  const { showing: report } = review;
  useEffect(() => (onScreen ? report(after.id) : undefined), [onScreen, report, after.id]);

  // Drawing a box on a frame: in percent of the frame itself.
  const drawing = useRef<{ x: number; y: number; pane: Side; el: HTMLElement } | null>(null);
  const pct = (e: React.PointerEvent, el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    return {
      x: Math.min(100, Math.max(0, ((e.clientX - r.left) / r.width) * 100)),
      y: Math.min(100, Math.max(0, ((e.clientY - r.top) / r.height) * 100)),
    };
  };
  const boxFrom = (from: { x: number; y: number }, to: { x: number; y: number }) => ({
    x: Math.min(from.x, to.x),
    y: Math.min(from.y, to.y),
    w: Math.abs(to.x - from.x),
    h: Math.abs(to.y - from.y),
  });

  const paneOf = (side: Side) => {
    const pane = panes[side];
    const file = pane.file;
    if (!file) return null;
    const ended = !!pane.track && duration > pane.track.duration && t >= pane.track.duration;
    const here = frameOf(side);
    const boxes = notes.flatMap((n, i) => {
      const at = readTime(n.anchor);
      if (!at?.box || at.pane !== side) return [];
      const same = at.frame === undefined ? Math.abs(at.seconds - t) < 0.05 : at.frame === here;
      return same ? [{ id: n.id, n: i + 1, box: at.box }] : [];
    });
    return (
      <div
        className="rv-vpane"
        data-which={side}
        data-hidden={mode === 'one' && lead !== side ? 'true' : undefined}
      >
        <div
          className="rv-frame"
          style={
            {
              ...(pane.width && pane.height ? { '--ar': pane.width / pane.height } : {}),
              // The round on top lets the other through; its boxes and words stay whole.
              ...(mode === 'overlay' && side === 'after' ? { '--mix': mix / 100 } : {}),
            } as React.CSSProperties
          }
          onPointerDown={(e) => {
            // On a phone the finger pans, unless the box tool is on.
            if (!pane.track || (phone && !boxing)) return;
            drawing.current = { ...pct(e, e.currentTarget), pane: side, el: e.currentTarget };
            e.currentTarget.setPointerCapture?.(e.pointerId);
          }}
          onPointerMove={(e) => {
            const d = drawing.current;
            if (d) setDraft({ pane: d.pane, ...boxFrom(d, pct(e, d.el)) });
          }}
          onPointerUp={(e) => {
            const d = drawing.current;
            drawing.current = null;
            if (!d) return;
            setDraft(null);
            const box = boxFrom(d, pct(e, d.el));
            if (box.w > 2 && box.h > 2) note(box, d.pane);
          }}
          onPointerCancel={() => {
            drawing.current = null;
            setDraft(null);
          }}
        >
          {!isGif ? (
            <video
              // Asked for again after it failed.
              key={tries}
              ref={(el) => {
                players.current[side] = el;
              }}
              src={pane.url}
              muted
              playsInline
              preload="auto"
              aria-label={`${mv('video.label')}: ${file.filename}`}
              onLoadedMetadata={(e) => {
                const el = e.currentTarget;
                if (at.current > 0) el.currentTime = at.current;
                setMeta((was) => ({
                  ...was,
                  [side]: {
                    duration: Number.isFinite(el.duration) ? el.duration : 0,
                    width: el.videoWidth || 0,
                    height: el.videoHeight || 0,
                  },
                }));
              }}
              onLoadedData={() =>
                setMeta((was) => ({ ...was, [side]: { ...was[side], shown: true } }))
              }
              onError={() => setMeta((was) => ({ ...was, [side]: { ...NO_META, failed: true } }))}
            />
          ) : pane.source && here !== undefined ? (
            <GifFrame
              source={pane.source}
              frame={here}
              alt={file.filename}
              onSize={(w, h) => resize(side, w, h)}
            />
          ) : (
            <img
              key={tries}
              className="rv-canvas"
              src={pane.url}
              alt={file.filename}
              onLoad={(e) =>
                resize(side, e.currentTarget.naturalWidth, e.currentTarget.naturalHeight)
              }
              onError={() => setMeta((was) => ({ ...was, [side]: { ...NO_META, failed: true } }))}
            />
          )}
          {boxes.map(({ id, n, box }) => (
            <i
              key={id}
              className="rv-box"
              style={{
                left: `${box.x}%`,
                top: `${box.y}%`,
                width: `${box.w}%`,
                height: `${box.h}%`,
              }}
            >
              <b>{n}</b>
            </i>
          ))}
          {draft && draft.pane === side ? (
            <i
              className="rv-box"
              data-draft="true"
              style={{
                left: `${draft.x}%`,
                top: `${draft.y}%`,
                width: `${draft.w}%`,
                height: `${draft.h}%`,
              }}
            />
          ) : null}
        </div>
        <span className="vw-chip vw-ui rv-vchip" data-role={side}>
          {whole(side) ? <b>{rv('video.round', { n: whole(side) ?? 0 })}</b> : null}
          <span>{file.filename}</span>
          {ended ? <em>{mv('video.ended')}</em> : null}
        </span>
      </div>
    );
  };

  // Said only of a GIF that does play: one that could not be opened is said so instead.
  const why = [
    ...new Set(PANES.filter((side) => !panes[side].failed).map((side) => panes[side].asIs)),
  ].filter(Boolean);
  const loading = panes.after.loading || panes.before.loading;
  // No rate to count with: said once, when the files have been read.
  const noRate =
    !isGif &&
    facts !== null &&
    !!leadTrack &&
    leadTrack.count === undefined &&
    leadTrack.duration > 0;
  const marks = notes.flatMap((n, i) => {
    const at = readTime(n.anchor);
    return at ? [{ id: n.id, n: i + 1, at: at.seconds }] : [];
  });
  // Each side by its round; by «before» and «now» only when both came in the same one.
  const sideWord = (side: Side) => {
    const n = item.priorRound !== item.round && item.priorRound !== undefined ? whole(side) : 0;
    return n ? rv('video.round', { n }) : rv(side === 'before' ? 'before' : 'now');
  };
  const flip = both ? (
    <fieldset className="vw-mini rv-vflip" aria-label={rv('flip')}>
      {PANES.map((side) => (
        <button
          key={side}
          type="button"
          aria-pressed={showing === side}
          onClick={() => setShowing(side)}
        >
          {sideWord(side)}
        </button>
      ))}
    </fieldset>
  ) : null;
  const modes = (
    <fieldset className="vw-mini" aria-label={rv('mode.label')}>
      {MODES.map((m) => (
        <button
          key={m}
          type="button"
          aria-pressed={mode === m}
          onClick={() => {
            setMode(m);
            setSheet(null);
          }}
        >
          {rv(`mode.${m}`)}
        </button>
      ))}
    </fieldset>
  );
  const opacity =
    mode === 'overlay' ? (
      <label className="rv-mixl">
        <input
          type="range"
          min={0}
          max={100}
          value={mix}
          aria-label={rv('opacity')}
          onChange={(e) => setMix(Number(e.target.value))}
        />
      </label>
    ) : null;
  // The ways of looking and the note: on the desk the strip over the picture, on the phone a row
  // under the player.
  const looks = (
    <>
      {both ? (
        <fieldset className="vw-mini rv-seg" aria-label={rv('mode.label')}>
          {MODES.map((m) => (
            <button key={m} type="button" aria-pressed={mode === m} onClick={() => setMode(m)}>
              {rv(`mode.${m}`)}
            </button>
          ))}
        </fieldset>
      ) : null}
      {both && mode === 'one' ? (
        <fieldset className="vw-mini rv-seg" aria-label={rv('flip')}>
          {PANES.map((side) => (
            <button
              key={side}
              type="button"
              aria-pressed={showing === side}
              onClick={() => setShowing(side)}
            >
              {sideWord(side)}
            </button>
          ))}
        </fieldset>
      ) : null}
      {mode === 'overlay' ? (
        <label className="rv-mixl">
          <input
            type="range"
            min={0}
            max={100}
            value={mix}
            aria-label={rv('opacity')}
            onChange={(e) => setMix(Number(e.target.value))}
          />
        </label>
      ) : null}
    </>
  );
  const noteTool = (
    <button
      type="button"
      className="btn quiet sm rv-mark-tool"
      onClick={() => {
        setSheet(null);
        note(null);
      }}
      title={`${rv('video.note')} (C)`}
    >
      <Icon name="plus" />
      {leadTrack ? rv('video.note') : rv('other.whole')}
    </button>
  );
  // The phone's one row of tools, just above the thumb; what it opens stands over it.
  const tools = (
    <div className="rvp-tools" data-many="">
      {both && mode === 'one' ? flip : null}
      {both ? (
        <button
          type="button"
          className="btn quiet"
          aria-haspopup="dialog"
          aria-expanded={sheet === 'compare'}
          onClick={() => setSheet((s) => (s === 'compare' ? null : 'compare'))}
        >
          <Icon name="compare" />
          <span className="rvp-word">{mv('phone.compare')}</span>
        </button>
      ) : null}
      <button
        type="button"
        className="btn quiet rv-mark-tool"
        aria-haspopup="dialog"
        aria-expanded={sheet === 'mark'}
        aria-pressed={boxing}
        onClick={() => {
          if (boxing) return setBoxing(false);
          setSheet((s) => (s === 'mark' ? null : 'mark'));
        }}
      >
        <Icon name="plus" />
        {boxing ? mv('video.boxing') : rv('mark')}
      </button>
      {sheet ? (
        <div
          className="rvp-ways vw-ui"
          role="dialog"
          aria-label={sheet === 'compare' ? mv('phone.compare') : rv('mark')}
        >
          {sheet === 'compare' ? (
            <>
              {modes}
              {opacity}
            </>
          ) : (
            <>
              {noteTool}
              {leadTrack ? (
                <button
                  type="button"
                  className="btn quiet sm"
                  onClick={() => {
                    setSheet(null);
                    setBoxing(true);
                  }}
                >
                  {mv('video.box')}
                </button>
              ) : null}
            </>
          )}
        </div>
      ) : null}
    </div>
  );
  const stage = (
    <div className="rv-vstage">
      {both ? paneOf('before') : null}
      {paneOf('after')}
    </div>
  );

  return (
    <div
      className="rv-video"
      data-phone={phone ? 'true' : undefined}
      data-card={compact ? 'true' : undefined}
      data-mode={mode}
      data-boxing={boxing ? 'true' : undefined}
    >
      {compact ? flip : null}
      {phone ? null : (
        <div className="rv-bar rv-tools">
          <div className="rv-tools-l">{looks}</div>
          <div className="rv-bar-r">{noteTool}</div>
        </div>
      )}
      {phone && !compact ? <Zoomable drawing={boxing}>{stage}</Zoomable> : stage}
      {why.map((text) => (
        <p key={text} className="rv-vnote" role="status">
          {text}
        </p>
      ))}
      {loading ? (
        <p className="rv-vnote" role="status">
          {mv('gif.loading')}
        </p>
      ) : null}
      {panes.after.failed ? (
        <Unreadable
          file={after.id}
          name={after.filename}
          onRetry={() => {
            setMeta({ before: NO_META, after: NO_META });
            setTries((n) => n + 1);
          }}
          action={
            <a className="btn quiet sm" href={fileUrl(after)} download={after.filename}>
              {appWord('evidence.download')}
            </a>
          }
        />
      ) : panes.before.failed ? (
        // The old one's trouble is no failure of this file: its card stands.
        <p className="rv-vnote" role="status">
          {mv('video.earlierFailed')}
        </p>
      ) : null}
      {noRate ? <p className="rv-vnote">{mv('video.noRate')}</p> : null}

      <div className="rv-vbar">
        {leadTrack ? (
          <div className="rv-vrow">
            <button
              type="button"
              className="btn quiet icon"
              aria-label={playing ? rv('video.pause') : rv('video.play')}
              onClick={() => setPlaying((p) => !p)}
            >
              <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
                <path
                  d={playing ? 'M5 3.5 V12.5 M11 3.5 V12.5' : 'M5 3 L13 8 L5 13 Z'}
                  fill="currentColor"
                  stroke="currentColor"
                  strokeWidth="1.6"
                  strokeLinejoin="round"
                />
              </svg>
            </button>
            <span className="rv-time">
              <b>{momentWord(t, 0).split(' · ')[0]}</b>
              {frame !== undefined && leadTrack.count ? (
                <i>
                  {rv('video.frame')} {mv('video.of', { n: frame, last: leadTrack.count - 1 })}
                </i>
              ) : null}
            </span>
            <div className="rv-scrub">
              <input
                type="range"
                min={0}
                max={Math.max(0.01, duration)}
                step="any"
                value={t}
                aria-label={rv('video.scrub')}
                aria-valuetext={
                  frame === undefined ? momentWord(t, 0).split(' · ')[0] : momentWord(t, frame)
                }
                onChange={(e) => {
                  setPlaying(false);
                  const to = clamp(Number(e.target.value));
                  // The scrubber stands on frames, never between two.
                  const n = leadTrack.frameAt(to);
                  setT(n === undefined ? to : clamp(leadTrack.timeOf(n)));
                }}
              />
              {marks.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  className="rv-tick vw-ui"
                  style={{ left: `${duration > 0 ? (m.at / duration) * 100 : 0}%` }}
                  onClick={() => {
                    setPlaying(false);
                    setT(m.at);
                  }}
                  aria-label={`${m.n}`}
                >
                  {m.n}
                </button>
              ))}
            </div>
            <button
              type="button"
              className="btn quiet icon sm rv-step"
              aria-label={rv('video.stepBack')}
              onClick={() => step(-1)}
            >
              <span aria-hidden="true">−1</span>
            </button>
            <button
              type="button"
              className="btn quiet icon sm rv-step"
              aria-label={rv('video.stepForward')}
              onClick={() => step(1)}
            >
              <span aria-hidden="true">+1</span>
            </button>
            {phone ? null : (
              <fieldset className="vw-mini rv-rate" aria-label={rv('video.speed')}>
                {[0.25, 0.5, 1, 2].map((r) => (
                  <button
                    key={r}
                    type="button"
                    aria-pressed={rate === r}
                    onClick={() => setRate(r)}
                  >
                    {String(r).replace('.', decimal)}×
                  </button>
                ))}
              </fieldset>
            )}
          </div>
        ) : null}
      </div>
      {phone && !compact ? tools : null}
      {compact ? (
        <button type="button" className="rv-card-open" onClick={() => review.openFull?.(item)}>
          {mv(both ? 'phone.openCompare' : 'phone.open')}
        </button>
      ) : null}
    </div>
  );
}
