// What dictation says beyond the word of its strip: the first time, the window to choose a model;
// then what the strip says at the box's edge (a download, why it could not, that it is ready); and in
// Preferences the same steps with their details. With the controller, the models and the writer, it is a chunk of its
// own, loaded on the first tap (Dictation.tsx): the app's first load does not carry dictation.
import { useEffect, useId, useRef, useState } from 'react';
import { t } from '../i18n/i18n.ts';
import { Button } from '../kit/Button.tsx';
import { Icon } from '../kit/Icon.tsx';
import { Pop } from '../kit/pop/Pop.tsx';
import { BottomSheet } from '../phone/BottomSheet.tsx';
import { bytesOf, DEFAULT_MODEL, LIGHT_MODEL, MODELS, type ModelId, megabytes } from './catalog.ts';
import type { Dictation, Failure, State } from './controller.ts';

export { dictation } from './controller.ts';
export { openWriter } from './writer.ts';

const sizeOf = (model: ModelId) => megabytes(bytesOf(MODELS[model]));

// A device that says it has little memory is told the light model is the one for it.
const littleMemory = () => {
  const memory = (navigator as { deviceMemory?: number }).deviceMemory;
  return memory !== undefined && memory <= 4;
};

const onPhone = () =>
  typeof matchMedia === 'function' && matchMedia('(max-width: 720px)').matches === true;

// The model to recommend. This device's memory matters only when this device runs it, and a phone's
// own model is never the recommended way.
export const recommendedIn = (where: 'here' | 'computer'): ModelId | null =>
  where === 'computer'
    ? DEFAULT_MODEL
    : onPhone()
      ? null
      : littleMemory()
        ? LIGHT_MODEL
        : DEFAULT_MODEL;

// A model's row, here and in Preferences: its name, the recommended one marked, and its size.
export function ModelName({ model, recommended }: { model: ModelId; recommended: boolean }) {
  return (
    <span className="vc-row-name">
      {MODELS[model].name}
      {recommended ? <em className="vc-rec">{t('voice.choose.recommended')}</em> : null}
    </span>
  );
}

export function ModelSize({ model }: { model: ModelId }) {
  return <span className="vc-row-size">{sizeOf(model)} MB</span>;
}

export function Licence({ model }: { model: ModelId }) {
  const { name, licence, licenceUrl } = MODELS[model];
  return (
    <a className="vc-licence" href={licenceUrl} target="_blank" rel="noreferrer noopener">
      {t('voice.licence', { name, licence })}
    </a>
  );
}

// The first time: the models as rows to choose from, and one button that downloads the chosen one.
// Licences and the rest are Preferences'.
function Choice({ at, state }: { at: Dictation; state: State & { kind: 'consent' } }) {
  const computer = at.where() === 'computer';
  // This device's memory matters only when this device runs the model.
  const low = !computer && littleMemory();
  const recommended = low ? LIGHT_MODEL : DEFAULT_MODEL;
  const [pick, setPick] = useState<ModelId>(low ? LIGHT_MODEL : state.model);
  const [here, setHere] = useState<Partial<Record<ModelId, number>>>({ [state.model]: state.held });
  const group = useId();
  useEffect(() => {
    let on = true;
    for (const model of [DEFAULT_MODEL, LIGHT_MODEL]) {
      at.held(model).then(
        ({ bytes }) => {
          if (on) setHere((was) => ({ ...was, [model]: bytes }));
        },
        () => undefined,
      );
    }
    return () => {
      on = false;
    };
  }, [at]);
  const line = (model: ModelId) =>
    t(low ? (`voice.choose.${model}.low` as const) : (`voice.choose.${model}` as const));
  return (
    <div className="vc-choose">
      <b className="vc-title">{t('voice.title')}</b>
      <fieldset className="vc-rows">
        <legend className="visually-hidden">{t('voice.settings.model')}</legend>
        {[recommended, recommended === DEFAULT_MODEL ? LIGHT_MODEL : DEFAULT_MODEL].map((model) => (
          <label key={model} className="vc-row" data-model={model}>
            <input
              type="radio"
              name={group}
              checked={pick === model}
              onChange={() => setPick(model)}
            />
            <ModelName model={model} recommended={model === recommended} />
            <ModelSize model={model} />
            <span className="vc-row-line">{line(model)}</span>
          </label>
        ))}
      </fieldset>
      <p className="vc-stays">
        {t(computer ? 'voice.choose.stays.computer' : 'voice.choose.stays')}
      </p>
      <Button variant="primary" className="vc-yes" onClick={() => void at.accept(pick)}>
        {getIt(pick, here[pick] ?? 0)}
      </Button>
    </div>
  );
}

