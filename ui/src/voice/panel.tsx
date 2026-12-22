// The box that says what dictation is doing: what it will download (and the person's yes), how it
// goes, the words as they are heard, why it could not. With the controller and the models' list, it
// is a chunk of its own, loaded on the first tap (Dictation.tsx): the app's first load does not
// carry dictation.
import { useEffect, useRef, useState } from 'react';
import { t } from '../i18n/i18n.ts';
import { Button } from '../kit/Button.tsx';
import { bytesOf, LIGHT_MODEL, MODELS, type ModelId, megabytes } from './catalog.ts';
import type { Dictation, State } from './controller.ts';

export { dictation } from './controller.ts';

export interface Spot {
  before: string;
  after: string;
  start: number;
  end: number;
}

// How long it has listened: seen, not read aloud (it changes every second).
function Clock({ since }: { since: number }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(tick);
  }, []);
  const seconds = Math.max(0, Math.floor((now - since) / 1000));
  const time = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
  return <span aria-hidden="true">· {time}</span>;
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
  if (state.kind === 'preparing') return <p role="status">{t('voice.starting')}</p>;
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

export function VoiceBox({ at, state, spot }: { at: Dictation; state: State; spot: Spot }) {
  const done = useRef<HTMLButtonElement>(null);
  const listening = state.kind === 'listening';
  const text = useRef<HTMLParagraphElement>(null);
  const caret = useRef<HTMLSpanElement>(null);
  // A long dictation scrolls in its own box, the place being written kept in sight.
  useEffect(() => {
    const box = text.current;
    const mark = caret.current;
    if (!box || !mark || state.kind !== 'listening') return;
    const below = mark.offsetTop + mark.offsetHeight - (box.scrollTop + box.clientHeight);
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
          <div className="vc-status">
            <span className="vc-dot" aria-hidden="true" />
            <p role="status">
              {state.kind !== 'listening'
                ? t('voice.finishing')
                : t(state.loaded ? 'voice.listening' : 'voice.preparing')}
            </p>
            {state.kind === 'listening' ? <Clock since={state.since} /> : null}
          </div>
          {/* Read aloud as it grows: each phrase once it is firm, not the words still changing. */}
          <div className="visually-hidden" role="log">
            {state.parts
              .filter((part) => part.firm)
              .map((part, index) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: the phrases are only added to
                <p key={index}>{part.text}</p>
              ))}
          </div>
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
