// The microphone beside a text box, and the box that says what dictation is doing: what it will
// download (and the person's yes), how it goes, the words as they are heard, why it could not. The
// host places the two; the textarea is hidden while the words are heard, and its text changes only
// when the person ends it, at the caret.
import { type RefObject, useEffect, useRef, useState } from 'react';
import { language, t } from '../i18n/i18n.ts';
import { Button } from '../kit/Button.tsx';
import { Icon } from '../kit/Icon.tsx';
import { bytesOf, LIGHT_MODEL, MODELS, type ModelId, megabytes } from './catalog.ts';
import { type Dictation, type State, useDictationState, voiceSupported } from './controller.ts';
import { insertAt } from './words.ts';

export type Change = (was: string) => string;

interface Spot {
  before: string;
  after: string;
  start: number;
  end: number;
}

const touch = () =>
  typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches === true;

export function useDictation({
  field,
  onText,
  enabled = true,
  disabled = false,
  keep = false,
}: {
  // The box's text outlives it (a kept draft): leaving the view ends the dictation and writes what
  // was heard there, instead of dropping it.
  keep?: boolean;
  field: RefObject<HTMLTextAreaElement | null>;
  // Changes the box's text. The one given at the tap is the one the words go to.
  onText: (change: Change) => void;
  // The box is on screen (a sheet that closes ends its dictation).
  enabled?: boolean;
  disabled?: boolean;
}) {
  const supported = voiceSupported();
  const { at, state, owner } = useDictationState();
  const id = useRef({}).current;
  const mine = supported && owner === id && state.kind !== 'idle';
  const listening = mine && (state.kind === 'listening' || state.kind === 'finishing');
  const spot = useRef<Spot>({ before: '', after: '', start: 0, end: 0 });
  // A box nobody has put the caret in takes the words at its end.
  const touched = useRef(false);

  useEffect(() => {
    const el = field.current;
    if (!el) return;
    const mark = () => {
      touched.current = true;
    };
    el.addEventListener('focus', mark);
    return () => el.removeEventListener('focus', mark);
  });

  useEffect(() => {
    field.current?.toggleAttribute('data-voice-hidden', listening);
  }, [field, listening]);

  useEffect(() => {
    if (!enabled && at.owner() === id && at.state().kind !== 'idle') at.cancel();
  }, [enabled, at, id]);

  // The box went away (a sheet, a view): the microphone closes. What it heard goes with it, unless
  // the box's text is kept.
  useEffect(
    () => () => {
      const { kind } = at.state();
      if (at.owner() !== id || kind === 'idle') return;
      if (keep && kind === 'listening') void at.stop();
      else if (!(keep && kind === 'finishing')) at.cancel();
    },
    [at, id, keep],
  );

  useEffect(() => {
    if (!listening) return;
    const onEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      at.cancel();
    };
    document.addEventListener('keydown', onEscape, true);
    return () => document.removeEventListener('keydown', onEscape, true);
  }, [listening, at]);

  const press = () => {
    const el = field.current;
    const value = el?.value ?? '';
    const placed = el !== null && (touched.current || document.activeElement === el);
    const start = placed ? (el?.selectionStart ?? value.length) : value.length;
    const end = placed ? (el?.selectionEnd ?? value.length) : value.length;
    // A tap that ends a dictation keeps the place the first tap took.
    if (!listening)
      spot.current = { before: value.slice(0, start), after: value.slice(end), start, end };
    void at.press({
      id,
      lang: language(),
      insert: (words) => {
        let caret = 0;
        onText((was) => {
          const made = insertAt(was, spot.current.start, spot.current.end, words);
          caret = made.caret;
          return made.value;
        });
        requestAnimationFrame(() => {
          const box = field.current;
          if (!box) return;
          box.setSelectionRange(caret, caret);
          // On a phone the focus would raise the keyboard over what was just written.
          if (!touch()) box.focus();
        });
      },
    });
  };

  const button =
    supported && !disabled ? (
      <button
        type="button"
        className="vc-mic"
        aria-label={t('voice.dictate')}
        data-tip={touch() ? undefined : t('voice.dictate')}
        aria-pressed={listening}
        onClick={press}
      >
        <Icon name="mic" />
      </button>
    ) : null;

  const box = mine ? <VoiceBox at={at} state={state} spot={spot.current} /> : null;

  return { supported, listening, button, box };
}

function Clock({ since, loaded }: { since: number; loaded: boolean }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(tick);
  }, []);
  const seconds = Math.max(0, Math.floor((now - since) / 1000));
  const time = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
  return <>{t(loaded ? 'voice.listening' : 'voice.preparing', { time })}</>;
}

const sizeOf = (model: ModelId) => megabytes(bytesOf(MODELS[model]));

export function Licence({ model }: { model: ModelId }) {
  const { name, licence, licenceUrl } = MODELS[model];
  return (
    <a className="vc-licence" href={licenceUrl} target="_blank" rel="noreferrer noopener">
      {t('voice.licence', { name, licence })}
    </a>
  );
}

