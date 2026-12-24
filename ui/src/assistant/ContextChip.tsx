import { useEffect, useMemo, useState } from 'react';
import { type App, typeOfItem, useApp, useAppPick } from '../app/context.tsx';
import { t } from '../i18n/i18n.ts';
import { Icon } from '../kit/Icon.tsx';
import { Swap } from '../kit/Swap.tsx';
import { waitingCount } from '../pending.ts';
import { CHANGED, readViewPrefs } from '../view-prefs.ts';
import { useTriageCard } from './triage-card.ts';
import {
  type BoardFilters,
  type ContextData,
  type ContextWords,
  contextKey,
  contextOf,
  contextWords,
  type MessageContext,
} from './view-context.ts';

// The data the words of a context are made from, as the desk holds it now.
export function useContextData(): ContextData {
  const app = useApp();
  return {
    items: app.all,
    typeOf: (item) => typeOfItem(item, app.collectionOf),
    waiting: waitingCount(app),
  };
}

const waited = new WeakMap<App, number>();

// What waits for the person, counted once for each state of the app however many ask.
function waitingOnce(app: App): number {
  let count = waited.get(app);
  if (count === undefined) {
    count = waitingCount(app);
    waited.set(app, count);
  }
  return count;
}

// The board's filters in this browser, read again whenever the board writes its choices.
function useBoardFilters(board: string | undefined): BoardFilters | undefined {
  const app = useApp();
  const [stamp, setStamp] = useState(0);
  useEffect(() => {
    const again = () => setStamp((n) => n + 1);
    window.addEventListener(CHANGED, again);
    return () => window.removeEventListener(CHANGED, again);
  }, []);
  const collection = board ? app.collectionOf(board) : undefined;
  // biome-ignore lint/correctness/useExhaustiveDependencies: read again when the board wrote its choices
  return useMemo(() => {
    if (!collection) return undefined;
    try {
      return readViewPrefs(window.localStorage, collection).filters;
    } catch {
      return undefined;
    }
  }, [collection, stamp]);
}

// What the person is looking at now, as the payload that would be sent and the words that say it.
export function useViewContext(): { context: MessageContext | null; words: ContextWords | null } {
  const app = useApp();
  const data = useContextData();
  const board = app.route.view === 'board' ? app.route.board : undefined;
  const filters = useBoardFilters(board);
  const card = useTriageCard();
  const context = contextOf(app.route, filters, card);
  return { context, words: context ? contextWords(context, data) : null };
}

// The chip above the box: exactly what will be sent with the message, and a tap to leave it out.
// When the person moves to another page while the panel is open, its words swap in place.
export function ContextChip({
  context,
  onRemove,
}: {
  context: MessageContext;
  onRemove: () => void;
}) {
  const data = useContextData();
  const words = contextWords(context, data);
  return (
    <div className="ctx-chip">
      <span className="ctx-k">{t('ctx.viewing')}</span>
      <Swap k={contextKey(context)} as="span" className="ctx-v">
        {words.text}
      </Swap>
      <button
        type="button"
        className="ctx-x"
        aria-label={t('ctx.remove')}
        data-tip={t('ctx.remove')}
        onClick={onRemove}
      >
        <Icon name="x" />
      </button>
    </div>
  );
}

// The same fact on the person's message in the thread: a tap opens the item or the board. The
// item's state is not told here: it was whatever it was then, and the words say only what it was.
export function SentContext({ context }: { context: MessageContext }) {
  // Each is asked for on its own: a long thread is not drawn again with every change of the app.
  const items = useAppPick((app) => app.all);
  const collectionOf = useAppPick((app) => app.collectionOf);
  useAppPick((app) => app.collections);
  const waiting = useAppPick(waitingOnce);
  const openItem = useAppPick((app) => app.openItem);
  const goTo = useAppPick((app) => app.go);
  const words = contextWords(
    context,
    { items, typeOf: (item) => typeOfItem(item, collectionOf), waiting },
    { state: false },
  );
  const go = () => {
    const to = words.to;
    if (!to) return;
    if ('item' in to) openItem(to.item);
    else goTo(to);
  };
  return (
    <button type="button" className="ctx-sent" onClick={go} disabled={!words.to}>
      {t('ctx.sent', { what: words.text })}
    </button>
  );
}
