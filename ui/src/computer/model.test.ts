import { afterEach, describe, expect, it } from 'vitest';
import { setLanguage } from '../i18n/i18n.ts';
import { curveOf, dotsOf, sentenceOf, whyText } from './model.ts';

afterEach(() => setLanguage('en'));

const count = (dots: readonly string[]) => ({
  agents: dots.filter((dot) => dot === 'agents').length,
  rest: dots.filter((dot) => dot === 'rest').length,
  kept: dots.filter((dot) => dot === 'kept').length,
  free: dots.filter((dot) => dot === 'free').length,
});

describe('the dots', () => {
  it('counts what the rest already uses inside what is kept for the person', () => {
    // 16 dots: 9 of agents, 2 of the rest, and of the quarter kept (4) the 2 the rest does not use.
    expect(count(dotsOf({ total: 69, agents: 56, you: 13 }, 25))).toEqual({
      agents: 9,
      rest: 2,
      kept: 2,
      free: 3,
    });
  });

  it('lights none where there is no reading', () => {
    expect(count(dotsOf(null, 25))).toEqual({ agents: 0, rest: 0, kept: 0, free: 16 });
  });

  it('never draws more than 16, whatever is kept', () => {
    expect(count(dotsOf({ total: 94, agents: 94, you: 0 }, 25))).toEqual({
      agents: 15,
      rest: 0,
      kept: 1,
      free: 0,
    });
  });

  it('never says agents use nothing where they were not told apart', () => {
    expect(count(dotsOf({ total: 50, agents: null, you: null }, 0))).toMatchObject({
      agents: 0,
      rest: 8,
    });
  });
});

describe('the curve', () => {
  const at = (ms: number, total: number | null) => ({
    at: ms,
    cpu: total === null ? null : { total, agents: total - 10, you: 10 },
    ram: null,
    gpu: null,
  });

  it('breaks where nothing was measured, and never draws across the gap', () => {
    const series = [at(0, 40), at(5000, 50), at(60_000, null), at(300_000, 60), at(305_000, 70)];
    const curve = curveOf(series, 'cpu', 0, 600_000);
    expect(curve.map((part) => part.points.map((point) => point.total))).toEqual([
      [40, 50],
      [60, 70],
    ]);
    // Where the second part starts, on a width of 1000.
    expect(curve[1]?.points[0]?.x).toBe(500);
  });

  it('keeps a reading alone visible', () => {
    const [only] = curveOf([at(300_000, 40)], 'cpu', 0, 600_000);
    expect(only?.points).toHaveLength(2);
  });

  it('draws nothing of what was never read', () => {
    expect(curveOf([at(0, 40)], 'gpu', 0, 600_000)).toEqual([]);
  });
});

describe('the words', () => {
  it('says each resource in one sentence, and «sin lectura» rather than zero', () => {
    setLanguage('es');
    expect(sentenceOf('Procesador', { total: 69, agents: 56, you: 13 }, 25)).toBe(
      'Procesador: 69 % en uso, agentes 56 %, lo demás 13 %. Los turnos dejan libre 25 %.',
    );
    expect(sentenceOf('Memoria', null, 0)).toBe('Memoria: sin lectura.');
  });

  const waiting = {
    id: 2,
    project: 'tienda',
    label: 'build',
    cpu: 4,
    ram: 4,
    gpu: false,
    since: 0,
  };

  it('says why each one waits', () => {
    setLanguage('es');
    const said = (why: Parameters<typeof whyText>[0]['why'], over = {}) =>
      whyText({ ...waiting, why, ...over }, 'present', 'faro');
    // Otea knows who holds the card's turn, not whether it is using the card.
    expect(said('card')).toBe('espera la placa, que la tiene faro');
    expect(said('cpu', { needs: 4, has: 3 })).toBe('pide 4 núcleos: quedan 3 sin tocar lo tuyo');
    expect(said('cpu', { needs: 4, has: 1 })).toBe('pide 4 núcleos: queda 1 sin tocar lo tuyo');
    expect(said('ram', { needs: 4, has: 2.5 })).toBe('pide 4 GB: quedan 2,5 GB sin tocar lo tuyo');
    expect(whyText({ ...waiting, why: 'cpu', needs: 4, has: 3 }, 'all', null)).toBe(
      'pide 4 núcleos: quedan 3 libres',
    );
    expect(said('mode', { needs: 12, has: 8, unit: 'ram' })).toBe(
      'pide 12 GB y en este modo los turnos llegan hasta 8 GB: espera a que elijas «Usa todo»',
    );
    expect(said('kept')).toBe('se está guardando lugar para una tarea que espera hace más');
    // Going after one that asked first is no 10-minute rule, and other programs are no queue.
    expect(said('behind')).toBe('va después de una tarea que pidió antes');
    expect(said('ram_others', { needs: 16, has: 11 })).toBe(
      'pide 16 GB y ahora se pueden dar 11 GB: espera a que otros programas liberen memoria',
    );
    expect(said('cpu_others', { needs: 4, has: 1 })).toBe(
      'pide 4 núcleos y ahora se puede dar 1 núcleo: espera a que otros programas liberen el procesador',
    );
    expect(said(null)).toBe('sin decidir todavía');
    expect(whyText({ ...waiting, why: 'card' }, 'present', null)).toBe(
      'espera la placa, que la tiene otra tarea',
    );
    setLanguage('en');
    expect(said('card')).toBe('waits for the graphics card, which faro has');
  });
});
