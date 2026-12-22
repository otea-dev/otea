import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useFileUrl } from '../../../evidence-files.ts';
import { language } from '../../../i18n/i18n.ts';
import { Icon } from '../../../kit/Icon.tsx';
import type { Evidence } from '../../../types.ts';
import { composing, useReview } from '../context.tsx';
import type { ReviewItem } from '../model.ts';
import { type Box, momentWord } from '../notes.ts';
import { rv } from '../words.ts';

// A recording or a GIF at its best: a position you can put on any frame, the two rounds side by side
// or one over the other on the same clock, and a note that goes on the frame (and on a box of it).
// A MP4 is two <video>s kept on one time; a GIF is decoded to its frames and drawn the same way.

const FPS = 30;
type Mode = 'one' | 'side' | 'overlay';
const MODES: readonly Mode[] = ['one', 'side', 'overlay'];

type Gif = { frames: ImageBitmap[]; ends: number[]; duration: number; fps: number };

// A GIF read frame by frame, where the browser can (WebCodecs' ImageDecoder).
async function readGif(url: string): Promise<Gif | null> {
  const Decoder = (
    window as unknown as {
      ImageDecoder?: new (init: {
        data: ArrayBuffer;
        type: string;
      }) => {
        tracks: { ready: Promise<void>; selectedTrack?: { frameCount: number } };
        decode(o: {
          frameIndex: number;
        }): Promise<{ image: { duration: number | null; close(): void } & CanvasImageSource }>;
      };
    }
  ).ImageDecoder;
  if (!Decoder) return null;
  const data = await (await fetch(url)).arrayBuffer();
  const decoder = new Decoder({ data, type: 'image/gif' });
  await decoder.tracks.ready;
  const count = Math.min(240, decoder.tracks.selectedTrack?.frameCount ?? 0);
  const frames: ImageBitmap[] = [];
  const ends: number[] = [];
  let at = 0;
  for (let i = 0; i < count; i++) {
    const { image } = await decoder.decode({ frameIndex: i });
    frames.push(await createImageBitmap(image));
    at += (image.duration ?? 100000) / 1_000_000;
    ends.push(at);
    image.close();
  }
  return { frames, ends, duration: at, fps: at > 0 ? count / at : 10 };
}

function useGif(file: Evidence | undefined, active: boolean): { gif: Gif | null; failed: boolean } {
  const fileUrl = useFileUrl();
  const [state, setState] = useState<{ gif: Gif | null; failed: boolean }>({
    gif: null,
    failed: false,
  });
  const url = file && active ? fileUrl(file) : undefined;
  useEffect(() => {
    if (!url) return;
    let live = true;
    readGif(url).then(
      (gif) => live && setState({ gif, failed: gif === null }),
      () => live && setState({ gif: null, failed: true }),
    );
    return () => {
      live = false;
    };
  }, [url]);
  return state;
}

function GifCanvas({ gif, t }: { gif: Gif; t: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const loop = gif.duration > 0 ? t % gif.duration : 0;
    const index = Math.max(
      0,
      gif.ends.findIndex((end) => loop < end),
    );
    const frame = gif.frames[index] ?? gif.frames[0];
    if (!frame) return;
    canvas.width = frame.width;
    canvas.height = frame.height;
    ctx.drawImage(frame, 0, 0);
  }, [gif, t]);
  return <canvas ref={ref} className="rv-canvas" />;
}

