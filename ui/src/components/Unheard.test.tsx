// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { NOW } from '../derive/fixtures.ts';
import { setLanguage } from '../i18n/i18n.ts';
import { assistantHereNow, hearing } from '../listening.ts';
import { renderIn, testApp } from '../shell/test-app.ts';
import { Unheard } from './Unheard.tsx';

afterEach(() => setLanguage('en'));

type State = 'listening' | 'connected';

// The notice an item of the board Motor stands under when no agent is connected.
const notice = (state: State, mode: 'yes' | 'no') => {
  const app = testApp({
    assistant: { name: 'quill', state, since: null, pending: 0 } as never,
    agentsLimit: { mode, max: null },
  });
  const heard = hearing([], [], NOW, 'Motor', assistantHereNow(app));
  return renderIn(app, <Unheard hearing={heard ?? { kind: 'unheard' }} />);
};

describe('the notice of an item no agent is connected for', () => {
  it('gives the worker’s text to copy where the assistant is set to start none', () => {
    const html = notice('listening', 'no');

    expect(html).toContain('Your assistant starts none: open one yourself');
    expect(html).toContain('unheard-copy');
  });

  it('gives it too where the assistant is connected but not listening', () => {
    const html = notice('connected', 'yes');

    expect(html).toContain('not listening now');
    expect(html).toContain('unheard-copy');
  });

  it('offers none while the assistant listens and starts them', () => {
    expect(notice('listening', 'yes')).not.toContain('unheard-copy');
  });
});