// The button that gets a model: the size its row says, or, with part of it there already, that the
// download goes on (no second number to set against the first).
const getIt = (model: ModelId, held: number) =>
  held > 0 ? t('voice.resume') : t('voice.consent.yes', { mb: sizeOf(model) });

// Whole over the box it is for, 8 px clear of it, its right edge by the microphone's; under the box
// where there is no room above.
const overBox = (mic: Element | null, box: Element | null) => (card: HTMLElement) => {
  if (!mic) return;
  const at = mic.getBoundingClientRect();
  const around = (box ?? mic).getBoundingClientRect();
  const width = card.offsetWidth;
  const height = card.offsetHeight;
  card.style.left = `${Math.max(12, Math.min(window.innerWidth - width - 12, at.right + 12 - width))}px`;
  const above = Math.min(at.top, around.top) - height - 8;
  const under = Math.max(at.bottom, around.bottom) + 8;
  card.style.top = `${above >= 8 ? above : Math.min(under, window.innerHeight - height - 8)}px`;
};

export function VoiceChooser({
  at,
  state,
  open,
  mic,
  box,
}: {
  at: Dictation;
  state: State;
  open: boolean;
  mic: HTMLElement | null;
  box: HTMLElement | null;
}) {
  // What it showed last, kept while it goes.
  const last = useRef<(State & { kind: 'consent' }) | null>(null);
  if (state.kind === 'consent') last.current = state;
  const shows = last.current;
  if (!shows) return null;
  const phone = onPhone();
  const close = () => {
    if (at.state().kind === 'consent') at.cancel();
  };
  return phone ? (
    <BottomSheet
      open={open}
      label={t('voice.title')}
      className="vc-sheet"
      from={() => mic}
      onClose={close}
    >
      <div data-i="">
        <Choice at={at} state={shows} />
      </div>
    </BottomSheet>
  ) : (
    <Pop
      open={open}
      anchor={mic}
      edge="bottom"
      place={overBox(mic, box)}
      role="dialog"
      label={t('voice.title')}
      className="vc-pop"
      onClose={close}
    >
      <Choice at={at} state={shows} />
    </Pop>
  );
}

// Errors that are over once the thing they speak of changes, and the line with them.
function useSolved(at: Dictation, code: Failure | 'ready' | null) {
  useEffect(() => {
    if (!code) return;
    const gone = () => {
      const now = at.state();
      if (now.kind === 'error' || now.kind === 'ready') at.cancel();
    };
    // Said and read: it leaves.
    if (code === 'empty' || code === 'ready') {
      const timer = setTimeout(gone, code === 'empty' ? 5000 : 8000);
      return () => clearTimeout(timer);
    }
    if (code === 'offline') {
      window.addEventListener('online', gone);
      return () => window.removeEventListener('online', gone);
    }
    if (code === 'nomic' || code === 'lost') {
      const devices = navigator.mediaDevices;
      devices?.addEventListener?.('devicechange', gone);
      return () => devices?.removeEventListener?.('devicechange', gone);
    }
    if (code !== 'denied') return;
    let permission: PermissionStatus | null = null;
    let on = true;
    const changed = () => {
      if (permission && permission.state !== 'denied') gone();
    };
    navigator.permissions?.query({ name: 'microphone' as PermissionName }).then(
      (status) => {
        if (!on) return;
        permission = status;
        status.addEventListener('change', changed);
      },
      () => undefined,
    );
    return () => {
      on = false;
      permission?.removeEventListener('change', changed);
    };
  }, [at, code]);
}

// Why it could not, with what can be done about it.
// The errors that name the device, said of the computer when it transcribes.
const why = (at: Dictation, state: State & { kind: 'error' }) => {
  const { code, kept } = state;
  const said =
    at.where() === 'computer' &&
    (code === 'offline' || code === 'full' || code === 'memory' || code === 'cpu')
      ? t(`voice.computer.${code}`)
      : t(`voice.error.${code}`);
  if (!kept) return said;
  // What else it says of kept words would not be true here: they are not all in the box.
  const first = code === 'unreachable' ? t('voice.computer.gone') : said;
  return `${first} ${t(kept === 'cut' ? 'voice.kept.cut' : 'voice.kept.all')}`;
};

