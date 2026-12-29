// The colours as hex, for Mermaid's `classDef`: the light values of looks.css, converted
// from OKLCH here because Mermaid and GitHub take only plain colours.

import type { Hue } from '../../../../../src/core/diagram-look.ts';

const HUE: Record<Hue, { h: number; c: number; lift: number }> = {
  amber: { h: 80, c: 0.11, lift: 0 },
  copper: { h: 50, c: 0.11, lift: 0 },
  rose: { h: 355, c: 0.12, lift: 0 },
  plum: { h: 326, c: 0.11, lift: 0 },
  violet: { h: 298, c: 0.12, lift: 0 },
  teal: { h: 200, c: 0.085, lift: 0 },
  olive: { h: 112, c: 0.09, lift: 0 },
  slate: { h: 260, c: 0.016, lift: 1 },
  green: { h: 150, c: 0.11, lift: 0 },
  red: { h: 25, c: 0.13, lift: 0 },
};

export function oklchHex(l: number, c: number, h: number): string {
  const a = c * Math.cos((h * Math.PI) / 180);
  const b = c * Math.sin((h * Math.PI) / 180);
  const l_ = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m_ = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s_ = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const linear = [
    4.0767416621 * l_ - 3.3077115913 * m_ + 0.2309699292 * s_,
    -1.2684380046 * l_ + 2.6097574011 * m_ - 0.3413193965 * s_,
    -0.0041960863 * l_ - 0.7034186147 * m_ + 1.707614701 * s_,
  ];
  return `#${linear
    .map((v) => (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055))
    .map((v) =>
      Math.round(Math.max(0, Math.min(1, v)) * 255)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`;
}

export function hueHex(hue: Hue): { fill: string; stroke: string; ink: string } {
  const { h, c, lift } = HUE[hue];
  return {
    fill: oklchHex(0.945 - 0.032 * lift, c * 0.42, h),
    stroke: oklchHex(0.58, c, h),
    ink: oklchHex(0.47, c, h),
  };
}
