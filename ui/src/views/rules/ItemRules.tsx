import { useCallback } from 'react';
import { fetchItemRules, type ItemRules } from '../../api.ts';
import { useApp } from '../../app/context.tsx';
import { useRemote } from '../../hooks.ts';
import { t } from '../../i18n/i18n.ts';
import { rulesAt, rulesHash } from '../../selection.ts';
import { dayWords, whereWords } from './words.ts';

// «Reglas que recibió»: the rules each agent was given on an item, as they were then, and how many
// were left out. Given, never followed: Otea does not know what an agent did with them.

// What each agent was given on this item, newest first; empty until read, and when none was.
export function useItemRules(item: string): ItemRules[] {
  const app = useApp();
  // The same function while the item is: a new one would start the read again on every draw.
  const load = useCallback(
    (signal: AbortSignal) => fetchItemRules(item, signal).then((received) => ({ item, received })),
    [item],
  );
  const read = useRemote(load, app.version, app.connection);
  // An answer of the item looked at before is never shown as this one's.
  if (read.status !== 'ready' || read.value.item !== item) return [];
  return [...read.value.received].sort((a, b) => b.at.localeCompare(a.at));
}

export const receivedSummary = (received: readonly ItemRules[]): string => {
  const latest = received[0];
  return latest ? t('rules.received.count', { count: latest.given.length }) : '';
};

export function RulesReceived({
  received,
  stepName,
}: {
  received: readonly ItemRules[];
  stepName: (step: string) => string;
}) {
  const app = useApp();
  return (
    <div className="rl-received">
      {received.map((each) => (
        <section key={`${each.agent}|${each.step}|${each.round}`}>
          <p className="rl-meta">
            <span className="rl-where">{each.agent}</span>
            <span>{stepName(each.step)}</span>
            {each.round > 1 ? <span>{t('rules.log.round', { n: each.round })}</span> : null}
            <span>{dayWords(each.at, app.now)}</span>
          </p>
          {each.given.length ? (
            <ul>
              {each.given.map((rule) => (
                <li key={rule.ref}>
                  <a href={rulesHash(app.route, rulesAt(rule.ref))}>{rule.text}</a>
                  {rule.assistant ? <small> {t('rules.received.assistant')}</small> : null}
                </li>
              ))}
            </ul>
          ) : each.maybe?.length ? null : (
            <p className="rl-empty">{t('rules.received.none')}</p>
          )}
          {each.maybe?.length ? (
            <div className="rl-maybe">
              <p>{t('rules.received.maybe')}</p>
              <ul>
                {each.maybe.map((rule) => (
                  <li key={rule.ref}>
                    <a href={rulesHash(app.route, rulesAt(rule.ref))}>{rule.text}</a>
                    <small>
                      {' '}
                      {whereWords({ kind: 'topics', topics: rule.topics ?? [] }, [])}
                      {rule.assistant ? ` · ${t('rules.received.assistant')}` : null}
                    </small>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {each.left > 0 ? (
            <p className="rl-left">{t('rules.received.left', { count: each.left })}</p>
          ) : null}
        </section>
      ))}
      <a className="rl-see" href={rulesHash(app.route)}>
        {t('rules.see')}
      </a>
    </div>
  );
}