const checking = (at: Dictation) =>
  t(at.where() === 'computer' ? 'voice.computer.checking' : 'voice.checking');

// In the strip there is room for one button: with a second way out, the light model is a quiet link
// at the end of the words.
function Why({
  at,
  state,
  strip = false,
}: {
  at: Dictation;
  state: State & { kind: 'error' };
  strip?: boolean;
}) {
  const again = !['offline', 'full', 'cpu'].includes(state.code);
  const link = strip && again && state.light === true;
  const light = strip
    ? t('voice.useLight.short', { mb: sizeOf(LIGHT_MODEL) })
    : t('voice.useLight', { name: MODELS[LIGHT_MODEL].name, mb: sizeOf(LIGHT_MODEL) });
  return (
    <>
      <p role="alert">
        {why(at, state)}
        {link ? (
          <>
            {' '}
            <button type="button" className="vc-link" onClick={() => void at.switchToLight()}>
              {light}
            </button>
          </>
        ) : null}
      </p>
      <div className="vc-acts">
        {state.light && !link ? (
          <Button variant="text" size="sm" onClick={() => void at.switchToLight()}>
            {light}
          </Button>
        ) : null}
        {again ? (
          <Button size="sm" variant="text" onClick={() => void at.retry()}>
            {t(state.code === 'network' ? 'voice.resume' : 'voice.retry')}
          </Button>
        ) : null}
      </div>
    </>
  );
}

// What the strip says.
export function VoiceLine({ at, state }: { at: Dictation; state: State }) {
  useSolved(at, state.kind === 'error' ? state.code : state.kind === 'ready' ? 'ready' : null);
  if (!['downloading', 'checking', 'ready', 'error'].includes(state.kind)) return null;
  return (
    <section className="vc-box" aria-label={t('voice.title')} data-kind={state.kind}>
      {state.kind === 'downloading' ? (
        <>
          <p>
            {t('voice.download.progress', {
              percent: Math.floor((100 * state.loaded) / Math.max(1, state.total)),
            })}
          </p>
          <div className="vc-acts">
            <Button size="sm" variant="text" onClick={at.cancel}>
              {t('voice.download.stop')}
            </Button>
          </div>
        </>
      ) : state.kind === 'checking' ? (
        <p role="status">{checking(at)}</p>
      ) : state.kind === 'ready' ? (
        <p role="status">{t('voice.ready')}</p>
      ) : state.kind === 'error' ? (
        <Why at={at} state={state} strip />
      ) : null}
      {state.kind === 'error' || state.kind === 'ready' ? (
        <button type="button" className="vc-x" aria-label={t('voice.close')} onClick={at.cancel}>
          <Icon name="x" />
        </button>
      ) : null}
    </section>
  );
}

// Preferences, under the models' rows: the person's yes for a download, how it goes, and why it
// could not.
export function VoiceSteps({ at, state }: { at: Dictation; state: State }) {
  if (state.kind === 'consent') {
    return (
      <>
        <p>{t(at.where() === 'computer' ? 'voice.computer.consent' : 'voice.consent')}</p>
        <div className="vc-acts">
          <Button variant="primary" size="sm" className="vc-yes" onClick={() => void at.accept()}>
            {getIt(state.model, state.held)}
          </Button>
          <Button size="sm" onClick={at.cancel}>
            {t('voice.consent.no')}
          </Button>
        </div>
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
  if (state.kind === 'checking') return <p role="status">{checking(at)}</p>;
  if (state.kind === 'ready') {
    return (
      <div className="vc-acts">
        <p role="status">{t('voice.ready.settings')}</p>
        <Button size="sm" onClick={at.cancel}>
          {t('voice.ok')}
        </Button>
      </div>
    );
  }
  return state.kind === 'error' ? (
    <>
      <Why at={at} state={state} />
      <div className="vc-acts">
        <Button size="sm" variant="text" onClick={at.cancel}>
          {t('voice.close')}
        </Button>
      </div>
    </>
  ) : null;
}
