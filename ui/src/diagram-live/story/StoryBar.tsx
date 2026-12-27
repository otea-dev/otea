// The player's controls and the step's sentence, under the drawing: play or pause, back, forward,
// which step, and the way out. Keys do the same while it is open.

import { useEffect, useRef } from 'react';
import { t } from '../../i18n/i18n.ts';
import type { StoryFrame } from './frame.ts';
import type { Story } from './useStory.ts';
import './story.css';

// What a screen reader hears of a step, once: its place, its sentence and the datum.
export function saidOf(frame: StoryFrame): string {
  const { datum } = frame;
  const sentence = frame.say.replace(/[.\s]*$/, '.');
  return [
    t('live.story.step', { n: frame.step + 1, count: frame.count }),
    sentence,
    datum
      ? datum.before !== undefined
        ? t('live.story.becomes', { before: datum.before, after: datum.after })
        : t(datum.moves ? 'live.story.travels' : 'live.story.datum', { name: datum.after })
      : '',
  ]
    .filter(Boolean)
    .join(' ');
}

const GLYPHS = {
  play: 'M5 3.2 12.6 8 5 12.8Z',
  pause: 'M5.4 3.5v9M10.6 3.5v9',
  back: 'M10 3.5 5.5 8l4.5 4.5',
  next: 'M6 3.5 10.5 8 6 12.5',
  again: 'M3.6 8a4.4 4.4 0 1 0 1.5-3.3M3.6 2.6v2.6h2.6',
  close: 'M4.75 4.75 11.25 11.25M11.25 4.75 4.75 11.25',
} as const;

const Glyph = ({ name }: { name: keyof typeof GLYPHS }) => (
  <svg className="ds-glyph" data-glyph={name} viewBox="0 0 16 16" aria-hidden="true">
    <path d={GLYPHS[name]} />
  </svg>
);

export function StoryBar({
  story,
  local = false,
}: {
  story: Story;
  // One picture among others on a page: its keys are its own only while the focus is in it.
  local?: boolean;
}) {
  const { frame, on, mode, count } = story;
  const main = useRef<HTMLButtonElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const was = useRef(on);
  // Focus follows the player in and back out.
  useEffect(() => {
    if (was.current === on) return;
    was.current = on;
    (on ? main : opener).current?.focus({ preventScroll: true });
    // Among other things on a page, the drawing and its player are brought into view together.
    if (on && local)
      requestAnimationFrame(() =>
        main.current?.closest('.dl-still')?.scrollIntoView?.({ block: 'nearest' }),
      );
  }, [on, local]);

  const step = frame?.step ?? 0;
  const now = useRef(story);
  now.current = story;
  const stepNow = useRef(step);
  stepNow.current = step;
  useEffect(() => {
    if (!on) return;
    // Before anything else reads them: the canvas's and the review's keys wait outside.
    const keys = (e: KeyboardEvent) => {
      const from = e.target as HTMLElement | null;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (from?.closest?.('input, textarea, select, [contenteditable="true"]')) return;
      // A menu or dialog over the player keeps its keys; the one that holds the player does not.
      const pop = from?.closest?.('.pop');
      if (pop && !pop.contains(main.current)) return;
      if (local && !main.current?.closest('.dl-still')?.contains(from)) return;
      const { go, toggle, close } = now.current;
      const press: Record<string, () => void> = {
        ArrowLeft: () => go(stepNow.current - 1),
        ArrowRight: () => go(stepNow.current + 1),
        Home: () => go(0),
        End: () => go(now.current.count - 1),
        Escape: close,
        // A button pressed with the space bar does its own thing.
        ...(from?.closest?.('button, a') ? {} : { ' ': toggle }),
      };
      const does = press[e.key];
      if (!does) return;
      e.preventDefault();
      e.stopPropagation();
      does();
    };
    window.addEventListener('keydown', keys, true);
    return () => window.removeEventListener('keydown', keys, true);
  }, [on, local]);

  if (!story.has) return null;
  const playing = mode === 'playing';
  const again = !playing && step === count - 1 && mode !== 'paused';
  const word = playing
    ? t('live.story.pause')
    : again
      ? t('live.story.again')
      : t('live.story.resume');
  return (
    <>
      {/* Mounted before there is anything to say, so the first step is heard too. */}
      <p className="ds-said" role="status" aria-live="polite" aria-atomic="true">
        {on && frame ? saidOf(frame) : ''}
      </p>
      {on && frame ? (
        <section className="ds-bar dl-float" aria-label={t('live.story.title')}>
          <header>
            <span className="ds-count">{t('live.story.step', { n: step + 1, count })}</span>
            <span className="ds-track" aria-hidden="true">
              {Array.from({ length: count }, (_, i) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: places in a fixed line
                <i key={i} data-done={i < step || undefined} data-now={i === step || undefined} />
              ))}
            </span>
            <button
              type="button"
              className="ds-close"
              aria-label={t('live.story.close')}
              onClick={story.close}
            >
              <Glyph name="close" />
            </button>
          </header>
          {/* Said by the region above: not twice. */}
          <p key={step} className="ds-say" aria-hidden="true">
            {frame.say}
          </p>
          <div className="ds-controls">
            <button
              type="button"
              className="ds-turn"
              aria-label={t('live.story.back')}
              // Not `disabled`: focus would be lost on the step before the first.
              aria-disabled={step === 0 || undefined}
              onClick={() => step > 0 && story.go(step - 1)}
            >
              <Glyph name="back" />
            </button>
            <button ref={main} type="button" className="ds-main" onClick={story.toggle}>
              <Glyph name={playing ? 'pause' : again ? 'again' : 'play'} />
              {word}
            </button>
            <button
              type="button"
              className="ds-turn"
              aria-label={t('live.story.next')}
              aria-disabled={step === count - 1 || undefined}
              onClick={() => step < count - 1 && story.go(step + 1)}
            >
              <Glyph name="next" />
            </button>
          </div>
        </section>
      ) : (
        <button
          ref={opener}
          type="button"
          className="ds-open dl-float"
          onClick={() => story.open()}
        >
          <Glyph name="play" />
          {t('live.story.play')}
        </button>
      )}
    </>
  );
}
