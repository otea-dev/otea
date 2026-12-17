import { useEffect, useRef, useState } from 'react';
import { useApp } from '../../app/context.tsx';
import { type Chip, chipOf } from '../../conversation.ts';
import { t } from '../../i18n/i18n.ts';
import { dateWord, stampWord, standingWords, type TopicView } from '../../topics.ts';
import type { Item } from '../../types.ts';
import { ItemKid } from './ItemKid.tsx';

// The head of a topic open in the place of the conversation: the way back to the whole
// conversation, its name (the pencil changes it), where it stands with its date, and its items.
// What it says is the server's reading of the topic (name, counts, items, where it stands); the
// only thing written here is the name, by the person, and the assistant never changes that.

// How a topic's item shows: as the desk's own items say it when they are read, else as the server's
// reading of the topic says it (its title and state), so the head never calls a real item a draft.
const FACT_LOOK = {
  waits: ['yours', 'hablar.st.yours'],
  working: ['working', 'hablar.st.working'],
  queued: ['queued', 'hablar.st.queued'],
  waiting_on: ['waiting', 'hablar.st.waiting'],
  done: ['done', 'hablar.st.done'],
  discarded: ['dropped', 'hablar.st.dropped'],
} as const;

function chipFor(
  fact: TopicView['items'][number],
  items: ReadonlyMap<string, Item>,
  now: number,
): Chip {
  if (items.has(fact.id)) return chipOf(fact.id, items, now);
  const [look, state] = FACT_LOOK[fact.state];
  return { id: fact.id, look, title: fact.title, agent: null, state, asks: false };
}

export function TopicHead({
  topic,
  items,
  canWrite,
  onRename,
  onJoin,
}: {
  topic: TopicView;
  items: ReadonlyMap<string, Item>;
  canWrite: boolean;
  onRename: (name: string) => void;
  // Opens the picker to join with another, anchored at the button.
  onJoin: (anchor: HTMLElement) => void;
}) {
  const app = useApp();
  const [editing, setEditing] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const pen = useRef<HTMLButtonElement>(null);
  const done = useRef(false);
  // The name the field opened with.
  const opened = useRef('');
  useEffect(() => {
    if (!editing) return;
    done.current = false;
    opened.current = field.current?.value.trim() ?? '';
    field.current?.focus();
    field.current?.select();
  }, [editing]);
  const save = (keep: boolean) => {
    if (done.current) return;
    done.current = true;
    const value = field.current?.value.trim() ?? '';
    // Only what the person typed is a name of theirs: the field opened with the name of then, and
    // the topic may have another by now.
    const typed = value !== opened.current;
    setEditing(false);
    if (keep && typed && value !== '' && value !== topic.name) onRename(value);
    // The pen comes back with the focus, where the field was.
    requestAnimationFrame(() => pen.current?.focus());
  };
  const standing = topic.standing;
  return (
    <header className="head tm-head" data-enter="head">
      <div className="tm-nm">
        {/* The title stays in the page while it is renamed (hidden): what watches it for the slim
            line keeps watching the same element. */}
        <h1 className="tm-h1" tabIndex={-1} id="tm-title" hidden={editing}>
          {topic.name}
        </h1>
        {editing ? (
          <input
            ref={field}
            className="tm-edit"
            defaultValue={topic.name}
            aria-label={t('topics.name')}
            maxLength={60}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return;
              if (event.key === 'Enter') save(true);
              if (event.key === 'Escape') {
                event.stopPropagation();
                save(false);
              }
            }}
            onBlur={() => save(true)}
          />
        ) : (
          <>
            {canWrite ? (
              <button
                ref={pen}
                type="button"
                className="tm-pen"
                aria-label={t('topics.rename')}
                data-tip={t('topics.rename')}
                onClick={() => setEditing(true)}
              >
                <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
                  <path d="m10.8 3.2 2 2L6 12l-2.8.8L4 10z" />
                </svg>
              </button>
            ) : null}
          </>
        )}
        {canWrite ? (
          <button
            type="button"
            className="tm-join"
            aria-haspopup="dialog"
            onClick={(event) => onJoin(event.currentTarget)}
          >
            {t('topics.join')}
          </button>
        ) : null}
      </div>
      <p className="tm-sum">
        {t('topics.summary', {
          messages: t('topics.messages', { count: topic.messages }),
          days: t('topics.days', { count: topic.days.length }),
          date: dateWord(topic.firstAt, app.now),
        })}
      </p>
      <dl className="tm-where">
        <dt>{t('topics.where')}</dt>
        <dd>
          {standingWords(standing)}
          <span className="tm-stamp">{stampWord(standing.at, app.now)}</span>
        </dd>
        {topic.items.length > 0 ? (
          <>
            <dt>{t('topics.items')}</dt>
            <dd className="tm-items">
              {topic.items.map((item) => (
                <ItemKid key={item.id} chip={chipFor(item, items, app.now)} />
              ))}
            </dd>
          </>
        ) : null}
      </dl>
    </header>
  );
}
