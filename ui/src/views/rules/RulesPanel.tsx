import { useEffect } from 'react';
import type { RuleList } from '../../api.ts';
import { useApp } from '../../app/context.tsx';
import { SettingsSignIn } from '../../components/ProjectSettings.tsx';
import { t } from '../../i18n/i18n.ts';
import { Seg } from '../../kit/Seg.tsx';
import { RULES_LOG_HASH } from '../../selection.ts';
import { ReviewLine } from './ReviewLine.tsx';
import { RuleLines, useRules } from './RulesPage.tsx';

// The «Reglas» tab of the assistant's view: the page's own lines, review and editor, one list at a
// time, in the width of the side panel.

export function RulesPanel({
  list,
  onList,
  lit,
  onMoved,
}: {
  list: RuleList;
  onList: (list: RuleList) => void;
  lit?: string | undefined;
  // The rule asked for is in the other list now, under this name.
  onMoved: (ref: string) => void;
}) {
  const app = useApp();
  const { rules, comments, review, changed, canEdit } = useRules();
  const failure =
    rules.status === 'failed'
      ? rules.message
      : comments.status === 'failed'
        ? comments.message
        : undefined;
  // What became of a rule a link asked for that is not in its list.
  const view = rules.status === 'ready' ? rules.value : undefined;
  const missing = view && lit ? !view[list].some((rule) => rule.ref === lit) : false;
  const moved = missing && lit ? view?.moved?.[lit] : undefined;
  useEffect(() => {
    if (moved) onMoved(moved);
  }, [moved, onMoved]);
  return (
    <div className="rl-panel">
      <Seg<RuleList>
        well
        className="rl-scope"
        label={t('rules.title')}
        value={list}
        options={[
          { value: 'project', label: t('rules.tab.project') },
          { value: 'general', label: t('rules.tab.general') },
        ]}
        onChange={onList}
      />
      {rules.status !== 'ready' || comments.status !== 'ready' ? (
        <p className={failure ? 'action-error' : 'rl-empty'} role="status">
          {failure ?? t('common.loading')}
        </p>
      ) : (
        <>
          <p className="rl-sub">{t(`rules.${list}.sub`)}</p>
          {app.phone ? (
            <p className="rl-sub">{t('rules.onComputer')}</p>
          ) : (
            <SettingsSignIn
              canConfigure={app.session.canConfigure}
              canWrite={app.session.canWrite}
            />
          )}
          {missing && !moved ? (
            <p className="rl-notice warn-t" role="status">
              {t('rules.linkGone')}
            </p>
          ) : null}
          <RuleLines
            key={list}
            list={list}
            view={rules.value}
            log={comments.value}
            canEdit={canEdit}
            changed={changed}
            lit={lit}
          />
          {review.status === 'ready' ? (
            <ReviewLine review={review.value} rules={rules.value} changed={changed} />
          ) : null}
          <a className="rl-tolog" href={RULES_LOG_HASH}>
            {t('rules.tab.log')}
          </a>
        </>
      )}
    </div>
  );
}
