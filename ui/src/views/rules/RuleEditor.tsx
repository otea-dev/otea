import { useLayoutEffect, useRef, useState } from 'react';
import { MAX_RULE_CHARS, MAX_TOPIC_CHARS, MAX_TOPICS } from '../../../../src/core/rules.ts';
import type { RulesView, RuleView, RuleWhereInput } from '../../api.ts';
import { t } from '../../i18n/i18n.ts';
import { Button, ChipButton } from '../../kit/Button.tsx';
import { Seg } from '../../kit/Seg.tsx';

// One rule being written: its words and where it applies. Boards only for the project's list.

type Kind = 'always' | 'boards' | 'topics';

export function RuleEditor({
  rule,
  withBoards,
  boards,
  busy,
  onSave,
  onCancel,
}: {
  rule?: RuleView;
  withBoards: boolean;
  boards: RulesView['boards'];
  busy: boolean;
  onSave: (text: string, where: RuleWhereInput) => void;
  onCancel: () => void;
}) {
  const where = rule?.where;
  // An archived board is offered only to the rule that names it, to be taken out.
  const offered = boards.filter(
    ({ collection, archived }) =>
      !archived || (where?.kind === 'boards' && where.boards.includes(collection)),
  );
  const [text, setText] = useState(rule?.text ?? '');
  const [kind, setKind] = useState<Kind>(
    where?.kind === 'boards' && offered.length === 0 ? 'always' : (where?.kind ?? 'always'),
  );
  const [chosen, setChosen] = useState<string[]>(where?.kind === 'boards' ? where.boards : []);
  const [topics, setTopics] = useState(where?.kind === 'topics' ? where.topics.join(', ') : '');
  const box = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const field = box.current;
    if (!field) return;
    field.focus();
    field.setSelectionRange(field.value.length, field.value.length);
  }, []);
  const named = topics
    .split(',')
    .map((each) => each.trim())
    .filter(Boolean);
  // Said here, in the page's words, before the server refuses it (core/rules.ts checkedWhere).
  const tooMuch =
    kind === 'topics' &&
    (new Set(named).size > MAX_TOPICS || named.some((each) => each.length > MAX_TOPIC_CHARS));
  const ready =
    text.trim() !== '' &&
    !busy &&
    !tooMuch &&
    (kind === 'always' || (kind === 'boards' ? chosen.length > 0 : named.length > 0));
  const save = () => {
    if (!ready) return;
    onSave(
      text.trim(),
      kind === 'boards' ? { boards: chosen } : kind === 'topics' ? { topics: named } : {},
    );
  };
  const options: { value: Kind; label: string }[] = [
    { value: 'always', label: t('rules.applies.always') },
    ...(withBoards && offered.length > 0
      ? [{ value: 'boards' as const, label: t('rules.applies.boards') }]
      : []),
    { value: 'topics', label: t('rules.applies.topics') },
  ];
  return (
    <form
      className="rl-edit"
      onSubmit={(event) => {
        event.preventDefault();
        save();
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return;
        event.stopPropagation();
        onCancel();
      }}
    >
      <textarea
        ref={box}
        className="rl-input"
        rows={2}
        maxLength={MAX_RULE_CHARS}
        value={text}
        aria-label={t('rules.field')}
        placeholder={t('rules.field.example')}
        // A rule is one line: Enter saves it, it never breaks it.
        onChange={(event) => setText(event.target.value.replace(/[\r\n]+/g, ' '))}
        onKeyDown={(event) => {
          if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
          event.preventDefault();
          save();
        }}
      />
      <div className="rl-applies">
        <span className="rl-label">{t('rules.applies')}</span>
        <Seg<Kind>
          well
          label={t('rules.applies')}
          value={kind}
          options={options}
          onChange={setKind}
        />
      </div>
      {kind === 'boards' ? (
        <fieldset className="rl-boards" aria-label={t('rules.boards.label')}>
          {offered.map(({ collection, name, archived }) => (
            <ChipButton
              key={collection}
              on={chosen.includes(collection)}
              onClick={() =>
                setChosen((was) =>
                  was.includes(collection)
                    ? was.filter((each) => each !== collection)
                    : [...was, collection],
                )
              }
            >
              {archived ? t('rules.archivedBoard', { board: name }) : name}
            </ChipButton>
          ))}
        </fieldset>
      ) : null}
      {kind === 'topics' ? (
        <label className="rl-topics">
          <span className="rl-label">{t('rules.topics.label')}</span>
          <textarea
            rows={1}
            value={topics}
            placeholder={t('rules.topics.example')}
            // One list of names: Enter saves, as the rule's own field does.
            onChange={(event) => setTopics(event.target.value.replace(/[\r\n]+/g, ' '))}
            onKeyDown={(event) => {
              if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
              event.preventDefault();
              save();
            }}
          />
          {tooMuch ? (
            <span className="rl-hint warn-t" role="status">
              {t('rules.topics.tooMuch', { max: MAX_TOPICS, chars: MAX_TOPIC_CHARS })}
            </span>
          ) : (
            <span className="rl-hint">{t('rules.topics.note')}</span>
          )}
        </label>
      ) : null}
      <div className="rl-acts">
        <Button variant="primary" size="sm" type="submit" disabled={!ready}>
          {t('rules.save')}
        </Button>
        <Button variant="quiet" size="sm" onClick={onCancel}>
          {t('common.cancel')}
        </Button>
        {text.length > MAX_RULE_CHARS - 50 ? (
          <span className="rl-count">
            {t('rules.length', { n: text.length, max: MAX_RULE_CHARS })}
          </span>
        ) : null}
      </div>
    </form>
  );
}
