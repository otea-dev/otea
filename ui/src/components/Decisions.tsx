import { type ReactNode, useId, useLayoutEffect, useRef, useState } from 'react';
import { decisionsOf } from '../../../src/core/board/questions.ts';
import { momentLabel } from '../format.ts';
import { t } from '../i18n/i18n.ts';
import type { ItemEvent } from '../types.ts';

// A question and its answer held to a few lines each, with one «show all» for both when either is cut:
// an agent's question can be a whole paragraph, and what is looked for here is the answer.
function Short({ question, answer }: { question: ReactNode; answer: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const id = useId();
  const [cut, setCut] = useState(false);
  const [open, setOpen] = useState(false);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el || open) return;
    const measure = () =>
      setCut([...el.children].some((part) => part.scrollHeight > part.clientHeight + 1));
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, [open]);
  return (
    <>
      <div ref={box} id={id} className="decisions-short" data-open={open ? 'true' : undefined}>
        <p className="decisions-q">{question}</p>
        <p className="decisions-a">{answer}</p>
      </div>
      {cut || open ? (
        <button
          type="button"
          className="lnk decisions-more"
          aria-expanded={open}
          aria-controls={id}
          onClick={() => setOpen(!open)}
        >
          {open ? t('sheet.d.lessValue') : t('sheet.d.allValue')}
        </button>
      ) : null}
    </>
  );
}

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
            <Short
              question={text}
              answer={
                answer?.mode === 'delegated' ? t('decisions.delegated') : (answer?.text ?? '')
              }
            />
            <p className="decisions-by">
              {t('decisions.by', {
                // A person with no name of their own is recorded as «human»: said as «you».
                who: answer?.by === 'human' ? t('sheet.d.youLower') : (answer?.by ?? ''),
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
