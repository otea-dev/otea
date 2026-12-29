import { useState } from 'react';
import { isClosed, positionOf } from '../../../../src/core/board/engine.ts';
import { askRulesReview, type ReviewView, type RulesView } from '../../api.ts';
import { useApp } from '../../app/context.tsx';
import { t } from '../../i18n/i18n.ts';
import { Button } from '../../kit/Button.tsx';
import { toast } from '../../kit/index.ts';
import { assistantHere } from '../../listening.ts';
import { hablarHash, hashFor } from '../../selection.ts';
import { dayWords, refusalWords } from './words.ts';

// «Revisar mis reglas»: the assistant looks for rules that ask for opposite things. One line says
// when it last did, whether anything changed since, what it waits for and what is left to answer.

type Side = ReviewView['open'][number]['sides'][number];

export const sideName = (side: Side): string =>
  side.kind === 'file'
    ? side.path
    : t(side.list === 'general' ? 'rules.review.yourGeneral' : 'rules.review.yourProject');

export function ReviewLine({
  review,
  rules,
  changed,
}: {
  review: ReviewView;
  rules: RulesView;
  changed: () => void;
}) {
  const app = useApp();
  const [busy, setBusy] = useState(false);
  // Nothing to look over yet, and nothing was.
  const any = rules.general.length + rules.project.length > 0;
  if (!any && !review.reviewed && review.open.length === 0) return null;
  const connected = assistantHere(app.assistant);
  const pending = review.asked && review.state !== 'none';
  const status =
    review.state === 'running'
      ? t('rules.review.running')
      : review.state === 'waiting'
        ? t(connected ? 'rules.review.waiting' : 'rules.review.noAssistant')
        : // Handed out as often as it is and never answered.
          review.notDone || review.asked
          ? t('rules.review.unanswered')
          : review.changed
            ? t('rules.review.changed')
            : review.reviewed
              ? t('rules.review.same')
              : '';
  const last = review.reviewed
    ? t('rules.review.last', { day: dayWords(review.reviewed.at, app.now) })
    : t('rules.review.never');
  // What changed since the last review is said too when the line says it waits.
  const moved =
    review.reviewed && review.changed && status !== t('rules.review.changed')
      ? t('rules.review.changed')
      : '';
  const made = rules.made.flatMap(({ item }) => {
    const found = app.all.find((each) => each.id === item);
    return found && !isClosed(positionOf(found.state)) ? [found] : [];
  });
  const ask = () => {
    setBusy(true);
    askRulesReview().then(
      () => {
        setBusy(false);
        changed();
      },
      (error: unknown) => {
        setBusy(false);
        toast({ msg: refusalWords(error), fail: 'rules' });
      },
    );
  };
  return (
    <div className="rl-review" data-enter="fade">
      <div className="rl-review-top">
        {app.session.canWrite ? (
          <Button
            size="sm"
            disabled={busy || app.sync.offline || review.state === 'running' || pending}
            onClick={ask}
          >
            {t('rules.review.button')}
          </Button>
        ) : null}
        <p role="status">{[last, moved, status].filter(Boolean).join(' ')}</p>
      </div>
      {review.open.length ? (
        <p className="rl-review-line">
          {t('rules.review.open', { count: review.open.length })}
          {review.open.map(({ message, sides: [one, other] }) => (
            <a key={message} href={hablarHash({ turn: message })}>
              {one && other
                ? t('rules.review.pair', { one: sideName(one), other: sideName(other) })
                : null}
            </a>
          ))}
        </p>
      ) : null}
      {made.map((item) => (
        <p className="rl-review-line" key={item.id}>
          {t('rules.review.made')}
          <a href={hashFor(item.id)}>
            <span className="id">{item.id}</span> {item.title}
          </a>
        </p>
      ))}
      {review.files.map(({ path, problem, cut }) =>
        problem || cut !== undefined ? (
          <p className="rl-review-line" key={path}>
            {t(`rules.review.file.${problem ?? 'cut'}`, { file: path })}
          </p>
        ) : null,
      )}
    </div>
  );
}
