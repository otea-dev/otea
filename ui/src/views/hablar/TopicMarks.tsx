import { useState } from 'react';
import { useAppPick } from '../../app/context.tsx';
import type { Message, Turn } from '../../conversation.ts';
import { t } from '../../i18n/i18n.ts';
import { MenuItem, MenuLabel, Pop } from '../../kit/index.ts';
import { stampWord, useTopicTools } from '../../topics.ts';
import { noteTime } from '../detail/notes.ts';
import { isUnsent } from './outbox.ts';

// What topics put on the messages of the thread: the topic a turn stands in (a tap opens it), the
// words «el tema lo pone tu asistente» on one just sent, the quote of a message that cites, the menu
// of a message (cite it, see it in the whole conversation or only its topic, move it) and the
// moment each message is said at when the thread is a topic's. All of it reads the facts of the
// message (`topics`, `cites`); nothing is counted here. With no tools in the context (a thread
// that has no topics) none of it draws.

// A moment as the thread says it: in a topic, whole (day and time); in the whole conversation, as
// the page says times (the hour today, the day before it else).
export function useWhen(): (iso: string, now: number) => string {
  const tools = useTopicTools();
  return tools?.inTopic === undefined ? noteTime : stampWord;
}

// The topic of a turn: its name, which opens it. A turn with none says nothing, unless it was just
// sent and nobody has answered: then the topic is the assistant's to set.
export function TopicMark({ turn }: { turn: Turn }) {
  const tools = useTopicTools();
  const assisted = useAppPick((app) => !!app.assistant);
  const first = turn.person[0] ?? turn.messages[0];
  if (!tools || tools.inTopic !== undefined || !first) return null;
  const ids = first.topics;
  if (ids.length === 0) {
    // With no assistant in the project nobody will set it: nothing is promised.
    // Beside «esperando»: set apart, or the two read as one phrase, «esperando el tema».
    return turn.waits !== null && first.author === 'person' && assisted ? (
      <>
        <span className="tm-sep" aria-hidden="true">
          ·
        </span>
        <span className="tm-pending">{t('topics.pending')}</span>
      </>
    ) : null;
  }
  return (
    <>
      {ids.map((id) => {
        const name = tools.names.get(id);
        return name === undefined ? null : (
          <button
            key={id}
            type="button"
            className="tm-mark"
            aria-label={t('topics.of', { name })}
            onClick={() => tools.open(id)}
          >
            <span>{name}</span>
          </button>
        );
      })}
    </>
  );
}

// ⋯ on a message: what can be done with it.
export function MessageMenu({ message }: { message: Message }) {
  const tools = useTopicTools();
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const writes = useAppPick((app) => app.session.canWrite);
  // Nothing is done with one the server has not numbered for this page: its number would be sent.
  if (!tools || isUnsent(message.id)) return null;
  const inTopic = tools.inTopic !== undefined;
  return (
    <>
      <button
        type="button"
        className="tm-dots"
        aria-haspopup="menu"
        aria-expanded={anchor !== null}
        aria-label={t('topics.msg.menu')}
        onClick={(event) => setAnchor(anchor ? null : event.currentTarget)}
      >
        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
          <path d="M3.5 8h.01M8 8h.01M12.5 8h.01" />
        </svg>
      </button>
      <Pop
        open={anchor !== null}
        anchor={anchor}
        place="below-right"
        label={t('topics.msg.menu')}
        onClose={() => setAnchor(null)}
      >
        <MenuLabel>{t('topics.msg.menu')}</MenuLabel>
        {writes ? (
          <MenuItem
            onPick={() => {
              tools.cite(message);
            }}
          >
            {t('topics.msg.cite')}
          </MenuItem>
        ) : null}
        {inTopic ? (
          <MenuItem onPick={() => tools.here(message.root)}>{t('topics.msg.here')}</MenuItem>
        ) : message.topics[0] !== undefined ? (
          <MenuItem onPick={() => tools.open(message.topics[0] as string)}>
            {t('topics.msg.only')}
          </MenuItem>
        ) : null}
        {writes ? (
          <>
            <MenuItem onPick={() => anchor && tools.move(message, 'move', anchor)}>
              {t('topics.msg.move')}
            </MenuItem>
            <MenuItem onPick={() => anchor && tools.move(message, 'also', anchor)}>
              {t('topics.msg.also')}
            </MenuItem>
          </>
        ) : null}
      </Pop>
    </>
  );
}

// What a message cites, quoted above its words; a tap goes to the cited message (in its topic, or in
// the whole conversation).
export function Quote({ message }: { message: Message }) {
  const tools = useTopicTools();
  // The time is read only where there is a quote to date.
  const now = useAppPick((app) => (message.cites === null ? 0 : app.now));
  if (!tools) return null;
  // The message it cited is gone (deleted): the words of this one stay, and it says so.
  if (message.citesGone) {
    return (
      <p className="tm-quote tm-quote-gone">
        <span>{t('topics.cite.deleted')}</span>
      </p>
    );
  }
  if (message.cites === null) return null;
  const cited = tools.quoted(message.cites);
  if (!cited) {
    return (
      <p className="tm-quote tm-quote-gone">
        <span>{t('topics.cite.gone')}</span>
      </p>
    );
  }
  const text = cited.text.length > 110 ? `${cited.text.slice(0, 108)}…` : cited.text;
  return (
    <button
      type="button"
      className="tm-quote"
      aria-label={`${t('topics.cite.go')}: ${text}`}
      onClick={() => tools.see(cited.root)}
    >
      <span className="tm-qt">«{text}»</span>
      <span className="tm-qw">
        {t(`topics.cite.by.${cited.by}`)} · {stampWord(cited.at, now)}
      </span>
    </button>
  );
}
