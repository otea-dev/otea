// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { applyChoice } from './theme-dom.ts';

// The colour of the phone's status bar is the page's `theme-color`: the system's light or dark by
// default (two tags with a media query), and, when the person picked a theme inside Otea, that
// theme's, whatever the system says.
const LIGHT = '#f7f8fc';
const DARK = '#13161c';

function bars(): string[] {
  return [...document.head.querySelectorAll('meta[name="theme-color"]')].map((meta) =>
    `${meta.getAttribute('media') ?? ''} ${meta.getAttribute('content')}`.trim(),
  );
}

beforeEach(() => {
  document.head.innerHTML = `
    <meta name="theme-color" media="(prefers-color-scheme: light)" content="${LIGHT}" />
    <meta name="theme-color" media="(prefers-color-scheme: dark)" content="${DARK}" />`;
});
afterEach(() => {
  document.head.innerHTML = '';
  document.documentElement.removeAttribute('data-theme');
});

describe('the status bar follows the theme chosen inside Otea', () => {
  it('is the dark ground under a dark theme, on a phone that is light', () => {
    applyChoice('dark');
    expect(bars()).toEqual([
      `(prefers-color-scheme: light) ${DARK}`,
      `(prefers-color-scheme: dark) ${DARK}`,
    ]);
  });

  it('is the light ground under a light theme, on a phone that is dark', () => {
    applyChoice('light');
    expect(bars()).toEqual([
      `(prefers-color-scheme: light) ${LIGHT}`,
      `(prefers-color-scheme: dark) ${LIGHT}`,
    ]);
  });

  it('follows the system again when the choice goes back to it, whatever was chosen before', () => {
    applyChoice('dark');
    applyChoice('light');
    applyChoice('system');
    expect(bars()).toEqual([
      `(prefers-color-scheme: light) ${LIGHT}`,
      `(prefers-color-scheme: dark) ${DARK}`,
    ]);
  });

  it('copes with a page that has no theme-color', () => {
    document.head.innerHTML = '';
    expect(() => applyChoice('dark')).not.toThrow();
  });
});
