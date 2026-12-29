// How the chosen boxes and arrows look: colour, shape, icon and picture of a box; colour, line and
// width of an arrow. One press changes all that is chosen, at once. The person's, never a proposal.

import { useEffect, useRef, useState } from 'react';
import type { ItemPicture } from '../../../src/app/diagram-looks.ts';
import {
  type BoxShape,
  CHANGE_HUES,
  HUES,
  type Hue,
  type IconName,
  LINES,
  PLAIN_BOX,
  SHAPES,
} from '../../../src/core/diagram-look.ts';
import { evidenceFileUrl } from '../api.ts';
import { t } from '../i18n/i18n.ts';
import { Glyph } from './Box.tsx';
import { findIcons, iconName } from './icons.ts';
import type { ArrowLook, BoxLook, Dressed, DressedArrow } from './looks.ts';
import { SHAPE_OUTLINES } from './shapes.ts';
import './looks.css';

export type ChosenBox = {
  id: string;
  kind?: string | undefined;
  dressed: Dressed;
  own: boolean;
  // The evidence number of the picture it wears now, the file's or the person's.
  picture?: number | string | undefined;
};
export type ChosenArrow = { id: string; dressed: DressedArrow; own: boolean };

type LoadPictures = (signal: AbortSignal) => Promise<ItemPicture[]>;

type Props = {
  boxes: readonly ChosenBox[];
  arrows: readonly ChosenArrow[];
  // Without it, no picture can be chosen.
  pictures?: LoadPictures | undefined;
  onBoxes: (change: { [K in keyof BoxLook]?: BoxLook[K] | undefined }) => void;
  onArrows: (change: { [K in keyof ArrowLook]?: ArrowLook[K] | undefined }) => void;
  // Colour goes on boxes and arrows in one move.
  onColour: (colour: Hue | 'none') => void;
  onOriginal: () => void;
  // The drawing stands beside a previous version (looks.ts).
  comparing?: boolean;
};

// The shape a kind's own silhouette reads as, so that the one in use is marked.
const KIND_SHAPE: Record<string, BoxShape> = {
  client: 'pill',
  service: 'rounded',
  external: 'rounded',
  worker: 'hexagon',
  store: 'drum',
  queue: 'queue',
};

// The one value all share, or none when they differ.
function common<T>(values: readonly T[]): T | undefined {
  return values.every((v) => v === values[0]) ? values[0] : undefined;
}

export function ShapeMark({ shape }: { shape: BoxShape }) {
  const { outline, face } = SHAPE_OUTLINES[shape];
  return (
    <svg className="dl-shape-mark" viewBox="-12 -16 240 96" aria-hidden="true">
      <path d={outline} />
      {face ? <path d={face} /> : null}
    </svg>
  );
}

type Option<V> = { value: V; name: string; mark: React.ReactNode };

// Radios drawn as what they give: the arrows move among them, Tab leaves.
export function Choices<V extends string>({
  label,
  value,
  options,
  onPick,
  className,
}: {
  label: string;
  value: V | undefined;
  options: readonly Option<V>[];
  onPick: (value: V) => void;
  className: string;
}) {
  const at = options.findIndex((o) => o.value === value);
  return (
    <div
      className={`dl-choices ${className}`}
      role="radiogroup"
      aria-label={label}
      onKeyDown={(e) => {
        const step =
          e.key === 'ArrowRight' || e.key === 'ArrowDown'
            ? 1
            : e.key === 'ArrowLeft' || e.key === 'ArrowUp'
              ? -1
              : 0;
        if (!step) return;
        e.preventDefault();
        const buttons = [...e.currentTarget.querySelectorAll('button')];
        const from = buttons.indexOf(e.target as HTMLButtonElement);
        const next = (from + step + buttons.length) % buttons.length;
        buttons[next]?.focus();
        const picked = options[next];
        if (picked) onPick(picked.value);
      }}
    >
      {options.map((o, i) => (
        // biome-ignore lint/a11y/useSemanticElements: a radio that shows what it gives
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={o.value === value}
          aria-label={o.name}
          title={o.name}
          data-value={o.value}
          tabIndex={i === Math.max(0, at) ? 0 : -1}
          onClick={() => onPick(o.value)}
        >
          {o.mark}
        </button>
      ))}
    </div>
  );
}

export const colourName = (hue: Hue | 'none') =>
  hue === 'none' ? t('look.noColour') : t(`look.hue.${hue}`);

