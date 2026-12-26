import { type CSSProperties, useState } from 'react';
import { t } from '../../i18n/i18n.ts';
import { lookOf } from '../../lanes/looks.ts';
import { NodeGlyph } from '../../lanes/NodeGlyph.tsx';
import { BottomSheet } from '../../phone/BottomSheet.tsx';
import { useKeyboardInset } from '../../phone/keyboard-inset.ts';
import { findItems, indexItems } from '../../phone/search.ts';
import type { Item } from '../../types.ts';

// The phone's «Lo frena…» and «Frena a…»: a sheet with its own close, a box that narrows the list
// as one types (the phone search's own words), and every open item, not the first few a menu has
// room for.
export function PhoneLinkSheet({
  open,
  title,
  note,
  items,
  boardOf,
  now,
  onPick,
  onClose,
}: {
  open: boolean;
  title: string;
  note: string;
  items: readonly Item[];
  boardOf: (x: Item) => string;
  now: number;
  onPick: (x: Item) => void;
  onClose: () => void;
}) {
  const [search, setSearch] = useState('');
  const inset = useKeyboardInset(open);
  const found = search.trim() ? findItems(indexItems(items), search) : items;
  return (
    <BottomSheet
      open={open}
      label={title}
      title={title}
      className="p-sb p-linkpick"
      style={{ '--kb': `${inset}px` } as CSSProperties}
      onClose={() => {
        setSearch('');
        onClose();
      }}
    >
      <input
        type="search"
        className="p-linkpick-find"
        data-i=""
        aria-label={t('link.search')}
        placeholder={t('link.placeholder')}
        value={search}
        onChange={(e) => setSearch(e.target.value)}
      />
      <ul className="p-linkpick-list" data-i="">
        {found.map((x) => (
          <li key={x.id}>
            <button
              type="button"
              data-pick={x.id}
              onClick={() => {
                setSearch('');
                onPick(x);
              }}
            >
              <NodeGlyph look={lookOf(x, now)} size={14} />
              <span>
                {x.id} · {x.title}
              </span>
              <small>{boardOf(x)}</small>
            </button>
          </li>
        ))}
      </ul>
      {found.length === 0 ? (
        <p className="emptyx">{items.length ? t('sheet.link.none') : t('bi.links.nothing')}</p>
      ) : null}
      <p className="p-linkpick-note">{note}</p>
    </BottomSheet>
  );
}
