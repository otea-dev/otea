// The assistant's one question before the first diagram, answered by looking: each answer is the
// same small diagram drawn that way. Asked while nothing is kept; a wrong answer costs nothing, the
// canvas changes it at once.

import { t } from '../i18n/i18n.ts';
import type { Style } from './looks.ts';
import { MiniDiagram } from './MiniDiagram.tsx';
import './looks.css';

export const ANSWERS = [
  { id: 'colour', style: { colour: true, kinds: true, icons: true } },
  { id: 'sober', style: { colour: false, kinds: true, icons: true } },
  { id: 'colourAlike', style: { colour: true, kinds: false, icons: true } },
  { id: 'soberAlike', style: { colour: false, kinds: false, icons: true } },
] as const satisfies readonly { id: string; style: Style }[];

export function StyleAnswers({
  value,
  onAnswer,
}: {
  value: Style | undefined;
  onAnswer: (style: Style) => void;
}) {
  return (
    // biome-ignore lint/a11y/useSemanticElements: answers drawn as pictures
    <div className="dl-answers" role="group" aria-label={t('style.question')}>
      {ANSWERS.map(({ id, style }) => (
        <button
          key={id}
          type="button"
          aria-pressed={!!value && value.colour === style.colour && value.kinds === style.kinds}
          onClick={() => onAnswer(style)}
        >
          <MiniDiagram style={style} />
          <b>{t(`style.answer.${id}`)}</b>
        </button>
      ))}
    </div>
  );
}
