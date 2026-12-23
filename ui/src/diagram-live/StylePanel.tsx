// «Estilo»: the whole diagram's, three choices that show at once on the canvas behind.

import { useEffect, useRef } from 'react';
import { t } from '../i18n/i18n.ts';
import { Button } from '../kit/Button.tsx';
import { Icon } from '../kit/Icon.tsx';
import { Seg } from '../kit/Seg.tsx';
import { ShapeMark } from './LookPanel.tsx';
import type { Style } from './looks.ts';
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
  style: Style;
  // The style is already the person's usual one.
  usual: boolean;
  // Something was chosen on this diagram.
  touched: boolean;
  onStyle: (style: Style) => void;
  onUsual: () => void;
  onOriginal: () => void;
  onClose: () => void;
};

export function StylePanel({
  style,
  usual,
  touched,
  onStyle,
  onUsual,
  onOriginal,
  onClose,
}: Props) {
  const panel = useRef<HTMLElement>(null);
  useEffect(() => {
    panel.current?.querySelector<HTMLButtonElement>('[role="radio"][aria-checked="true"]')?.focus({
      preventScroll: true,
    });
  }, []);
  return (
    <section ref={panel} className="dl-style dl-float" role="dialog" aria-label={t('style.title')}>
      <header>
        <h2>{t('style.title')}</h2>
        <button type="button" className="dl-x" aria-label={t('style.close')} onClick={onClose}>
          <Icon name="close" />
        </button>
      </header>
      <StyleChoices style={style} onStyle={onStyle} />
      <p className="dl-hint">{t('style.hint')}</p>
      <footer>
        {usual ? (
          <span className="dl-usual">
            <Icon name="check" />
            {t('style.isUsual')}
          </span>
        ) : (
          <Button size="sm" onClick={onUsual}>
            {t('style.useAlways')}
          </Button>
        )}
        <Button size="sm" variant="text" disabled={!touched} onClick={onOriginal}>
          {t('look.original')}
        </Button>
      </footer>
    </section>
  );
}
