import { decisionsOf } from '../../../src/core/board/questions.ts';
import { momentLabel } from '../format.ts';
import { t } from '../i18n/i18n.ts';
import type { ItemEvent } from '../types.ts';

// What the person decided on this item, read straight from the answers they gave (the events of their
// own acts): the option they tapped and their words, to the question that was asked, attributed to
// them with the date. One reading for the desk and the phone (core/board/questions.ts decisionsOf):
// nothing an agent writes on the item is ever shown as their decision. `said`: the question whose
// answer the page already says in a card of its own, so it is not said twice.
export function Decisions({
  events,
  now,
  said,
}: {
  events: readonly ItemEvent[];
  now: number;
  said?: number | undefined;
}) {
  const decided = decisionsOf(events).filter(({ question }) => question !== said);
  if (decided.length === 0) return null;
  return (
    <section className="decisions" data-decisions="" aria-label={t('decisions.title')}>
      <h3 className="decisions-t">{t('decisions.title')}</h3>
      <ol>
        {decided.map(({ question, text, answer }) => (
          <li key={question}>
            <p className="decisions-q">{text}</p>
            <p className="decisions-a">
              {answer?.mode === 'delegated' ? t('decisions.delegated') : (answer?.text ?? '')}
            </p>
            <p className="decisions-by">
              {t('decisions.by', {
                who: answer?.by ?? '',
                at: answer ? momentLabel(answer.at, now) : '',
              })}
              {answer?.via ? ` · ${t('decisions.noted', { agent: answer.via })}` : ''}
            </p>
          </li>
        ))}
      </ol>
    </section>
  );
}