// The states before and after listening, shared with the settings: what will be downloaded and the
// person's yes, how it goes, and why it could not.
export function VoiceSteps({ at, state }: { at: Dictation; state: State }) {
  if (state.kind === 'consent') {
    const { model, held } = state;
    const other: ModelId = model === LIGHT_MODEL ? 'parakeet' : LIGHT_MODEL;
    const memory = (navigator as { deviceMemory?: number }).deviceMemory;
    return (
      <>
        <b className="vc-title">{t('voice.title')}</b>
        <p>{t('voice.consent', { name: MODELS[model].name, mb: sizeOf(model) })}</p>
        {held > 0 ? <p>{t('voice.consent.partial', { mb: megabytes(held) })}</p> : null}
        {model !== LIGHT_MODEL && memory !== undefined && memory <= 4 ? (
          <p>{t('voice.consent.lowMemory')}</p>
        ) : null}
        <div className="vc-acts">
          <Button variant="primary" size="sm" className="vc-yes" onClick={() => void at.accept()}>
            {t('voice.consent.yes', { mb: megabytes(state.total - held) })}
          </Button>
          <Button size="sm" onClick={at.cancel}>
            {t('voice.consent.no')}
          </Button>
          <Button
            variant="text"
            size="sm"
            onClick={() => {
              at.choose(other);
              void at.offer(other);
            }}
          >
            {t(other === LIGHT_MODEL ? 'voice.consent.light' : 'voice.consent.full', {
              name: MODELS[other].name,
              mb: sizeOf(other),
            })}
          </Button>
        </div>
        <Licence model={model} />
      </>
    );
  }
  if (state.kind === 'downloading') {
    const words = t('voice.downloading', {
      name: MODELS[state.model].name,
      done: megabytes(state.loaded),
      mb: megabytes(state.total),
    });
    return (
      <>
        <p>{words}</p>
        <progress value={state.loaded} max={state.total} aria-label={words} />
        <div className="vc-acts">
          <Button size="sm" onClick={at.cancel}>
            {t('voice.pause')}
          </Button>
        </div>
      </>
    );
  }
  if (state.kind === 'checking') return <p role="status">{t('voice.checking')}</p>;
  if (state.kind === 'ready') {
    return (
      <div className="vc-acts">
        <p role="status">{t('voice.ready')}</p>
        <Button size="sm" onClick={at.cancel}>
          {t('voice.ok')}
        </Button>
      </div>
    );
  }
  if (state.kind !== 'error') return null;
  const resumes = state.code === 'network';
  const again = !['offline', 'full'].includes(state.code);
  return (
    <>
      <p role="alert">{t(`voice.error.${state.code}`)}</p>
      <div className="vc-acts">
        {state.light ? (
          <Button variant="primary" size="sm" onClick={() => void at.switchToLight()}>
            {t('voice.useLight', { name: MODELS[LIGHT_MODEL].name, mb: sizeOf(LIGHT_MODEL) })}
          </Button>
        ) : null}
        {again ? (
          <Button size="sm" onClick={() => void at.retry()}>
            {t(resumes ? 'voice.resume' : 'voice.retry')}
          </Button>
        ) : null}
        <Button size="sm" variant="text" onClick={at.cancel}>
          {t('voice.close')}
        </Button>
      </div>
    </>
  );
}

function VoiceBox({ at, state, spot }: { at: Dictation; state: State; spot: Spot }) {
  const done = useRef<HTMLButtonElement>(null);
  const listening = state.kind === 'listening';
  const text = useRef<HTMLParagraphElement>(null);
  const caret = useRef<HTMLSpanElement>(null);
  // A long dictation scrolls in its own box, the place being written kept in sight.
  useEffect(() => {
    const box = text.current;
    const at = caret.current;
    if (!box || !at || state.kind !== 'listening') return;
    const below = at.offsetTop + at.offsetHeight - (box.scrollTop + box.clientHeight);
    if (below > 0) box.scrollTop += below;
  }, [state]);
  // Enter and Space end it at once, and a phone's keyboard goes down.
  useEffect(() => {
    if (!listening) return;
    done.current?.focus({ preventScroll: true });
    // The conversation's box grows downwards: keep the whole of it in sight.
    done.current?.closest('.hb-composer')?.scrollIntoView({ block: 'nearest' });
  }, [listening]);
  return (
    <section className="vc-box" aria-label={t('voice.title')} data-kind={state.kind}>
      {state.kind === 'listening' || state.kind === 'finishing' ? (
        <>
          <p className="vc-status" role="status">
            <span className="vc-dot" aria-hidden="true" />
            {state.kind === 'listening' ? (
              <Clock since={state.since} loaded={state.loaded} />
            ) : (
              t('voice.finishing')
            )}
          </p>
          <p ref={text} className="vc-text">
            {spot.before}
            {state.parts.map((part, index) => (
              <span
                // biome-ignore lint/suspicious/noArrayIndexKey: the phrases are only added to
                key={index}
                className={part.firm ? 'vc-firm' : 'vc-provisional'}
                title={part.firm ? undefined : t('voice.provisional')}
              >
                {index === 0 && spot.before !== '' && !/\s$/.test(spot.before) ? ' ' : ''}
                {index > 0 ? ' ' : ''}
                {part.text}
              </span>
            ))}
            <span ref={caret} className="vc-caret" aria-hidden="true" />
            {spot.after === '' ? '' : ' '}
            {spot.after}
          </p>
          <div className="vc-acts">
            <Button ref={done} variant="primary" size="sm" disabled={!listening} onClick={at.stop}>
              {t('voice.done')}
            </Button>
            <Button size="sm" onClick={at.cancel}>
              {t('voice.cancel')}
            </Button>
          </div>
          <p className="vc-hint">{t('voice.hint')}</p>
        </>
      ) : (
        <VoiceSteps at={at} state={state} />
      )}
    </section>
  );
}
