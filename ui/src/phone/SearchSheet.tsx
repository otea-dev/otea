import {
  type CSSProperties,
  type Ref,
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useApp } from '../app/context.tsx';
import { type Hit, useConversationHits } from '../conversation-search.ts';
import { t } from '../i18n/i18n.ts';
import { layerOpen } from '../kit/escape.ts';
import { Icon } from '../kit/Icon.tsx';
import { NodeMark, nodeLabel } from '../kit/Node.tsx';
import { Dialog } from '../kit/pop/Dialog.tsx';
import { type Look, lookOf } from '../lanes/looks.ts';
import type { NodeKind } from '../node-kind.ts';
import { stateWordIn } from '../preset-words.ts';
import type { CollectionView, Item } from '../types.ts';
import { BottomSheet } from './BottomSheet.tsx';
import { useKeyboardInset } from './CaptureSheet.tsx';
import { findItems, indexItems } from './search.ts';
import {
  closeSearch,
  isSearchShortcut,
  openSearch,
  searchNow,
  useSearchOpen,
} from './search-open.ts';

// Whether what the person is in the middle of keeps the search's keys: something open over the page,
// or a field they write in, since a result picked there takes them to another page under it. The
// conversation's own box is the exception, as in most chats. An open item and a notice are no layer.
const busy = (target: EventTarget | null): boolean =>
  layerOpen(['dialog', 'pop', 'link', 'notes', 'drawer', 'intake']) ||
  (target instanceof HTMLElement &&
    (target.isContentEditable || target.matches('input, textarea, select')) &&
    !target.closest('.hb-composer'));

// The search of the items (the magnifier in the top bar, Ctrl+K): on the phone a sheet from below
// with the field focused, so the keyboard rises with it, on the desk a dialog; the items found
// under the field as rows, each with its node, its title and where it stands (id · board · step).
// A row opens the item and takes it away at once. It reads the items the page holds (search.ts), so
// on the phone it works with no PC too.

const NODE: Record<Look, NodeKind> = {
  yours: 'you',
  working: 'working',
  queued: 'queued',
  waiting: 'queued',
  stuck: 'incomplete',
  done: 'done',
  dropped: 'discarded',
};

export type SearchBodyProps = {
  // What is in the field, and the search the rows answer (it follows the field a moment later).
  search: string;
  asked: string;
  found: readonly Item[];
  now: number;
  collectionOf: (name: string) => CollectionView | undefined;
  inputRef?: Ref<HTMLInputElement>;
  onSearch: (value: string) => void;
  onOpen: (id: string) => void;
  // What was said in Hablar that the words match (a consultation included), and where one opens.
  talk?: readonly Hit[];
  onTalk?: (root: number) => void;
};

