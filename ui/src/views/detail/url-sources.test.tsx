// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import type { PlacedValue } from '../../item-types.ts';
import { mount } from '../../test-dom.tsx';
import { Value } from './Details.tsx';

// A field of web addresses (the research boards' Fuentes) holds the sources of an answer, which are
// several: the box took one address (a native url input refuses a second), and a value of two
// addresses was no link at all.
const placed = (value: string): PlacedValue => ({
  field: { name: 'fsrc', label: 'Fuentes', module: 'text' },
  value,
  label: 'Fuentes',
});

describe('a field of web addresses with several', () => {
  it('draws each as a link, one under another, and nothing else of them', () => {
    const { root, unmount } = mount(
      <Value
        placed={placed(
          'https://docs.acme.dev/api\nhttps://github.com/acme/api, https://acme.dev/data',
        )}
      />,
    );

    const links = [...root.querySelectorAll('a')];
    expect(links.map((link) => link.getAttribute('href'))).toEqual([
      'https://docs.acme.dev/api',
      'https://github.com/acme/api',
      'https://acme.dev/data',
    ]);
    expect(links.every((link) => link.getAttribute('rel') === 'noreferrer noopener')).toBe(true);
    unmount();
  });

  it('still draws one address as one link', () => {
    const { root, unmount } = mount(
      <Value placed={placed('https://github.com/acme/api/pull/482')} />,
    );

    expect(root.querySelectorAll('a')).toHaveLength(1);
    unmount();
  });

  it('draws no link for a line that is not an address, so a script never becomes one', () => {
    const { root, unmount } = mount(
      <Value placed={placed('https://docs.acme.dev/api\njavascript:alert(1)')} />,
    );

    expect(root.querySelectorAll('a')).toHaveLength(0);
    unmount();
  });
});
