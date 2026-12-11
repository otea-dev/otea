// @vitest-environment happy-dom
import { act, createElement, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mount } from '../test-dom.tsx';
import { openingHash, useFirstOpenLanding } from './first-open.ts';

// A project nobody has set up (no board of its own, no assistant: the server says `firstOpen`)
// opens on the assistant view, where its onboarding is; one that is set up opens as it always did.
// Decided once per page, at the first answer, never again while the person is working.

function Probe({ firstOpen }: { firstOpen: boolean | undefined }) {
  useFirstOpenLanding(firstOpen);
  return null;
}

// A page whose answer from the server can be changed from the test.
let answer: (value: boolean | undefined) => void = () => undefined;
function Harness() {
  const [value, set] = useState<boolean | undefined>(undefined);
  answer = set;
  useFirstOpenLanding(value);
  return null;
}

beforeEach(() => {
  window.location.hash = '';
});
afterEach(() => {
  window.location.hash = '';
});

describe('where a project opens', () => {
  it('lands a fresh project on the assistant view', () => {
    const page = mount(createElement(Probe, { firstOpen: true }));
    expect(window.location.hash).toBe('#/hablar');
    page.unmount();
  });

  it('opens an onboarded project on Te toca, as it always did', () => {
    const page = mount(createElement(Probe, { firstOpen: false }));
    expect(window.location.hash).toBe('');
    page.unmount();
  });

  it('waits for the server’s answer before deciding', () => {
    const page = mount(createElement(Probe, { firstOpen: undefined }));
    expect(window.location.hash).toBe('');
    page.unmount();
  });

  it('never takes a person away from where a link put them', () => {
    for (const hash of ['#/b/Cambios', '#/i/CAM-1', '#/hablar/3', '#/settings']) {
      window.location.hash = hash;
      const page = mount(createElement(Probe, { firstOpen: true }));
      expect(window.location.hash).toBe(hash);
      page.unmount();
    }
  });

  it('decides once per page: a later answer never moves the person', () => {
    const page = mount(createElement(Harness));
    act(() => answer(false));
    expect(window.location.hash).toBe('');
    // The project is read again and now says first open (an assistant was freed, a board dropped):
    // this page already opened, so the person stays where they are.
    act(() => answer(true));
    expect(window.location.hash).toBe('');
    page.unmount();
  });

  it('puts the assistant view in place of the page it replaced, so Back does not return to it', () => {
    const replace = vi.spyOn(window.location, 'replace').mockImplementation(() => undefined);
    const page = mount(createElement(Probe, { firstOpen: true }));
    expect(replace).toHaveBeenCalledWith('#/hablar');
    page.unmount();
    replace.mockRestore();
  });

  it('knows the bare hashes of Te toca and no other', () => {
    expect(openingHash(true, '')).toBe('#/hablar');
    expect(openingHash(true, '#')).toBe('#/hablar');
    expect(openingHash(true, '#/')).toBe('#/hablar');
    expect(openingHash(true, '#/hablar')).toBeUndefined();
    expect(openingHash(true, '#/i/CAM-1')).toBeUndefined();
    expect(openingHash(false, '')).toBeUndefined();
    expect(openingHash(undefined, '')).toBeUndefined();
  });
});
