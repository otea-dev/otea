import { type ReactNode, useLayoutEffect, useRef } from 'react';
import { MAX_RULE_CHARS, MAX_TOPIC_CHARS, MAX_TOPICS } from '../../../../src/core/rules.ts';
import type { RulesView, RuleView, RuleWhereInput } from '../../api.ts';
import { t } from '../../i18n/i18n.ts';
import { Button, ChipButton } from '../../kit/Button.tsx';
import { Seg } from '../../kit/Seg.tsx';
import type { Draft } from './drafts.ts';

// One rule being written: its words and where it applies. Boards only for the project's list.

type Kind = Draft['kind'];

export function draftOf(rule?: RuleView): Draft {
  const where = rule?.where;
  return {
    text: rule?.text ?? '',
    kind: where?.kind ?? 'always',
    chosen: where?.kind === 'boards' ? where.boards : [],
    topics: where?.kind === 'topics' ? where.topics.join(', ') : '',
  };
}

export function RuleEditor({
  draft,
  onDraft,
  focus,
  saveWords,
  confirm,
  notice,
  withBoards,
  boards,
  busy,
  onSave,
  onCancel,
}: {
  // What is written so far, held by the caller: it outlives this editor.
  draft: Draft;
  onDraft: (draft: Draft) => void;
  // Whether it was opened by a press just now: one brought back takes no focus.
  focus: boolean;
  saveWords?: string | undefined;
  // Set when saving now writes over something that happened meanwhile, and names it: only a press
  // of the button saves, never Enter, and a press on its way to an earlier button is lost.
  confirm?: string | undefined;
  // What happened to the rule meanwhile.
  notice?: ReactNode;
  withBoards: boolean;
  boards: RulesView['boards'];
  busy: boolean;
  onSave: (text: string, where: RuleWhereInput) => void;
  onCancel: () => void;
}) {
  // An archived board is offered only to the rule that names it, to be taken out.
  const offered = boards.filter(
    ({ collection, archived }) => !archived || draft.chosen.includes(collection),
  );
  const { text, chosen, topics } = draft;
  const kind: Kind = draft.kind === 'boards' && offered.length === 0 ? 'always' : draft.kind;
  const set = (change: Partial<Draft>) => onDraft({ ...draft, ...change });
  const box = useRef<HTMLTextAreaElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: as it opens only
  useLayoutEffect(() => {
    const field = box.current;
    if (!field || !focus) return;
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
  const enter = () => {
    if (confirm === undefined) save();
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
      {notice}
      <textarea
        ref={box}
        className="rl-input"
        rows={2}
        maxLength={MAX_RULE_CHARS}
        value={text}
        aria-label={t('rules.field')}
        placeholder={t('rules.field.example')}
        // A rule is one line: Enter saves it, it never breaks it.
        onChange={(event) => set({ text: event.target.value.replace(/[\r\n]+/g, ' ') })}
        onKeyDown={(event) => {
          if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
          event.preventDefault();
          enter();
        }}
      />
      <div className="rl-applies">
        <span className="rl-label">{t('rules.applies')}</span>
        <Seg<Kind>
          well
          label={t('rules.applies')}
          value={kind}
          options={options}
          onChange={(next) => set({ kind: next })}
        />
      </div>
      {kind === 'boards' ? (
        <fieldset className="rl-boards" aria-label={t('rules.boards.label')}>
          {offered.map(({ collection, name, archived }) => (
            <ChipButton
              key={collection}
              on={chosen.includes(collection)}
              onClick={() =>
                set({
                  chosen: chosen.includes(collection)
                    ? chosen.filter((each) => each !== collection)
                    : [...chosen, collection],
                })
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
            onChange={(event) => set({ topics: event.target.value.replace(/[\r\n]+/g, ' ') })}
            onKeyDown={(event) => {
              if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
              event.preventDefault();
              enter();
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
        <Button key={confirm} variant="primary" size="sm" type="submit" disabled={!ready}>
          {saveWords ?? t('rules.save')}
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