export function SearchBody({
  search,
  asked,
  found,
  now,
  collectionOf,
  inputRef,
  onSearch,
  onOpen,
  talk = [],
  onTalk,
}: SearchBodyProps) {
  const typed = asked.trim() !== '';
  return (
    <div className="search-body">
      <div className="srch-field" data-i="">
        <Icon name="search" className="srch-lens" />
        <input
          ref={inputRef}
          type="search"
          className="srch-input"
          aria-label={t('phone.search.field')}
          placeholder={t('phone.search.placeholder')}
          enterKeyHint="search"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          value={search}
          onChange={(e) => onSearch(e.target.value)}
        />
      </div>
      {!typed ? (
        <p className="srch-note" data-i="">
          {t('phone.search.hint')}
        </p>
      ) : found.length === 0 && talk.length === 0 ? (
        <p className="srch-note" role="status" data-i="">
          {t('phone.search.none', { search: asked.trim() })}
        </p>
      ) : (
        <>
          {/* What a screen reader hears when the results change: the items, and what was said. */}
          <p className="srch-count t-cap" role="status" data-i="">
            {[
              found.length > 0 ? t('phone.search.count', { count: found.length }) : '',
              talk.length > 0 ? t('phone.search.countTalk', { count: talk.length }) : '',
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
          <ul className="srch-list">
            {found.map((item) => {
              const collection = collectionOf(item.collection);
              const kind = NODE[lookOf(item, now)];
              return (
                <li key={item.id}>
                  <button type="button" className="srow" onClick={() => onOpen(item.id)}>
                    <svg className="srow-node" width="20" height="20" viewBox="0 0 20 20">
                      <title>{nodeLabel(kind)}</title>
                      <NodeMark kind={kind} cx={10} cy={10} r={5} />
                    </svg>
                    <span className="srow-title">{item.title}</span>
                    <span className="srow-meta">
                      {item.id} · {item.collection} ·{' '}
                      {stateWordIn(collection?.types ?? [], item.state)}
                    </span>
                  </button>
                </li>
              );
            })}
            {talk.length > 0 ? (
              <li className="srch-head t-cap" role="presentation">
                {t('phone.search.talk')}
              </li>
            ) : null}
            {talk.map((hit) => (
              <li key={`t${hit.root}`}>
                <button type="button" className="srow talk" onClick={() => onTalk?.(hit.root)}>
                  <span className="srow-title">{hit.text}</span>
                  <span className="srow-meta">
                    {hit.kind ? `${t(`hablar.kind.${hit.kind}`)} · ` : ''}
                    {t('hablar.nav')}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

export function SearchSheet() {
  const app = useApp();
  const { open, seq } = useSearchOpen();
  const input = useRef<HTMLInputElement>(null);
  const [search, setSearch] = useState('');
  const [seen, setSeen] = useState(-1);
  // A row takes the sheet away at once; the scrim, Escape or a flick take it down the way it came.
  const [now, setNow] = useState(false);
  const inset = useKeyboardInset(open);
  // Every item folded and split once per change of the list; typing only compares words, and the
  // rows follow the field a moment later, so a key never waits for them.
  const index = useMemo(() => indexItems(app.all), [app.all]);
  const asked = useDeferredValue(search);
  const found = useMemo(() => findItems(index, asked), [index, asked]);
  const { hits: talk } = useConversationHits(asked);

  // Each opening starts blank.
  if (open && seq !== seen) {
    setSeen(seq);
    setSearch('');
  }
  if (open && now) setNow(false);

  // The field takes the focus as the sheet opens, in the press that opened it, so the keyboard rises
  // with it. This runs after the sheet has focused itself.
  // biome-ignore lint/correctness/useExhaustiveDependencies: on each opening only
  useLayoutEffect(() => {
    if (open) input.current?.focus({ preventScroll: true });
  }, [open, seq]);

  // Going somewhere else, or off the phone, puts it away: the sheet belongs to the route.
  const place = `${app.route.view}:${'board' in app.route ? app.route.board : ''}:${app.route.item ?? ''}`;
  const placeAt = useRef(place);
  useEffect(() => {
    if (placeAt.current !== place) closeSearch();
    placeAt.current = place;
  }, [place]);
  // The window that turns into the other layout puts it away.
  const layout = useRef(app.phone);
  useEffect(() => {
    if (layout.current !== app.phone) closeSearch();
    layout.current = app.phone;
  }, [app.phone]);
  useEffect(() => {
    const press = (e: KeyboardEvent) => {
      if (!isSearchShortcut(e) || e.defaultPrevented) return;
      if (!searchNow() && busy(e.target)) return;
      e.preventDefault();
      if (searchNow()) closeSearch();
      else openSearch();
    };
    document.addEventListener('keydown', press);
    return () => document.removeEventListener('keydown', press);
  }, []);

  const body = (
    <SearchBody
      search={search}
      asked={asked}
      found={found}
      now={app.now}
      collectionOf={app.collectionOf}
      inputRef={input}
      onSearch={setSearch}
      onOpen={(id) => {
        setNow(true);
        closeSearch();
        app.openItem(id);
      }}
      talk={talk}
      onTalk={(root) => {
        setNow(true);
        closeSearch();
        app.go({ view: 'hablar', turn: root });
      }}
    />
  );
  if (!app.phone)
    return (
      <Dialog
        open={open}
        label={t('phone.search')}
        size="md"
        className="search"
        onClose={closeSearch}
      >
        {body}
      </Dialog>
    );
  return (
    <BottomSheet
      open={open}
      instant={now}
      label={t('phone.search')}
      className="search"
      style={{ '--kb': `${inset}px` } as CSSProperties}
      from={() => document.querySelector('.topbar [data-search]')}
      onClose={closeSearch}
    >
      {body}
    </BottomSheet>
  );
}
