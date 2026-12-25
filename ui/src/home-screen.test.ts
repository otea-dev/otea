import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as homeScreen from './home-screen.ts';
import { dismissHint, hintDismissed, isStandalone, platformOf } from './home-screen.ts';

const media = (standalone: boolean) => (query: string) => ({
  matches: standalone && query === '(display-mode: standalone)',
});

const memory = () => {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
  };
};

describe('home screen', () => {
  it('knows it was opened from the home screen', () => {
    expect(isStandalone(media(true), {})).toBe(true);
    expect(isStandalone(media(false), { standalone: true })).toBe(true);
    expect(isStandalone(media(false), {})).toBe(false);
  });

  it.each([
    ['Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari/604.1', 5, 'ios'],
    ['Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/605.1.15', 5, 'ios'],
    ['Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/605.1.15', 0, 'other'],
    ['Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/130.0 Mobile Safari/537.36', 5, 'android'],
  ])('tells the platform of %s', (userAgent, touch, platform) => {
    expect(platformOf(userAgent, touch)).toBe(platform);
  });

  it('remembers a dismissed hint, and copes without storage', () => {
    const store = memory();

    expect(hintDismissed(store)).toBe(false);
    dismissHint(store);
    expect(hintDismissed(store)).toBe(true);
    expect(hintDismissed(undefined)).toBe(false);
    const broken = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
    };
    expect(() => dismissHint(broken)).not.toThrow();
    expect(hintDismissed(broken)).toBe(false);
  });
});

describe('the page a phone adds to its home screen', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const manifest = JSON.parse(
    readFileSync(new URL('../public/manifest.webmanifest', import.meta.url), 'utf8'),
  );

  // With the session: a browser fetches a manifest without cookies unless the link asks for them,
  // and a phone's request without its device cookie is sent to the pairing screen.
  it('links the manifest and the iOS home-screen tags', () => {
    expect(html).toContain(
      '<link rel="manifest" href="/manifest.webmanifest" crossorigin="use-credentials" />',
    );
    expect(html).toContain('<link rel="apple-touch-icon" href="/icons/apple-touch-icon.png" />');
    expect(html).toContain('<meta name="apple-mobile-web-app-capable" content="yes" />');
    expect(html).toContain('<meta name="apple-mobile-web-app-title" content="Otea" />');
    expect(html).toMatch(/name="theme-color" media="\(prefers-color-scheme: dark\)"/);
  });

  it('opens standalone at the root, with icons for every launcher', () => {
    expect(manifest).toMatchObject({
      name: 'Otea',
      short_name: 'Otea',
      start_url: '/',
      scope: '/',
      display: 'standalone',
    });
    const icons = manifest.icons as { src: string; sizes: string; purpose: string }[];
    expect(icons.map(({ sizes, purpose }) => `${sizes} ${purpose}`)).toEqual([
      '192x192 any',
      '512x512 any',
      '512x512 maskable',
    ]);
    for (const { src } of icons) {
      const png = readFileSync(new URL(`../public${src}`, import.meta.url));
      expect(png.subarray(1, 4).toString()).toBe('PNG');
    }
  });

  // The server serves the description in the device's language (src/server/ui.ts).
  it('describes Otea in English and in Spanish', () => {
    expect(manifest.lang).toBe('en');
    expect(manifest.description).toMatch(/handoff/);
    expect(manifest.description_localized.es).toMatch(/traspaso/);
  });

  // The status bar takes the page's ground, light and dark, from the tokens (two `theme-color` tags).
  // The splash is the manifest's `background_color`, which holds ONE colour for both (Chromium's
  // ManifestParser parses no dark variant: its dark-mode parsing, an origin trial, was deleted in
  // May 2024, commit f673a92cb6): the dark ground, because a white splash in a dark room hurts and a
  // dark one in daylight does not.
  it('takes its theme colours from the ground token', () => {
    const tokens = readFileSync(new URL('./styles/tokens.css', import.meta.url), 'utf8');
    const grounds = [...tokens.matchAll(/--ground: oklch\(([\d.]+) ([\d.]+) ([\d.]+)\)/g)].map(
      ([, l, c, h]) => hexOfOklch(Number(l), Number(c), Number(h)),
    );
    const [light, dark] = grounds;

    expect(manifest.background_color).toBe(dark);
    expect(html).toContain(
      `<meta name="theme-color" media="(prefers-color-scheme: light)" content="${light}" />`,
    );
    expect(html).toContain(
      `<meta name="theme-color" media="(prefers-color-scheme: dark)" content="${dark}" />`,
    );
  });
});