function IconPicker({
  value,
  onPick,
  onClose,
}: {
  value: IconName | 'none' | undefined;
  onPick: (icon: IconName | 'none') => void;
  onClose: () => void;
}) {
  const [said, setSaid] = useState('');
  const field = useRef<HTMLInputElement>(null);
  const found = findIcons(said);
  useEffect(() => field.current?.focus({ preventScroll: true }), []);
  return (
    // biome-ignore lint/a11y/useSemanticElements: a search over a grid of choices
    <div
      className="dl-icons"
      role="group"
      aria-label={t('look.icons')}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Escape') {
          e.preventDefault();
          onClose();
          return;
        }
        const buttons = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('li button')];
        const from = buttons.indexOf(e.target as HTMLButtonElement);
        if (from < 0) {
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            buttons[0]?.focus();
          }
          return;
        }
        // Eight to a row.
        const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: 8, ArrowUp: -8 }[e.key];
        if (!step) return;
        e.preventDefault();
        if (from + step < 0) field.current?.focus();
        else buttons[Math.min(buttons.length - 1, from + step)]?.focus();
      }}
    >
      <input
        ref={field}
        type="search"
        value={said}
        placeholder={t('look.findIcon')}
        aria-label={t('look.findIcon')}
        onChange={(e) => setSaid(e.target.value)}
        onKeyDown={(e) => {
          const first = found[0];
          if (e.key === 'Enter' && first) onPick(first);
        }}
      />
      {found.length ? (
        <ul>
          {said ? null : (
            <li>
              <button
                type="button"
                aria-label={t('look.noIcon')}
                title={t('look.noIcon')}
                aria-pressed={value === 'none'}
                onClick={() => onPick('none')}
              >
                <span className="dl-none-mark" />
              </button>
            </li>
          )}
          {found.map((icon) => (
            <li key={icon}>
              <button
                type="button"
                aria-label={iconName(icon)}
                title={iconName(icon)}
                aria-pressed={value === icon}
                data-icon={icon}
                onClick={() => onPick(icon)}
              >
                <Glyph icon={icon} />
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="dl-hint">{t('look.noIconFound')}</p>
      )}
    </div>
  );
}

// The item's own pictures to put in a box, or none.
function PicturePicker({
  load,
  value,
  onPick,
  onClose,
}: {
  load: LoadPictures;
  value: number | 'none' | undefined;
  onPick: (picture: number | 'none') => void;
  onClose: () => void;
}) {
  const [found, setFound] = useState<ItemPicture[] | 'failed'>();
  const list = useRef<HTMLDivElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: read once, when opened
  useEffect(() => {
    const stop = new AbortController();
    load(stop.signal).then(
      (read) => !stop.signal.aborted && setFound(read),
      () => !stop.signal.aborted && setFound('failed'),
    );
    return () => stop.abort();
  }, []);
  useEffect(() => {
    if (found) list.current?.querySelector('button')?.focus({ preventScroll: true });
  }, [found]);
  return (
    // biome-ignore lint/a11y/useSemanticElements: a grid of choices
    <div
      ref={list}
      className="dl-pictures"
      role="group"
      aria-label={t('look.pictures')}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Escape') {
          e.preventDefault();
          onClose();
          return;
        }
        const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
        if (!step) return;
        e.preventDefault();
        const buttons = [...e.currentTarget.querySelectorAll('button')];
        const from = buttons.indexOf(e.target as HTMLButtonElement);
        buttons[(from + step + buttons.length) % buttons.length]?.focus();
      }}
    >
      {found === undefined ? (
        <p className="dl-hint" role="status">
          {t('look.picturesLoading')}
        </p>
      ) : found === 'failed' ? (
        <p className="dl-hint" role="alert">
          {t('look.picturesFailed')}
        </p>
      ) : (
        <>
          <ul>
            <li>
              <button
                type="button"
                className="dl-no-picture"
                aria-pressed={value === 'none'}
                onClick={() => onPick('none')}
              >
                {t('look.noPicture')}
              </button>
            </li>
            {found.map((p) => (
              <li key={p.id}>
                <button
                  type="button"
                  aria-label={p.name}
                  title={p.name}
                  aria-pressed={p.id === value || p.same.includes(value as number)}
                  onClick={() => onPick(p.id)}
                >
                  <img src={evidenceFileUrl(p.id)} alt="" loading="lazy" draggable={false} />
                </button>
              </li>
            ))}
          </ul>
          {found.length ? null : <p className="dl-hint">{t('look.noPictures')}</p>}
        </>
      )}
    </div>
  );
}

