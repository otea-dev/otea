// The few controls the canvas's panels take from Otea's kit: a button, a line icon and the
// segmented switch, drawn the same way, with none of the app behind them.

import {
  type ButtonHTMLAttributes,
  type ReactNode,
  type Ref,
  useLayoutEffect,
  useRef,
} from 'react';
import { C } from '../../../../../ui/src/motion/curves.ts';
import { reduced } from './reduced.ts';

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'quiet' | 'text';
  size?: 'md' | 'sm';
  ref?: Ref<HTMLButtonElement>;
};

export function Button({
  variant = 'quiet',
  size = 'md',
  className,
  type = 'button',
  ...rest
}: ButtonProps) {
  const classes = ['btn', variant, size === 'sm' ? 'sm' : '', className ?? ''];
  return <button type={type} className={classes.filter(Boolean).join(' ')} {...rest} />;
}

const PATHS = {
  close: 'M4.75 4.75 L11.25 11.25 M11.25 4.75 L4.75 11.25',
  check: 'M3.5 8.5 L6.5 11.25 L12.5 4.75',
  plus: 'M8 3.5 V12.5 M3.5 8 H12.5',
  play: 'M5.5 3.75 L12.25 8 L5.5 12.25 Z',
  pause: 'M5.75 3.75 V12.25 M10.25 3.75 V12.25',
  prev: 'M11.5 4 L6.5 8 L11.5 12 M4.5 4 V12',
  next: 'M4.5 4 L9.5 8 L4.5 12 M11.5 4 V12',
  loop: 'M3 7.5 V7 A2.5 2.5 0 0 1 5.5 4.5 H12 M10.25 2.75 L12 4.5 L10.25 6.25 M13 8.5 V9 A2.5 2.5 0 0 1 10.5 11.5 H4 M5.75 9.75 L4 11.5 L5.75 13.25',
  undo: 'M6 3.5 L3 6.5 L6 9.5 M3 6.5 H9.5 A3.5 3.5 0 0 1 9.5 13.5 H7',
  redo: 'M10 3.5 L13 6.5 L10 9.5 M13 6.5 H6.5 A3.5 3.5 0 0 0 6.5 13.5 H9',
  sun: 'M8 5.25 A2.75 2.75 0 1 0 8 10.75 A2.75 2.75 0 1 0 8 5.25 M8 1.75 V3 M8 13 V14.25 M1.75 8 H3 M13 8 H14.25 M3.6 3.6 L4.45 4.45 M11.55 11.55 L12.4 12.4 M3.6 12.4 L4.45 11.55 M11.55 4.45 L12.4 3.6',
  moon: 'M12.9 9.6 A5.25 5.25 0 1 1 6.4 3.1 A4.25 4.25 0 0 0 12.9 9.6 Z',
  open: 'M2.5 12.5 V4 H6.25 L7.75 5.5 H13.5 V12.5 Z',
  route:
    'M3.5 11 A1.5 1.5 0 1 0 3.5 14 A1.5 1.5 0 1 0 3.5 11 M12.5 2 A1.5 1.5 0 1 0 12.5 5 A1.5 1.5 0 1 0 12.5 2 M5 12.5 H9 A2.25 2.25 0 0 0 9 8 H7 A2.25 2.25 0 0 1 7 3.5 H11',
  code: 'M6 4.5 L2.5 8 L6 11.5 M10 4.5 L13.5 8 L10 11.5',
  download: 'M8 2.75 V10 M5 7.25 L8 10.25 L11 7.25 M3 13 H13',
  trash: 'M3.5 4.5 H12.5 M6.25 4.5 V3 H9.75 V4.5 M4.75 4.5 L5.25 13 H10.75 L11.25 4.5',
  up: 'M8 12.5 V3.75 M4.75 7 L8 3.75 L11.25 7',
  down: 'M8 3.5 V12.25 M4.75 9 L8 12.25 L11.25 9',
} as const;
export type IconName = keyof typeof PATHS;

export function Icon({ name }: { name: IconName }) {
  return (
    <svg className="ic" viewBox="0 0 16 16" aria-hidden="true">
      <path d={PATHS[name]} />
    </svg>
  );
}

export type SegOption<V extends string> = { value: V; label: ReactNode; icon?: ReactNode };

type SegProps<V extends string> = {
  value: V;
  options: readonly SegOption<V>[];
  onChange: (value: V) => void;
  label?: string;
  well?: boolean;
  className?: string;
};

export function Seg<V extends string>({
  value,
  options,
  onChange,
  label,
  well = false,
  className,
}: SegProps<V>) {
  const ref = useRef<HTMLDivElement>(null);
  const placed = useRef(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the knob follows the value
  useLayoutEffect(() => {
    const seg = ref.current;
    const on = seg?.querySelector<HTMLElement>(':scope > button.on');
    const knob = seg?.querySelector<HTMLElement>(':scope > .knob');
    if (!on || !knob) return;
    const to = { transform: `translateX(${on.offsetLeft}px)`, width: `${on.offsetWidth}px` };
    const from = { transform: knob.style.transform, width: knob.style.width };
    Object.assign(knob.style, to);
    if (placed.current && !reduced() && from.transform && from.transform !== to.transform)
      knob.animate([from, to], { duration: 360, easing: C.settle });
    placed.current = true;
  }, [value, options.length]);
  return (
    <div
      ref={ref}
      className={['seg2', well ? 'well' : '', className ?? ''].filter(Boolean).join(' ')}
      role="radiogroup"
      aria-label={label}
    >
      <i className="knob" aria-hidden="true" />
      {options.map((o) => (
        // biome-ignore lint/a11y/useSemanticElements: a segmented switch of buttons
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={o.value === value}
          className={o.value === value ? 'on' : undefined}
          onClick={() => onChange(o.value)}
        >
          {o.icon}
          {o.label}
        </button>
      ))}
    </div>
  );
}
