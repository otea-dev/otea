// The person's usual liking, on the Preferences page: one question with three drawn answers, the
// same the assistant asks.

import { LIKINGS, type Liking } from '../../../src/core/diagram-look.ts';
import { t } from '../i18n/i18n.ts';
import { Choices } from './LookPanel.tsx';
import { MiniDiagram } from './MiniDiagram.tsx';
import { keepStyle, useLiking } from './style-pref.ts';
import './looks.css';

export function StylePreference() {
  const liking = useLiking();
  return (
    <div className="dl-preference">
      <p className="dl-question">{t('style.question')}</p>
      <Choices<Liking>
        className="dl-likings"
        label={t('style.question')}
        value={liking}
        onPick={keepStyle}
        options={LIKINGS.map((each) => ({
          value: each,
          name: t(`style.liking.${each}`),
          mark: (
            <>
              <MiniDiagram liking={each} />
              <span>{t(`style.liking.${each}`)}</span>
            </>
          ),
        }))}
      />
      <p className="gnote">{t('style.prefNote')}</p>
    </div>
  );
}
