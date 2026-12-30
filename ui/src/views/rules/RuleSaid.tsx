import { createContext, type ReactNode, useCallback, useContext, useMemo, useState } from 'react';
import type { SaidNow } from '../../../../src/app/rules.ts';
import {
  fetchRules,
  fetchRulesReview,
  type ReviewView,
  type RulesView,
  undoRule,
} from '../../api.ts';
import { useApp } from '../../app/context.tsx';
import type { Message } from '../../conversation.ts';
import { useRemote } from '../../hooks.ts';
import { t } from '../../i18n/i18n.ts';
import { toast } from '../../kit/index.ts';
import { hashFor, rulesAt, rulesHash } from '../../selection.ts';
import { refusalWords } from './words.ts';

// What the conversation shows under a message of the assistant's about a rule: the one it added
// (with Deshacer), the one it proposed once the person answered, and the task a clash made to change
// a rule file. The rules are read only when the thread holds such a message.

type Reads = {
  view: RulesView | undefined;
  review: ReviewView | undefined;
  refresh: () => void;
};

const Read = createContext<Reads>({ view: undefined, review: undefined, refresh: () => {} });

export const aboutRule = (message: Message): boolean =>
  message.asks === 'rule' || message.asks === 'rule_added' || message.asks === 'rule_clash';

export function RulesRead({
  need,
  clash,
  children,
}: {
  need: boolean;
  clash: boolean;
  children: ReactNode;
}) {
  const app = useApp();
  const [writes, setWrites] = useState(0);
  const version = app.version * 1000 + writes;
  const load = useCallback(
    (signal: AbortSignal) => (need ? fetchRules(signal) : Promise.resolve(undefined)),
    [need],
  );
  const loadReview = useCallback(
    (signal: AbortSignal) => (clash ? fetchRulesReview(signal) : Promise.resolve(undefined)),
    [clash],
  );
  const read = useRemote(load, version, app.connection);
  const reviewed = useRemote(loadReview, version, app.connection);
  const view = read.status === 'ready' ? read.value : undefined;
  const review = reviewed.status === 'ready' ? reviewed.value : undefined;
  const refresh = useCallback(() => setWrites((n) => n + 1), []);
  // The same value while what was read is: a new one would draw every row of the thread again.
  const value = useMemo(() => ({ view, review, refresh }), [view, review, refresh]);
  return <Read.Provider value={value}>{children}</Read.Provider>;
}

// The options of an open clash card that would change the list of all projects, numbered from 1:
// keeping one text takes the other away.
export function useGeneralChoices(message: Message): number[] {
  const { review } = useContext(Read);
  const sides = review?.open.find((each) => each.message === message.id)?.sides;
  if (!sides) return [];
  return [1, 2].filter((option) => {
    const lost = sides[option === 1 ? 1 : 0];
    return lost?.kind === 'rule' && lost.list === 'general';
  });
}

// What the line says became of the rule (app/rules.ts `whatBecame`). A rule the assistant added
// and nobody touched has its own words above: the line only offers its Undo and the list.
function saidWords(kind: string, now: SaidNow, replaced: boolean): string {
  if (now.state === 'moved')
    return t(now.list === 'general' ? 'rules.said.movedGeneral' : 'rules.said.movedProject');
  if (now.state === 'left') return t('rules.said.left');
  if (now.state === 'undone') return t(replaced ? 'rules.said.putBack' : 'rules.said.undone');
  if (now.state === 'removed') return t('rules.said.removed');
  const saved =
    kind === 'proposal'
      ? t(
          'list' in now && now.list === 'general'
            ? 'rules.said.savedGeneral'
            : 'rules.said.savedProject',
        )
      : '';
  const edited = now.state === 'edited' ? t('rules.said.edited') : '';
  return [saved, edited].filter(Boolean).join(' ');
}

// The options of an open clash card that would make a task to change a rule file: keeping one text
// when the other is a file's. Such a tap is not taken back.
export function useTaskChoices(message: Message): number[] {
  const { review } = useContext(Read);
  const sides = review?.open.find((each) => each.message === message.id)?.sides;
  if (!sides) return [];
  return [1, 2].filter((option) => sides[option === 1 ? 1 : 0]?.kind === 'file');
}

export function RuleSaid({ message }: { message: Message }) {
  const app = useApp();
  const { view, refresh } = useContext(Read);
  const [busy, setBusy] = useState(false);
  if (!view) return null;
  const made = view.made.find((each) => each.message === message.id);
  if (made)
    return (
      <p className="rl-note-line">
        <span>{t('rules.review.made')}</span>
        <a href={hashFor(made.item)}>{made.item}</a>
      </p>
    );
  const said = view.said.find((each) => each.message === message.id);
  if (!said) return null;
  // A proposal shows its own card until it is answered; «No» and words of their own need no line.
  if (said.kind === 'proposal' && said.outcome !== 'project' && said.outcome !== 'general')
    return null;
  const { now } = said;
  if (!now) return null;
  const back = said.undo;
  const undo = () => {
    if (!back) return;
    setBusy(true);
    undoRule(back).then(
      () => {
        setBusy(false);
        refresh();
        toast({ msg: t('rules.done.undone') });
      },
      (error: unknown) => {
        setBusy(false);
        toast({ msg: refusalWords(error), fail: 'rules' });
      },
    );
  };
  const words = saidWords(said.kind, now, said.replaced === true);
  return (
    <p className="rl-note-line" data-guide="rules">
      {words ? <span>{words}</span> : null}
      {back && app.session.canWrite ? (
        <button type="button" disabled={busy || app.sync.offline} onClick={undo}>
          {t('toast.undo')}
        </button>
      ) : null}
      <a href={rulesHash(app.route, rulesAt('ref' in now ? now.ref : undefined))}>
        {t('rules.see')}
      </a>
    </p>
  );
}
