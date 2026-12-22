// Preferences › Dictation: where speech becomes text (the person's computer, or this device), which
// model, what is there and how large, and taking it away.
import { useEffect, useRef, useState } from 'react';
import { language, t } from '../i18n/i18n.ts';
import { Button } from '../kit/Button.tsx';
import { Seg } from '../kit/Seg.tsx';
import { bytesOf, MODELS, type ModelId, megabytes } from './catalog.ts';
import { useDictationState } from './controller.ts';
import { VoiceSeat } from './Dictation.tsx';
import { Licence, VoiceSteps } from './panel.tsx';
import type { Source } from './source.ts';
import type { Held } from './store.ts';
import { voiceSupported } from './supported.ts';

const IDS = Object.keys(MODELS) as ModelId[];

function Settings() {
  const { at, state, owner } = useDictationState();
  const id = useRef({}).current;
  const [held, setHeld] = useState<Partial<Record<ModelId, Held>>>({});
  // The computer did not answer: nothing is said about what it has.
  const [gone, setGone] = useState(false);
  const stored = at.stored();
  const chosen = at.chosen();
  const where = at.where();
  const computer = where === 'computer';
  // biome-ignore lint/correctness/useExhaustiveDependencies: read again when the device changes
  useEffect(() => {
    let on = true;
    Promise.all(IDS.map(async (model) => [model, await at.held(model)] as const)).then(
      (all) => {
        if (!on) return;
        setHeld(Object.fromEntries(all));
        setGone(false);
      },
      () => {
        if (!on) return;
        setHeld({});
        setGone(true);
      },
    );
    return () => {
      on = false;
    };
  }, [at, stored, state.kind]);

  const says = (model: ModelId) => {
    const there = held[model];
    const mb = megabytes(bytesOf(MODELS[model]));
    if (there?.complete) {
      return t(computer ? 'voice.computer.here' : 'voice.settings.here', { mb });
    }
    if (there && there.bytes > 0)
      return t('voice.settings.partly', { done: megabytes(there.bytes), mb });
    return t('voice.settings.absent', { mb });
  };

  return (
    <div className="vc-settings">
      <p className="gnote">{t(computer ? 'voice.computer.note' : 'voice.settings.note')}</p>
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
      <Seg<ModelId>
        well
        label={t('voice.settings.model')}
        value={chosen}
        options={IDS.map((model) => ({ value: model, label: MODELS[model].name }))}
        onChange={(model) => at.choose(model)}
      />
      {gone ? <p role="status">{t('voice.error.unreachable')}</p> : null}
      <ul>
        {IDS.map((model) => (
          <li key={model} data-model={model}>
            <p>
              <b>{MODELS[model].name}</b>
              {gone ? null : ` · ${says(model)}`}
            </p>
            <p className="gnote">{t(`voice.settings.${model}`)}</p>
            <div className="vc-acts">
              {gone || held[model]?.complete ? null : (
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
                  {t('voice.settings.download')}
                </Button>
              )}
              {held[model] && held[model].bytes > 0 && held[model].deletable !== false ? (
                <Button size="sm" variant="text" onClick={() => void at.remove(model)}>
                  {t(computer ? 'voice.computer.delete' : 'voice.settings.delete')}
                </Button>
              ) : null}
              <Licence model={model} />
            </div>
            {held[model] && held[model].bytes > 0 && held[model].deletable === false ? (
              <p className="gnote">{t('voice.computer.deleteThere')}</p>
            ) : null}
          </li>
        ))}
      </ul>
      {/* What is asked for here ends when the person leaves: its seat goes with the page. */}
      <VoiceSeat id={id} box="settings" bare={!(owner === id && state.kind !== 'idle')}>
        {owner === id && state.kind !== 'idle' ? (
          <div className="vc-box" data-kind={state.kind}>
            <VoiceSteps at={at} state={state} />
          </div>
        ) : null}
      </VoiceSeat>
    </div>
  );
}

export function VoiceSettings() {
  if (!voiceSupported()) return <p className="gnote">{t('voice.settings.insecure')}</p>;
  return <Settings />;
}
