import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type {
  AssistantLink,
  HarnessCheck,
  HarnessFound,
  LinkFailureKind,
  StepResult,
} from '../../src/core/assistant-link.ts';
import { setLanguage } from './i18n/i18n.ts';
import { failureWords, harnessNote, linkStateLine } from './link-words.ts';

const NOW = new Date(2026, 11, 23, 12, 0).getTime();
const AT = new Date(NOW).toISOString();

beforeEach(() => setLanguage('es'));
afterEach(() => setLanguage('en'));

const check = (steps: StepResult[], kind: HarnessCheck['kind'] = 'full'): HarnessCheck => ({
  version: '2.1.402',
  at: AT,
  kind,
  steps,
});
const link = (o: Partial<AssistantLink> = {}): AssistantLink => ({
  mode: 'direct',
  chosen: true,
  harness: 'claude',
  state: 'ready',
  ...o,
});
const line = (l: AssistantLink, c?: HarnessCheck, probing = false) =>
  linkStateLine(l, c, { name: 'Claude Code', probing, now: NOW });

describe('a version the whole check never ran on here', () => {
  const quick = check([{ step: 'start', result: 'ok' }], 'quick');
  const said = (checkedWith?: string) =>
    linkStateLine(link({ version: '2.1.402' }), quick, {
      name: 'Claude Code',
      probing: false,
      now: NOW,
      checkedWith,
    }).text;

  it('says which one Otea was tried with, and never that this one was when it was not', () => {
    expect(said('2.1.402')).toContain('Otea se probó con esta misma versión');
    expect(said('2.1.356')).toContain('2.1.356');
    expect(said('2.1.356')).not.toContain('misma versión');
    expect(said()).toContain('todavía no se probó');
  });
});

describe('the words of the connection', () => {
  const kinds: LinkFailureKind[] = [
    'not-found',
    'signed-out',
    'protocol',
    'silent',
    'ended',
    'refused',
  ];

  it('says of every failure which agent, that what was written is kept and what to do', () => {
    const said = kinds.map((kind) => failureWords({ kind }, 'Claude Code'));
    for (const words of said) {
      expect(words).toContain('Claude Code');
      expect(words).toMatch(/Lo que escribas queda guardado\. \p{L}/u);
    }
    expect(new Set(said).size).toBe(kinds.length);
    expect(failureWords({ kind: 'refused', said: 'limit reached' }, 'Codex')).toContain(
      '«limit reached»',
    );
  });

  it('says what an agent lacks from its last check, never by its name', () => {
    const codex: HarnessFound = { id: 'codex', name: 'Codex', installed: true, untried: true };
    expect(harnessNote(codex)).toBe('sin probar con una cuenta');
    expect(
      harnessNote({
        ...codex,
        untried: false,
        check: check([
          { step: 'plan', result: 'missing' },
          { step: 'auto', result: 'missing' },
          { step: 'talk', result: 'ok' },
        ]),
      }),
    ).toBe('no da la cuota ni tiene Auto');
    expect(harnessNote({ ...codex, installed: false })).toBe('no instalado');
    expect(harnessNote({ id: 'claude', name: 'Claude Code', installed: true })).toBe('');
  });

  it('says everything works only after a whole check that broke nothing', () => {
    expect(line(link(), check([{ step: 'talk', result: 'ok' }]))).toEqual({
      kind: 'ok',
      text: 'Conectado. Todo funciona con esta versión, probado hoy.',
    });
    expect(line(link(), check([{ step: 'start', result: 'ok' }], 'quick')).kind).toBe('untested');
    expect(line(link()).kind).toBe('untested');
  });

  it('says what broke, and that Otea cannot talk to it when it cannot', () => {
    const changed = line(link(), check([{ step: 'plan', result: 'broken' }]));
    expect(changed.kind).toBe('changed');
    expect(changed.text).toContain('no da la cuota. Todo lo demás funciona.');
    const cannot = line(link(), check([{ step: 'talk', result: 'broken' }]));
    expect(cannot.kind).toBe('cannot');
    expect(cannot.text).toContain('Claude Code 2.1.402');
  });

  it('puts what happens now before what the check found', () => {
    const ok = check([{ step: 'talk', result: 'ok' }]);
    const failed = (kind: LinkFailureKind) => link({ state: 'failed', failure: { kind, at: AT } });
    expect(line(failed('signed-out'), ok).kind).toBe('signed-out');
    expect(line(failed('ended'), ok)).toEqual({
      kind: 'failed',
      text: failureWords({ kind: 'ended' }, 'Claude Code'),
    });
    expect(line(link({ state: 'starting' }), ok).text).toBe('Conectando Claude Code…');
    expect(line(failed('ended'), ok, true).text).toBe('Probando Claude Code…');
  });
});
