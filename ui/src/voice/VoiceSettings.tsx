// Preferences › Dictation: where speech becomes text (the person's computer, or this device) and the
// models as the same rows the first tap offers, each with what is there of it and what can be done.
import { useEffect, useId, useRef, useState } from 'react';
import { language, t } from '../i18n/i18n.ts';
import { Button } from '../kit/Button.tsx';
import { Seg } from '../kit/Seg.tsx';
import { bytesOf, DEFAULT_MODEL, MODELS, type ModelId, megabytes } from './catalog.ts';
import { useDictationState } from './controller.ts';
import { VoiceSeat } from './Dictation.tsx';
import { EngineError } from './engine.ts';
import { Licence, ModelName, ModelSize, recommendedIn, VoiceSteps } from './panel.tsx';
import type { Source } from './source.ts';
import type { Held } from './store.ts';
import { voiceSupported } from './supported.ts';

const IDS = Object.keys(MODELS) as ModelId[];

function Settings() {
  const { at, state, owner } = useDictationState();
  const id = useRef({}).current;
  const group = useId();
  const [held, setHeld] = useState<Partial<Record<ModelId, Held>>>({});
  // What it has could not be asked: the computer did not answer, or the processor cannot run the
  // models. Nothing is said about the models then.
  const [gone, setGone] = useState<'unreachable' | 'cpu' | null>(null);
  const stored = at.stored();
  const chosen = at.chosen();
  const where = at.where();
  const computer = where === 'computer';
  const recommended = recommendedIn(where);
  // biome-ignore lint/correctness/useExhaustiveDependencies: read again when the device changes
  useEffect(() => {
    let on = true;
    Promise.all(IDS.map(async (model) => [model, await at.held(model)] as const)).then(
      (all) => {
        if (!on) return;
        setHeld(Object.fromEntries(all));
        setGone(null);
      },
      (error: unknown) => {
        if (!on) return;
        setHeld({});
        setGone(error instanceof EngineError && error.code === 'cpu' ? 'cpu' : 'unreachable');
      },
    );
    return () => {
      on = false;
    };
  }, [at, stored, state.kind]);

  const says = (model: ModelId) => {
    const there = held[model];
    if (there?.complete) return t(computer ? 'voice.computer.here' : 'voice.settings.here');
    if (there && there.bytes > 0)
      return t('voice.settings.partly', { done: megabytes(there.bytes) });
    return there ? t('voice.settings.absent') : '';
  };
  // What a phone may not take off the computer is said once, under the rows.
  const kept = IDS.some((model) => {
    const there = held[model];
    return there && there.bytes > 0 && there.deletable === false;
  });

  return (
    <div className="vc-settings">
      <div className="vc-where">
        <span aria-hidden="true">{t('voice.place')}</span>
        <Seg<Source['where']>
          well
          label={t('voice.place')}
          value={where}
          options={[
            { value: 'computer', label: t('voice.place.computer') },
            { value: 'here', label: t('voice.place.here') },
          ]}
          onChange={(place) => at.choosePlace(place)}
        />
        {/* With the computer out of reach nothing downloads: saying it does would contradict. */}
        {gone === 'unreachable' ? null : (
          <p className="gnote">
            {t(computer ? 'voice.choose.stays.computer' : 'voice.choose.stays')}
          </p>
        )}
      </div>
      {gone ? (
        <p role="status">
          {gone === 'unreachable'
            ? t('voice.computer.gone')
            : t(computer ? 'voice.computer.cpu' : 'voice.error.cpu')}
        </p>
      ) : null}
      <fieldset className="vc-rows">
        <legend className="visually-hidden">{t('voice.settings.model')}</legend>
        {(recommended === null || recommended === DEFAULT_MODEL ? IDS : [...IDS].reverse()).map(
          (model) => {
            const there = held[model];
            const takes = there && there.bytes > 0 && there.deletable !== false;
            return (
              <div key={model} className="vc-row" data-model={model}>
                <label>
                  <input
                    type="radio"
                    name={group}
                    checked={chosen === model}
                    onChange={() => at.choose(model)}
                  />
                  <ModelName model={model} recommended={model === recommended} />
                  <ModelSize model={model} />
                  <span className="vc-row-line">{gone ? '' : says(model)}</span>
                </label>
                <span className="vc-row-acts">
                  {gone || !there || there.complete ? null : (
                    <Button
                      size="sm"
                      onClick={() =>
                        void at.offer(model, {
                          id,
                          lang: language(),
                          // No box here to speak into: the model only, on a retry too.
                          offerOnly: true,
                          insert: () => undefined,
                        })
                      }
                    >
                      {there.bytes > 0 && there.bytes < bytesOf(MODELS[model])
                        ? t('voice.resume')
                        : t('voice.settings.download')}
                    </Button>
                  )}
                  {takes ? (
                    <Button size="sm" variant="text" onClick={() => void at.remove(model)}>
                      {t(computer ? 'voice.computer.delete' : 'voice.settings.delete')}
                    </Button>
                  ) : null}
                </span>
              </div>
            );
          },
        )}
      </fieldset>
      {kept ? <p className="gnote">{t('voice.computer.deleteThere')}</p> : null}
      {/* What is asked for here ends when the person leaves: its seat goes with the page. */}
      <VoiceSeat id={id} box="settings" bare={!(owner === id && state.kind !== 'idle')}>
        {owner === id && state.kind !== 'idle' ? (
          <div className="vc-box" data-kind={state.kind}>
            <VoiceSteps at={at} state={state} />
          </div>
        ) : null}
      </VoiceSeat>
      <p className="vc-licences">
        {IDS.map((model) => (
          <Licence key={model} model={model} />
        ))}
      </p>
    </div>
  );
}

export function VoiceSettings() {
  if (!voiceSupported()) return <p className="gnote">{t('voice.settings.insecure')}</p>;
  return <Settings />;
}
