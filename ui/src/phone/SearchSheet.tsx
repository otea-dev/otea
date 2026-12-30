import {
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type Ref,
  useDeferredValue,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { fetchRules, type RulesView } from '../api.ts';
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
import { type RulesAt, rulesAt } from '../selection.ts';
import type { CollectionView, Item } from '../types.ts';
import { BottomSheet } from './BottomSheet.tsx';
import { useKeyboardInset } from './CaptureSheet.tsx';
import { findItems, findRules, indexItems, namesRules } from './search.ts';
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
  // The rules tab and the rules the words find, after the items.
  rules?: readonly RuleHit[];
  onRules?: (at: RulesAt) => void;
  // On the desk the field answers the keys: one row is chosen (the first from the start), the
  // arrows move it and Enter opens it, and a screen reader is told which (a combobox).
  keys?: boolean;
};

export type RuleHit = { key: string; title: string; meta: string; at: RulesAt };

// What the words find among the rules: the tab by its name, and each rule by its own words.
function ruleHits(view: RulesView | undefined, search: string): RuleHit[] {
  const tab: RuleHit[] = namesRules(search)
    ? [{ key: 'tab', title: t('rules.title'), meta: t('phone.search.rulesTab'), at: {} }]
    : [];
  if (!view) return tab;
  return [
    ...tab,
    ...findRules([...view.project, ...view.general], search)
      .slice(0, RULES_SHOWN)
      .map((rule) => {
        const at = rulesAt(rule.ref);
        return {
          key: rule.ref,
          title: rule.text,
          meta: t(at.list === 'general' ? 'phone.search.ruleGeneral' : 'phone.search.ruleProject'),
          at,
        };
      }),
  ];
}
const RULES_SHOWN = 6;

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
  rules = [],
  onRules,
  keys = false,
}: SearchBodyProps) {
  const typed = asked.trim() !== '';
  const ruleCount = rules.filter((hit) => hit.key !== 'tab').length;
  const base = useId();
  const listId = `${base}list`;
  const optionId = (n: number) => `${base}${n}`;
  // The chosen row, of the items and then what was said; a new search starts at the first.
  const [chosen, setChosen] = useState({ asked, at: 0 });
  const rows = typed ? found.length + rules.length + talk.length : 0;
  const at = chosen.asked === asked ? Math.min(chosen.at, rows - 1) : 0;
  const listed = keys && rows > 0;
  const option = (n: number) =>
    keys ? { id: optionId(n), role: 'option', 'aria-selected': n === at } : {};
  const press = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (!listed || e.nativeEvent.isComposing) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const next = Math.max(0, Math.min(rows - 1, at + (e.key === 'ArrowDown' ? 1 : -1)));
      setChosen({ asked, at: next });
      document.getElementById(optionId(next))?.scrollIntoView?.({ block: 'nearest' });
    } else if (e.key === 'Enter') {
      e.preventDefault();
      document.getElementById(optionId(at))?.click();
    }
  };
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
          {...(keys
            ? {
                role: 'combobox',
                'aria-autocomplete': 'list',
                'aria-expanded': listed,
                'aria-controls': listed ? listId : undefined,
                'aria-activedescendant': listed ? optionId(at) : undefined,
                onKeyDown: press,
              }
            : {})}
        />
      </div>
      {!typed ? (
        <p className="srch-note" data-i="">
          {t('phone.search.hint')}
        </p>
      ) : found.length === 0 && rules.length === 0 && talk.length === 0 ? (
        <p className="srch-note" role="status" data-i="">
          {t('phone.search.none', { search: asked.trim() })}
        </p>
      ) : (
        <>
          {/* What a screen reader hears when the results change: the items, and what was said. */}
          <p className="srch-count t-cap" role="status" data-i="">
            {[
              found.length > 0 ? t('phone.search.count', { count: found.length }) : '',
              // The tab, offered by its name, is no rule.
              ruleCount > 0 ? t('phone.search.countRules', { count: ruleCount }) : '',
              talk.length > 0 ? t('phone.search.countTalk', { count: talk.length }) : '',
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
          <ul
            className="srch-list"
            {...(keys ? { id: listId, role: 'listbox', 'aria-label': t('phone.search') } : {})}
          >
            {found.map((item, n) => {
              const collection = collectionOf(item.collection);
              const kind = NODE[lookOf(item, now)];
              return (
                <li key={item.id} role={keys ? 'presentation' : undefined}>
                  <button
                    type="button"
                    className="srow"
                    {...option(n)}
                    onClick={() => onOpen(item.id)}
                  >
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
            {rules.length > 0 ? (
              <li className="srch-head t-cap" role="presentation">
                {t('rules.title')}
              </li>
            ) : null}
            {rules.map((hit, n) => (
              <li key={`r${hit.key}`} role={keys ? 'presentation' : undefined}>
                <button
                  type="button"
                  className="srow talk"
                  {...option(found.length + n)}
                  onClick={() => onRules?.(hit.at)}
                >
                  <span className="srow-title">{hit.title}</span>
                  <span className="srow-meta">{hit.meta}</span>
                </button>
              </li>
            ))}
            {talk.length > 0 ? (
              <li className="srch-head t-cap" role="presentation">
                {t('phone.search.talk')}
              </li>
            ) : null}
            {talk.map((hit, n) => (
              <li key={`t${hit.root}`} role={keys ? 'presentation' : undefined}>
                <button
                  type="button"
                  className="srow talk"
                  {...option(found.length + rules.length + n)}
                  onClick={() => onTalk?.(hit.root)}
                >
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
  // The rules, read once for each opening, when something is typed. With no PC there are none.
  const [rulesRead, setRulesRead] = useState<RulesView>();
  const typing = open && asked.trim() !== '';
  // biome-ignore lint/correctness/useExhaustiveDependencies: once per opening
  useEffect(() => {
    if (!typing) return;
    const control = new AbortController();
    fetchRules(control.signal).then(
      // An answer that is no list of rules is none.
      (view) => setRulesRead(Array.isArray(view.project) ? view : undefined),
      // A read that failed offers none, never an earlier opening's.
      () => {
        if (!control.signal.aborted) setRulesRead(undefined);
      },
    );
    return () => control.abort();
  }, [typing, seq]);
  const rules = useMemo(() => ruleHits(rulesRead, asked), [rulesRead, asked]);

  // Each opening starts blank.
  if (open && seq !== seen) {
    setSeen(seq);
    setSearch('');
    setRulesRead(undefined);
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
      rules={rules}
      onRules={(at) => {
        setNow(true);
        closeSearch();
        app.go({ view: 'hablar', rules: at });
      }}
      keys={!app.phone}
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
