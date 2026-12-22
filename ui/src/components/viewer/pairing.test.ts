import { describe, expect, it } from 'vitest';
import type { Evidence } from '../../types.ts';
import { pairCaptures, stateOf, withChoice } from './pairing.ts';

let next = 1;
const file = (filename: string, o: Partial<Evidence> = {}): Evidence => ({
  id: next++,
  itemId: 'CAM-1',
  role: 'single',
  module: 'shots',
  kind: filename.endsWith('.png') ? 'image' : 'diff',
  filename,
  contentType: 'image/png',
  size: 1,
  sha256: `sha-${filename}-${next}`,
  caption: null,
  createdAt: '2026-12-02T10:00:00Z',
  actor: { kind: 'agent', name: 'kit' },
  channel: 'cli',
  ...o,
});

const names = (pairs: ReturnType<typeof pairCaptures>) =>
  pairs.map((p) => `${p.before?.filename ?? '-'}>${p.after?.filename ?? '-'}`);

describe('pairing the captures of two rounds', () => {
  it('pairs «antes» and «despues» with «antes2» and «despues2» (the number is no part of the case)', () => {
    const one = [
      file('antes.png', { role: 'before' }),
      file('despues.png', { role: 'after' }),
      file('cambios.diff'),
    ];
    const two = [
      file('notas.diff'),
      file('despues2.png', { role: 'after' }),
      file('antes2.png', { role: 'before' }),
    ];
    expect(names(pairCaptures(one, two))).toEqual([
      'despues.png>despues2.png',
      'antes.png>antes2.png',
    ]);
  });

  it('never takes a place for a file that is not a picture', () => {
    const pairs = pairCaptures([file('a.diff'), file('log.txt')], [file('a.diff'), file('b.png')]);
    expect(names(pairs)).toEqual(['->b.png']);
  });

  it('is not moved by the order the files come in', () => {
    const a = file('pagina.png');
    const b = file('movil-390.png');
    const c = file('escritorio-1440.png');
    const forward = pairCaptures(
      [a, b, c],
      [file('escritorio-1440-v2.png'), file('pagina-v2.png'), file('movil-390-v2.png')],
    );
    expect(names(forward)).toEqual([
      'escritorio-1440.png>escritorio-1440-v2.png',
      'pagina.png>pagina-v2.png',
      'movil-390.png>movil-390-v2.png',
    ]);
  });

  it('pairs the very same bytes first, whatever the file is called now', () => {
    const kept = file('cabecera.png', { sha256: 'same' });
    const other = file('pie.png');
    const pairs = pairCaptures([other, kept], [file('hero.png', { sha256: 'same' })]);
    expect(pairs[0]?.before).toBe(kept);
    expect(stateOf(pairs[0] ?? { how: 'none' })).toBe('same');
  });

  it('leaves a capture that nothing answers alone, on its side', () => {
    const pairs = pairCaptures(
      [file('viejo-gris.png')],
      [file('tarjeta-azul.png'), file('mapa.png')],
    );
    expect(names(pairs).sort()).toEqual(
      ['->mapa.png', '->tarjeta-azul.png', 'viejo-gris.png>-'].sort(),
    );
    expect(stateOf(pairs[0] ?? { how: 'none' })).toBe('new');
  });

  it('pairs the only two pictures whatever they are called', () => {
    const pairs = pairCaptures([file('uno.png')], [file('otra-cosa.png')]);
    expect(pairs[0]?.how).toBe('lone');
  });

  it('does not lay a phone shot over a desktop one', () => {
    const phone = file('home-390.png');
    const desktop = file('home-1440.png');
    const pairs = pairCaptures([phone, desktop], [file('home-1440-v2.png')]);
    expect(pairs[0]?.before).toBe(desktop);
  });

  it('pairs the before and the after of one round on the roles axis', () => {
    const pairs = pairCaptures(
      [file('antes.png', { role: 'before' }), file('antes-movil.png', { role: 'before' })],
      [file('despues-movil.png', { role: 'after' }), file('despues.png', { role: 'after' })],
      false,
    );
    expect(names(pairs)).toEqual(['antes-movil.png>despues-movil.png', 'antes.png>despues.png']);
  });

  it('keeps the person\u2019s choice and frees what it took', () => {
    const [a, b] = [file('ficha.png'), file('perfil.png')];
    const [a2, b2] = [file('ficha2.png'), file('perfil2.png')];
    const pairs = pairCaptures([a, b], [a2, b2]);
    expect(names(pairs)).toEqual(['ficha.png>ficha2.png', 'perfil.png>perfil2.png']);
    const swapped = withChoice(pairs, a2, b);
    expect(names(swapped)).toEqual(['perfil.png>ficha2.png', '->perfil2.png', 'ficha.png>-']);
    expect(swapped[0]?.how).toBe('chosen');
    expect(names(withChoice(pairs, a2, null))).toEqual([
      '->ficha2.png',
      'perfil.png>perfil2.png',
      'ficha.png>-',
    ]);
  });
});
