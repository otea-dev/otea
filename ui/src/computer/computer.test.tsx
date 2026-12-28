import { createElement } from 'react';
import { describe, expect, it } from 'vitest';
import type { App } from '../app/context.tsx';
import { t } from '../i18n/i18n.ts';
import { renderIn, testApp } from '../shell/test-app.ts';
import { ComputerBody } from './ComputerPage.tsx';
import type { ComputerOn } from './model.ts';
import { ComputerLine } from './RailComputer.tsx';
import type { ComputerRead } from './store.ts';
import { TurnsSwitch } from './TurnsSetting.tsx';

const AT = 1_000_000_000_000;

const on = (over: Partial<ComputerOn> = {}): ComputerOn => ({
  state: 'on',
  mode: 'present',
  at: AT,
  cores: 16,
  ramGb: 64,
  from: AT - 600_000,
  now: {
    at: AT,
    cpu: { total: 69, agents: 56, you: 13 },
    ram: { total: 44, agents: 25, you: 19 },
    gpu: null,
  },
  series: [],
  agentsMost: { cpu: 75, ram: 75 },
  kept: { cpu: 25, ram: 25 },
  working: [],
  waiting: [],
  ...over,
});

const turn = (id: number, project: string | null, label: string, gpu = false) => ({
  id,
  project,
  label,
  cpu: 2,
  ram: 4,
  gpu,
  since: AT,
});

const read = (view: ComputerRead['view'], late = 0): ComputerRead => ({
  view,
  at: AT,
  now: AT + late,
});

const line = (r: ComputerRead) =>
  renderIn(testApp(), createElement(ComputerLine, { read: r, folded: false }));
const body = (r: ComputerRead, app: App = testApp()) =>
  renderIn(app, createElement(ComputerBody, { read: r }));
const count = (html: string, dot: string) => html.split(`data-dot="${dot}"`).length - 1;

describe('the line in the menu', () => {
  it('is not there while turns are off or nothing was read', () => {
    expect(line(read({ state: 'off' }))).toBe('');
    expect(line(read(undefined))).toBe('');
  });

  it('lights its dots from the same reading as its figures, and none for what was not read', () => {
    const html = line(read(on()));
    // Two rows of sixteen: the card has no reading, so it has words and no dots.
    expect(html.split('data-dot=')).toHaveLength(33);
    expect(count(html, 'agents')).toBe(9 + 4);
    expect(count(html, 'rest')).toBe(2 + 3);
    expect(html).toContain(t('computer.percent', { n: 69 }));
    expect(html).toContain(t('computer.noReading'));
    expect(html).not.toContain(`>${t('computer.percent', { n: 0 })}<`);
    expect(html).toContain(t('computer.sentenceNone', { name: t('computer.card') }));
  });

  it('says how many wait only when somebody does, and that it is out of date when it is', () => {
    const waiting = t('computer.waitingCount', { count: 1 });
    expect(line(read(on()))).not.toContain(t('computer.waitingCount', { count: 0 }));
    const one = on({ waiting: [{ ...turn(1, 'faro', 'e2e'), why: null }] });
    expect(line(read(one))).toContain(waiting);
    const old = line(read(one, 60_000));
    expect(old).toContain(t('computer.staleShort'));
    expect(old).not.toContain(waiting);
  });
});

describe('the page', () => {
  const turns = on({
    working: [turn(1, 'faro', 'render', true), { ...turn(2, null, 'train'), left: true }],
    waiting: [{ ...turn(3, 'aldea', 'shaders', true), why: 'card' }],
  });

  it('says why one waits, naming who has the card', () => {
    expect(body(read(turns))).toContain(t('computer.why.card', { who: 'faro' }));
  });

  // The line is drawn where agents' use may go up to; what is kept for the person is above it.
  it('names the dashed line as the limit it is, in both modes', () => {
    for (const mode of ['present', 'all'] as const) {
      const html = body(read(on({ mode })));
      expect(html).toContain(`<li data-key="limit">${t('computer.legend.limit')}</li>`);
    }
  });

  it('offers to free only a turn left behind, and only to who may write', () => {
    const html = body(read(turns));
    expect(html.split(t('computer.free'))).toHaveLength(2);
    expect(html).toContain(t('computer.freeNote'));
    const reader = testApp({
      session: { canWrite: false, canConfigure: false, canManageDevices: false },
    });
    const seen = body(read(turns), reader);
    expect(seen).toContain(t('computer.left'));
    expect(seen).not.toContain(t('computer.free'));
    // The mode is shown, and cannot be changed.
    const modes = seen.match(/<button[^>]*role="radio"[^>]*>/g) ?? [];
    expect(modes).toHaveLength(2);
    expect(modes.every((mode) => mode.includes('disabled'))).toBe(true);
  });

  it('breaks a curve where nothing was measured', () => {
    const at = (seconds: number, total: number | null) => ({
      at: AT - seconds * 1000,
      cpu: total === null ? null : { total, agents: 10, you: total - 10 },
      ram: null,
      gpu: null,
    });
    const series = [at(30, 40), at(25, 50), at(20, null), at(15, 60), at(10, 70)];
    const html = body(read(on({ series })));
    expect(html.match(/pc-line-agents/g)).toHaveLength(2);
  });

  it('says it is off, and where it is turned on, by where it is read', () => {
    const desk = body(read({ state: 'off' }));
    expect(desk).toContain(t('computer.offDesk'));
    expect(desk).toContain(t('computer.goSettings'));
    const phone = body(read({ state: 'off' }), testApp({ phone: true }));
    expect(phone).toContain(t('computer.offPhone'));
    expect(phone).not.toContain(t('computer.goSettings'));
  });

  it('says the file cannot be read instead of saying nobody waits', () => {
    const html = body(read({ state: 'unreadable' }));
    expect(html).toContain('turns.db');
    expect(html).not.toContain(t('computer.waitingNone'));
  });
});

describe('the switch in Configuración', () => {
  const draw = (r: ComputerRead) => renderIn(testApp(), createElement(TurnsSwitch, { read: r }));

  it('says what stands', () => {
    expect(draw(read({ state: 'off' }))).toContain('aria-checked="false"');
    expect(draw(read(on()))).toContain('aria-checked="true"');
  });

  it('cannot be tapped before it knows, or with the file unreadable', () => {
    expect(draw(read(undefined))).toContain('disabled=""');
    expect(draw(read({ state: 'unreadable' }))).toContain('disabled=""');
    expect(draw(read({ state: 'off' }))).not.toContain('disabled=""');
  });
});
