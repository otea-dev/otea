import { createContext, type ReactNode, useCallback, useContext, useState } from 'react';
import { fetchRules, type RulesView, undoRule } from '../../api.ts';
import { useApp } from '../../app/context.tsx';
import type { Message } from '../../conversation.ts';
import { useRemote } from '../../hooks.ts';
import { t } from '../../i18n/i18n.ts';
import { toast } from '../../kit/index.ts';
import { RULES_HASH } from '../../selection.ts';
import { refusalWords } from './words.ts';

// What the conversation shows under a message of the assistant's about a rule: the one it added
// (with Deshacer) and the one it proposed, once the person answered. The rules are read only when
// the thread holds such a message.

const Read = createContext<{ view: RulesView | undefined; refresh: () => void }>({
  view: undefined,
  refresh: () => {},
});

export const aboutRule = (message: Message): boolean =>
  message.asks === 'rule' || message.asks === 'rule_added';

export function RulesRead({ need, children }: { need: boolean; children: ReactNode }) {
  const app = useApp();
  const [writes, setWrites] = useState(0);
  const load = useCallback(
    (signal: AbortSignal) => (need ? fetchRules(signal) : Promise.resolve(undefined)),
    [need],
  );
  const read = useRemote(load, app.version * 1000 + writes, app.connection);
  const view = read.status === 'ready' ? read.value : undefined;
  return (
    <Read.Provider value={{ view, refresh: () => setWrites((n) => n + 1) }}>
      {children}
    </Read.Provider>
  );
}

export function RuleSaid({ message }: { message: Message }) {
  const app = useApp();
  const { view, refresh } = useContext(Read);
  const [busy, setBusy] = useState(false);
  const said = view?.said.find((each) => each.message === message.id);
  if (!view || !said) return null;
  // A proposal shows its own card until it is answered; «No» and words of their own need no line.
  if (said.kind === 'proposal' && said.outcome !== 'project' && said.outcome !== 'general')
    return null;
  const live = [...view.general, ...view.project].some((rule) => rule.ref === said.rule);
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
  return (
    <p className="rl-note-line">
      {!live && !back ? <span>{t('rules.said.undone')}</span> : null}
      {live && said.kind === 'proposal' ? (
        <span>
          {t(said.outcome === 'general' ? 'rules.said.savedGeneral' : 'rules.said.savedProject')}
        </span>
      ) : null}
      {back && app.session.canWrite ? (
        <button type="button" disabled={busy || app.sync.offline} onClick={undo}>
          {t('toast.undo')}
        </button>
      ) : null}
      <a href={RULES_HASH}>{t('rules.see')}</a>
    </p>
  );
}
