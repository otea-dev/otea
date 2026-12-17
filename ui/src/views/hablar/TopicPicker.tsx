import { type KeyboardEvent, useMemo, useRef, useState } from 'react';
import { useApp } from '../../app/context.tsx';
import { t } from '../../i18n/i18n.ts';
import { MenuLabel, Pop } from '../../kit/index.ts';
import { lastWord, type TopicView } from '../../topics.ts';

// The picker of a topic: to pick one up with «#» or «Retomar un tema», to move a turn to, to stand it
// also in, or to join the open topic with. It lists the topics the server read, the latest talked
// about first, filtered by name as you type; moving or standing also in can make a new one by the
// name typed. The first thing in it is the search box, and Escape gives the focus back where it was.

export type Picked = { topic: TopicView } | { create: string };

export type PickKind = 'tag' | 'move' | 'also' | 'join';

const normal = (text: string) => text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');

export function TopicPicker({
  open,
  anchor,
  kind,
  above = false,
  name,
  topics,
  exclude,
  onPick,
  onClose,
}: {
  open: boolean;
  anchor: HTMLElement | null;
  kind: PickKind;
  // Over its anchor (the box) instead of under it (a menu).
  above?: boolean;
  // The open topic's name, for «Unir «…» con…».
  name?: string;
  topics: readonly TopicView[];
  // The topics that make no sense here: where the turn stands now, the topic being joined.
  exclude: readonly string[];
  onPick: (picked: Picked) => void;
  onClose: () => void;
}) {
  const app = useApp();
  const [typed, setTyped] = useState('');
  const list = useRef<HTMLUListElement>(null);
  const wanted = normal(typed.trim());
  // The topic with exactly the name typed stands first.
  const shown = useMemo(
    () =>
      topics
        .filter((topic) => !exclude.includes(topic.id) && normal(topic.name).includes(wanted))
        .sort((a, b) => Number(normal(b.name) === wanted) - Number(normal(a.name) === wanted)),
    [topics, exclude, wanted],
  );
  const creates = (kind === 'move' || kind === 'also') && typed.trim() !== '';
  // What Enter does is what is marked: the topic named exactly as typed, or, when nothing else is
  // listed, the one new topic to create. A name that is only the start of another (« Viaje » and
  // «Viaje a Roma») chooses nothing: you pick it with the arrows or a tap.
  const exact = wanted === '' ? undefined : shown.find((topic) => normal(topic.name) === wanted);
  const marked: Picked | undefined = exact
    ? { topic: exact }
    : shown.length === 0 && creates
      ? { create: typed.trim() }
      : undefined;
  const buttons = () => [...(list.current?.querySelectorAll<HTMLButtonElement>('button') ?? [])];
  const pick = (picked: Picked) => {
    setTyped('');
    onPick(picked);
  };
  const onKey = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const all = buttons();
    if (all.length === 0) return;
    event.preventDefault();
    const at = all.indexOf(document.activeElement as HTMLButtonElement);
    const next = event.key === 'ArrowDown' ? at + 1 : at - 1;
    if (next < 0) {
      (event.currentTarget.querySelector('input') as HTMLInputElement | null)?.focus();
      return;
    }
    all[Math.min(next, all.length - 1)]?.focus();
  };
  return (
    <Pop
      open={open}
      anchor={anchor}
      role="dialog"
      place={above ? 'above' : 'below-left'}
      edge={above ? 'bottom' : 'top'}
      className="tp"
      label={t(`topics.pick.${kind}`, { name: name ?? '' })}
      onClose={() => {
        setTyped('');
        onClose();
      }}
    >
      {/* biome-ignore lint/a11y/noStaticElementInteractions: the arrows move among the choices */}
      <div className="tp-body" onKeyDown={onKey}>
        <MenuLabel>{t(`topics.pick.${kind}`, { name: name ?? '' })}</MenuLabel>
        <input
          className="tp-search"
          type="text"
          value={typed}
          placeholder={t('topics.pick.search')}
          aria-label={t('topics.pick.search')}
          autoComplete="off"
          spellCheck={false}
          maxLength={60}
          onChange={(event) => setTyped(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
            event.preventDefault();
            if (marked) pick(marked);
          }}
        />
        <ul className="tp-list" ref={list}>
          {shown.map((topic) => (
            <li key={topic.id}>
              <button
                type="button"
                className="tp-item"
                data-active={exact?.id === topic.id || undefined}
                onClick={() => pick({ topic })}
              >
                <span className="tp-n">{topic.name}</span>
                <span className="tp-w">{lastWord(topic.lastAt, app.now)}</span>
              </button>
            </li>
          ))}
          {creates ? (
            <li>
              <button
                type="button"
                className="tp-item tp-new"
                data-active={(marked && 'create' in marked) || undefined}
                onClick={() => pick({ create: typed.trim() })}
              >
                <span className="tp-n">{t('topics.pick.create', { name: typed.trim() })}</span>
              </button>
            </li>
          ) : null}
          {shown.length === 0 && !creates ? (
            <li className="tp-none" role="status">
              {t('topics.pick.none')}
            </li>
          ) : null}
        </ul>
      </div>
    </Pop>
  );
}