export function LookPanel({
  boxes,
  arrows,
  pictures,
  onBoxes,
  onArrows,
  onColour,
  onOriginal,
  comparing = false,
}: Props) {
  const [picking, setPicking] = useState<'icon' | 'picture'>();
  const opener = useRef<HTMLButtonElement>(null);
  const pictureOpener = useRef<HTMLButtonElement>(null);
  // A look is chosen over an item's own files, which are named by number.
  const picture = common<number | 'none'>(
    boxes.map((b) => (typeof b.picture === 'number' ? b.picture : 'none')),
  );
  const colour = common<Hue | 'none'>([
    ...boxes.map((b) => b.dressed.hue ?? 'none'),
    ...arrows.map((a) => a.dressed.hue ?? 'none'),
  ]);
  const shape = common(boxes.map((b) => b.dressed.shape ?? KIND_SHAPE[b.kind ?? ''] ?? 'rect'));
  const icon = common<IconName | 'none'>(boxes.map((b) => b.dressed.icon ?? 'none'));
  const line = common(arrows.map((a) => a.dressed.line));
  const width = common(arrows.map((a) => (a.dressed.thick ? 'thick' : 'thin')));
  const own = boxes.some((b) => b.own) || arrows.some((a) => a.own);
  const closePicker = () => {
    const back = picking === 'picture' ? pictureOpener : opener;
    setPicking(undefined);
    requestAnimationFrame(() => back.current?.focus({ preventScroll: true }));
  };
  const plain =
    boxes.length > 0 &&
    boxes.every((b) => b.dressed.shape === PLAIN_BOX.shape && !b.dressed.hue && !b.dressed.icon);
  return (
    // biome-ignore lint/a11y/useSemanticElements: a panel of choices, not a form
    <div className="dl-look" role="group" aria-label={t('look.title')}>
      {boxes.length ? (
        <button
          type="button"
          className="dl-original"
          aria-pressed={plain}
          // Already plain, there is nothing for it to change.
          disabled={plain}
          onClick={() => onBoxes({ ...PLAIN_BOX })}
        >
          {t('style.plain')}
        </button>
      ) : null}
      <span className="dl-lab">{t('look.colour')}</span>
      <Choices<Hue | 'none'>
        className="dl-swatches"
        label={t('look.colour')}
        value={colour}
        onPick={onColour}
        options={(['none', ...HUES] as const)
          // Beside a previous version green and red mean a change: not offered there.
          .filter((hue) => !comparing || hue === 'none' || !CHANGE_HUES.includes(hue))
          .map((hue) => ({
            value: hue,
            name: colourName(hue),
            mark: <i className="dl-swatch" data-hue={hue === 'none' ? undefined : hue} />,
          }))}
      />
      {boxes.length ? (
        <>
          <span className="dl-lab">{t('look.shape')}</span>
          <Choices<BoxShape>
            className="dl-shapes"
            label={t('look.shape')}
            value={shape}
            onPick={(v) => onBoxes({ shape: v })}
            options={SHAPES.map((s) => ({
              value: s,
              name: t(`look.shape.${s}`),
              mark: <ShapeMark shape={s} />,
            }))}
          />
          <span className="dl-lab">{t('look.icon')}</span>
          <button
            ref={opener}
            type="button"
            className="dl-icon-now"
            aria-expanded={picking === 'icon'}
            onClick={() => setPicking(picking === 'icon' ? undefined : 'icon')}
          >
            {icon && icon !== 'none' ? <Glyph icon={icon} /> : <span className="dl-none-mark" />}
            <span>
              {icon === undefined
                ? t('look.mixed')
                : icon === 'none'
                  ? t('look.noIcon')
                  : iconName(icon)}
            </span>
          </button>
          {picking === 'icon' ? (
            <IconPicker
              value={icon}
              onClose={closePicker}
              onPick={(v) => {
                onBoxes({ icon: v });
                closePicker();
              }}
            />
          ) : null}
          {pictures ? (
            <>
              <span className="dl-lab">{t('look.picture')}</span>
              <button
                ref={pictureOpener}
                type="button"
                className="dl-icon-now"
                aria-expanded={picking === 'picture'}
                onClick={() => setPicking(picking === 'picture' ? undefined : 'picture')}
              >
                {typeof picture === 'number' ? (
                  <img className="dl-picture-now" src={evidenceFileUrl(picture)} alt="" />
                ) : (
                  <span className="dl-none-mark" />
                )}
                <span>
                  {picture === undefined
                    ? t('look.mixed')
                    : picture === 'none'
                      ? t('look.noPicture')
                      : t('look.changePicture')}
                </span>
              </button>
              {picking === 'picture' ? (
                <PicturePicker
                  load={pictures}
                  value={picture}
                  onClose={closePicker}
                  onPick={(v) => {
                    onBoxes({ picture: v });
                    closePicker();
                  }}
                />
              ) : null}
            </>
          ) : null}
        </>
      ) : null}
      {arrows.length ? (
        <>
          <span className="dl-lab">{t('look.line')}</span>
          <Choices
            className="dl-lines"
            label={t('look.line')}
            value={line}
            onPick={(v) => onArrows({ line: v })}
            options={LINES.map((l) => ({
              value: l,
              name: t(`look.line.${l}`),
              mark: (
                <svg className="dl-line-mark" viewBox="0 0 40 10" aria-hidden="true">
                  <line x1="3" y1="5" x2="37" y2="5" data-line={l} />
                </svg>
              ),
            }))}
          />
          <span className="dl-lab">{t('look.width')}</span>
          <Choices<'thin' | 'thick'>
            className="dl-lines"
            label={t('look.width')}
            value={width}
            onPick={(v) => onArrows({ width: v })}
            options={(['thin', 'thick'] as const).map((w) => ({
              value: w,
              name: t(`look.width.${w}`),
              mark: (
                <svg className="dl-line-mark" viewBox="0 0 40 10" aria-hidden="true">
                  <line x1="3" y1="5" x2="37" y2="5" data-width={w} />
                </svg>
              ),
            }))}
          />
        </>
      ) : null}
      {own ? (
        <button type="button" className="dl-original" onClick={onOriginal}>
          {t('look.original')}
        </button>
      ) : null}
    </div>
  );
}
