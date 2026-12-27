// «Estilo» of one diagram: what holds for the whole drawing apart from what was chosen box by box,
// shown at once on the canvas behind.

import { useEffect, useRef } from 'react';
import { t } from '../i18n/i18n.ts';
import { Button } from '../kit/Button.tsx';
import { Icon } from '../kit/Icon.tsx';
import { Seg } from '../kit/Seg.tsx';
import { ShapeMark } from './LookPanel.tsx';
import { PLAIN_STYLE, type Style, sameStyle } from './looks.ts';
import './looks.css';

// Otea's three dots, in colour or not: what the diagram's colour is now.
export function StyleDots({ colour }: { colour: boolean }) {
  return (
    <span className="dl-dots" aria-hidden="true">
      <i data-hue={colour ? 'amber' : undefined} />
      <i data-hue={colour ? 'plum' : undefined} />
      <i data-hue={colour ? 'teal' : undefined} />
    </span>
  );
}

const onOff = (v: boolean) => (v ? 'yes' : 'no');

// The three switches of a style, which the website's playground sets (the app's panel does not).
export function StyleChoices({ style, onStyle }: { style: Style; onStyle: (s: Style) => void }) {
  return (
    <div className="dl-style-rows">
      <span className="dl-lab">{t('look.colour')}</span>
      <Seg
        well
        label={t('look.colour')}
        value={onOff(style.colour)}
        options={[
          { value: 'no', label: t('style.sober'), icon: <StyleDots colour={false} /> },
          { value: 'yes', label: t('style.coloured'), icon: <StyleDots colour /> },
        ]}
        onChange={(v) => onStyle({ ...style, colour: v === 'yes' })}
      />
      <span className="dl-lab">{t('style.boxes')}</span>
      <Seg
        well
        label={t('style.boxes')}
        value={onOff(style.kinds)}
        options={[
          {
            value: 'yes',
            label: t('style.byKind'),
            icon: (
              <span className="dl-shape-pair">
                <ShapeMark shape="pill" />
                <ShapeMark shape="drum" />
              </span>
            ),
          },
          {
            value: 'no',
            label: t('style.alike'),
            icon: (
              <span className="dl-shape-pair">
                <ShapeMark shape="rounded" />
                <ShapeMark shape="rounded" />
              </span>
            ),
          },
        ]}
        onChange={(v) => onStyle({ ...style, kinds: v === 'yes' })}
      />
      <span className="dl-lab">{t('style.icons')}</span>
      <Seg
        well
        label={t('style.icons')}
        value={onOff(style.icons)}
        options={[
          { value: 'yes', label: t('style.withIcons') },
          { value: 'no', label: t('style.withoutIcons') },
        ]}
        onChange={(v) => onStyle({ ...style, icons: v === 'yes' })}
      />
    </div>
  );
}

type Props = {
  // This diagram's own style, where the person gave it one.
  style: Style | undefined;
  // How many boxes and arrows of the file they dressed by hand.
  boxes: number;
  arrows: number;
  // A phone dresses no box: it says where that is done.
  phone: boolean;
  onStyle: (style: Style | undefined) => void;
  // Takes back what was chosen on boxes and arrows, and nothing else.
  onUndress: () => void;
  onClose: () => void;
};

// What holds for the whole drawing, and apart from it what was chosen box by box.
export function StylePanel({ style, boxes, arrows, phone, onStyle, onUndress, onClose }: Props) {
  const panel = useRef<HTMLElement>(null);
  useEffect(() => {
    panel.current?.querySelector<HTMLButtonElement>('[role="radio"][aria-checked="true"]')?.focus({
      preventScroll: true,
    });
  }, []);
  const plain = !!style && sameStyle(style, PLAIN_STYLE);
  const dressed = [
    boxes ? t('style.dressedBoxes', { count: boxes }) : '',
    arrows ? t('style.dressedArrows', { count: arrows }) : '',
  ].filter(Boolean);
  return (
    <section ref={panel} className="dl-style dl-float" role="dialog" aria-label={t('style.title')}>
      <header>
        <h2>{t('style.title')}</h2>
        <button type="button" className="dl-x" aria-label={t('style.close')} onClick={onClose}>
          <Icon name="close" />
        </button>
      </header>
      <h3>{t('style.whole')}</h3>
      <Seg
        well
        className="dl-whole"
        label={t('style.whole')}
        value={style === undefined ? 'file' : style.colour ? 'colour' : 'sober'}
        options={[
          { value: 'file', label: t('style.asSent') },
          { value: 'colour', label: t('style.coloured'), icon: <StyleDots colour /> },
          { value: 'sober', label: t('style.sober'), icon: <StyleDots colour={false} /> },
        ]}
        onChange={(v) =>
          onStyle(v === 'file' ? undefined : { colour: v === 'colour', kinds: true, icons: true })
        }
      />
      <Button
        size="sm"
        aria-pressed={plain}
        onClick={() => onStyle(plain ? undefined : PLAIN_STYLE)}
      >
        {t('style.plain')}
      </Button>
      <h3>{t('style.byBox')}</h3>
      {dressed.length ? (
        <div className="dl-dressed">
          <p>{dressed.join(' · ')}</p>
          <Button size="sm" variant="text" onClick={onUndress}>
            {t('style.undress')}
          </Button>
        </div>
      ) : (
        <p className="dl-hint">{t(phone ? 'style.noneOnPhone' : 'style.none')}</p>
      )}
      <p className="dl-hint">{t('style.keepsBoxes')}</p>
    </section>
  );
}