// Chrome on Android paints the system's navigation bar under an installed app (a WebAPK) with the
// manifest's `theme_color` only (Chromium WebappIntentDataProvider.ColorProviderImpl
// .getNavigationBarColor, behind the WebAppNavigationBarThemeColor flag, on by default since Chrome
// 153), never from the page's `theme-color` tag, and a manifest holds one colour for light and dark
// alike (no dark variant is parsed): the light ground there is a white bar under the dark app, on a
// phone in dark mode. With none, the bar is the phone's own, white under a dark Otea on a phone in light
// mode (Flor, 2026-12-25). So it is Otea's dark ground, always: dark under the light app is no glare.
// The status bar does not depend on it: the page's `theme-color` tags, light and dark, set it (and the
// theme chosen inside Otea, theme-dom.ts). A WebAPK installed from a manifest that said otherwise
// keeps its bar until Chrome updates the app.
describe('the navigation bar of the installed app', () => {
  const manifest = JSON.parse(
    readFileSync(new URL('../public/manifest.webmanifest', import.meta.url), 'utf8'),
  );

  it("is the app's dark ground, never a white bar under a dark app", () => {
    const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
    const [, dark] = /prefers-color-scheme: dark\)" content="(#[0-9a-f]{6})"/.exec(html) ?? [];
    expect(dark).toBeDefined();
    expect(manifest.theme_color).toBe(dark);
  });
});

// One paired phone opens every project, so the installed app is one app (TS-30): the page links the
// one manifest wherever it opens, and nothing swaps it for a project's.
describe('one installed app', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const manifest = JSON.parse(
    readFileSync(new URL('../public/manifest.webmanifest', import.meta.url), 'utf8'),
  );

  it('is Otea, by the id `/`, on every page', () => {
    expect(manifest).toMatchObject({ id: '/', name: 'Otea', short_name: 'Otea' });
    expect(Object.keys(homeScreen)).not.toContain('offerShortcut');
    expect(html.match(/rel="manifest"/g)).toHaveLength(1);
  });

  // A launch with the app open (Android's bundle of notices, the home-screen icon) comes back to
  // the open window rather than a second one behind a splash (TS-34); the page then goes where
  // the launch asked (register.ts).
  it('brings the open window back on a launch', () => {
    expect(manifest.launch_handler).toEqual({ client_mode: ['focus-existing', 'auto'] });
  });
});

// OKLCH to sRGB hex (Björn Ottosson's matrices), to read a token as a manifest colour.
function hexOfOklch(l: number, c: number, h: number): string {
  const a = c * Math.cos((h * Math.PI) / 180);
  const b = c * Math.sin((h * Math.PI) / 180);
  const l1 = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m1 = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s1 = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const linear = [
    4.0767416621 * l1 - 3.3077115913 * m1 + 0.2309699292 * s1,
    -1.2684380046 * l1 + 2.6097574011 * m1 - 0.3413193965 * s1,
    -0.0041960863 * l1 - 0.7034186147 * m1 + 1.707614701 * s1,
  ];
  const channel = (x: number) => {
    const v = x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055;
    return Math.round(Math.min(1, Math.max(0, v)) * 255)
      .toString(16)
      .padStart(2, '0');
  };
  return `#${linear.map(channel).join('')}`;
}