export function VideoView({ item }: { item: ReviewItem }) {
  const review = useReview();
  const fileUrl = useFileUrl();
  const phone = review.phone;
  const isGif = /\.gif$/i.test(item.after.filename);
  const { after, before } = item;
  const gifA = useGif(after, isGif);
  const gifB = useGif(before, isGif);
  const refs = useRef<{ a: HTMLVideoElement | null; b: HTMLVideoElement | null }>({
    a: null,
    b: null,
  });
  const [t, setT] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [rate, setRate] = useState(1);
  const [durations, setDurations] = useState({ a: 0, b: 0 });
  const both = !!before;
  const [modePick, setMode] = useState<Mode | null>(null);
  const mode: Mode = both ? (modePick ?? (phone ? 'one' : 'side')) : 'one';
  const [showing, setShowing] = useState<'after' | 'before'>('after');
  const [mix, setMix] = useState(50);
  const [draft, setDraft] = useState<(Box & { pane: 'before' | 'after' }) | null>(null);
  const notes = review.notesOf(item);

  const duration = isGif
    ? Math.max(gifA.gif?.duration ?? 0, gifB.gif?.duration ?? 0)
    : Math.max(durations.a, durations.b);
  const fps = isGif ? (gifA.gif?.fps ?? 10) : FPS;
  const frameOf = (seconds: number) => Math.floor(seconds * fps + 1e-6);
  const clamp = useCallback(
    (s: number) => Math.min(Math.max(0, s), Math.max(0, duration - 0.0001)),
    [duration],
  );

  // Paused, both players stand on the same time; playing, the first leads and the other follows.
  useEffect(() => {
    if (isGif || playing) return;
    for (const v of [refs.current.a, refs.current.b])
      if (v && Number.isFinite(v.duration)) v.currentTime = Math.min(t, v.duration - 0.001);
  }, [t, playing, isGif]);

  useEffect(() => {
    if (!playing) return;
    if (isGif) {
      let raf = 0;
      let last = performance.now();
      const tick = (now: number) => {
        setT((x) => (duration > 0 ? (x + ((now - last) / 1000) * rate) % duration : 0));
        last = now;
        raf = requestAnimationFrame(tick);
      };
      raf = requestAnimationFrame(tick);
      return () => cancelAnimationFrame(raf);
    }
    const lead = refs.current.a;
    const follow = refs.current.b;
    if (!lead) return;
    lead.playbackRate = rate;
    if (follow) follow.playbackRate = rate;
    void lead.play().catch(() => setPlaying(false));
    void follow?.play().catch(() => undefined);
    let raf = 0;
    const tick = () => {
      if (follow && Math.abs(follow.currentTime - lead.currentTime) > 1.5 / FPS)
        follow.currentTime = lead.currentTime;
      setT(lead.currentTime);
      if (lead.ended) setPlaying(false);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      lead.pause();
      follow?.pause();
    };
  }, [playing, rate, isGif, duration]);

  const step = useCallback(
    (frames: number) => {
      setPlaying(false);
      setT((x) => clamp((Math.floor(x * fps + 1e-6) + frames + 0.5) / fps));
    },
    [clamp, fps],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('input[type="text"], textarea') || composing()) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const used = () => {
        e.preventDefault();
        e.stopPropagation();
      };
      if (e.key === ' ') {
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

  const note = (box: Box | null, pane: 'before' | 'after' = showing) => {
    setPlaying(false);
    review.pin(item, item.after, {
      t: 'time',
      seconds: t,
      frame: frameOf(t),
      round:
        both && (mode === 'one' ? showing === 'before' : pane === 'before') ? 'before' : 'after',
      ...(box ? { box } : {}),
    });
  };

  // The size, for the rail.
  useEffect(() => {
    if (duration > 0)
      review.size(
        item,
        `${duration.toFixed(1).replace('.', language() === 'es' ? ',' : '.')} ${rv('video.seconds')}`,
      );
  }, [duration, item, review]);

  const unreadable = isGif && gifA.failed;
  const decimal = language() === 'es' ? ',' : '.';
  // Drawn, a frame of it: the file counts as seen if it stands.
  const [loaded, setLoaded] = useState<number | null>(null);
  const { showing: onScreen } = review;
  const drawn = isGif ? !!gifA.gif : loaded === after.id;
  useEffect(() => (drawn ? onScreen(after.id) : undefined), [drawn, onScreen, after.id]);

  const paneOf = (which: 'after' | 'before') => {
    const file = which === 'after' ? after : before;
    if (!file) return null;
    const gif = which === 'after' ? gifA.gif : gifB.gif;
    const ref = which === 'after' ? 'a' : 'b';
    return (
      <div
        className="rv-vpane"
        data-which={which}
        data-hidden={mode === 'one' && showing !== which ? 'true' : undefined}
        style={mode === 'overlay' && which === 'after' ? { opacity: mix / 100 } : undefined}
      >
        {isGif ? (
          gif ? (
            <GifCanvas gif={gif} t={t} />
          ) : (
            <img className="rv-canvas" src={fileUrl(file)} alt={file.filename} />
          )
        ) : (
          // biome-ignore lint/a11y/useMediaCaption: agents attach recordings without captions
          <video
            ref={(el) => {
              refs.current[ref] = el;
            }}
            src={fileUrl(file)}
            muted
            playsInline
            preload="auto"
            onLoadedData={which === 'after' ? () => setLoaded(after.id) : undefined}
            onLoadedMetadata={(e) => {
              const d = e.currentTarget.duration;
              if (Number.isFinite(d)) setDurations((x) => ({ ...x, [ref]: d }));
            }}
          />
        )}
        <span className="vw-chip vw-ui rv-vchip" data-role={which}>
          <b>{rv('video.round', { n: which === 'after' ? item.round : (item.priorRound ?? 0) })}</b>
          <span>{file.filename}</span>
        </span>
        {notes
          .filter(
            (n) =>
              n.anchor.t === 'time' &&
              n.anchor.box &&
              Math.abs(n.anchor.seconds - t) < 0.5 / fps &&
              (n.anchor.round === 'before') === (which === 'before'),
          )
          .map((n) => {
            const b = (n.anchor as Extract<typeof n.anchor, { t: 'time' }>).box as Box;
            return (
              <i
                key={n.id}
                className="rv-box"
                style={{ left: `${b.x}%`, top: `${b.y}%`, width: `${b.w}%`, height: `${b.h}%` }}
              >
                <b>{notes.indexOf(n) + 1}</b>
              </i>
            );
          })}
        {draft && draft.pane === which ? (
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
    );
  };

  // Drawing a box on a frame.
  const drawing = useRef<{
    x: number;
    y: number;
    pane: 'before' | 'after';
    el: HTMLElement;
  } | null>(null);
  const pct = (e: React.PointerEvent, el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    return {
      x: Math.min(100, Math.max(0, ((e.clientX - r.left) / r.width) * 100)),
      y: Math.min(100, Math.max(0, ((e.clientY - r.top) / r.height) * 100)),
    };
  };

  const marks = useMemo(
    () =>
      notes.flatMap((n, i) =>
        n.anchor.t === 'time' ? [{ id: n.id, n: i + 1, at: n.anchor.seconds }] : [],
      ),
    [notes],
  );

  return (
    <div className="rv-video" data-phone={phone ? 'true' : undefined} data-mode={mode}>
      <div
        className="rv-vstage"
        // biome-ignore lint/a11y/noStaticElementInteractions: a drag on the frame draws a box for the note
        onPointerDown={(e) => {
          const pane = (e.target as HTMLElement).closest<HTMLElement>('.rv-vpane');
          if (!pane || (e.target as HTMLElement).closest('.vw-ui')) return;
          const which = pane.dataset.which === 'before' ? 'before' : 'after';
          const p = pct(e, pane);
          drawing.current = { ...p, pane: which, el: pane };
          pane.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          const d = drawing.current;
          if (!d) return;
          const p = pct(e, d.el);
          setDraft({
            pane: d.pane,
            x: Math.min(d.x, p.x),
            y: Math.min(d.y, p.y),
            w: Math.abs(p.x - d.x),
            h: Math.abs(p.y - d.y),
          });
        }}
        onPointerUp={(e) => {
          const d = drawing.current;
          drawing.current = null;
          if (!d) return;
          const p = pct(e, d.el);
          setDraft(null);
          const box = {
            x: Math.min(d.x, p.x),
            y: Math.min(d.y, p.y),
            w: Math.abs(p.x - d.x),
            h: Math.abs(p.y - d.y),
          };
          if (box.w > 2 && box.h > 2) note(box, d.pane);
        }}
      >
        {unreadable ? <p className="rv-wait">{rv('failed')}</p> : null}
        {mode === 'side' ? (
          <>
            {paneOf('before')}
            {paneOf('after')}
          </>
        ) : (
          <>
            {both ? paneOf('before') : null}
            {paneOf('after')}
          </>
        )}
      </div>

      <div className="rv-vbar">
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
          <span className="rv-time" aria-live="off">
            <b>{momentWord(t, frameOf(t)).split(' · ')[0]}</b>
            <i>
              {rv('video.frame')} {frameOf(t)} / {Math.max(1, Math.floor(duration * fps))}
            </i>
          </span>
          <div className="rv-scrub">
            <input
              type="range"
              min={0}
              max={Math.max(0.01, duration)}
              step={1 / fps}
              value={t}
              aria-label={rv('video.scrub')}
              onChange={(e) => {
                setPlaying(false);
                setT(clamp(Number(e.target.value)));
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
            className="btn quiet icon sm"
            aria-label={rv('video.stepBack')}
            onClick={() => step(-1)}
          >
            <Icon name="left" />
          </button>
          <button
            type="button"
            className="btn quiet icon sm"
            aria-label={rv('video.stepForward')}
            onClick={() => step(1)}
          >
            <Icon name="right" />
          </button>
          {phone ? null : (
            <select
              className="rv-rate"
              aria-label={rv('video.speed')}
              value={rate}
              onChange={(e) => setRate(Number(e.target.value))}
            >
              {[0.25, 0.5, 1, 2].map((r) => (
                <option key={r} value={r}>
                  {String(r).replace('.', decimal)}×
                </option>
              ))}
            </select>
          )}
        </div>
        <div className="rv-vrow rv-vrow2">
          {both ? (
            <fieldset className="vw-mini" aria-label={rv('mode.label')}>
              {MODES.map((m) => (
                <button key={m} type="button" aria-pressed={mode === m} onClick={() => setMode(m)}>
                  {rv(`mode.${m === 'overlay' ? 'overlay' : m === 'side' ? 'side' : 'one'}`)}
                </button>
              ))}
            </fieldset>
          ) : null}
          {both && mode === 'one' ? (
            <fieldset className="vw-mini" aria-label={rv('flip')}>
              {(['before', 'after'] as const).map((w) => (
                <button
                  key={w}
                  type="button"
                  aria-pressed={showing === w}
                  onClick={() => setShowing(w)}
                >
                  {w === 'before' ? rv('before') : rv('now')}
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
          <button
            type="button"
            className="btn quiet sm rv-mark-tool"
            onClick={() => note(null)}
            title={`${rv('video.note')} (C)`}
          >
            <Icon name="plus" />
            {rv('video.note')}
          </button>
        </div>
      </div>
    </div>
  );
}
