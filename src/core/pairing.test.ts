import { describe, expect, it } from 'vitest';
import { marksOf, type PairFile, pairRounds } from './pairing.ts';

let next = 1;
function file(
  filename: string,
  sha: string,
  kind = 'image',
  role: PairFile['role'] = 'single',
): PairFile {
  return { id: next++, filename, sha256: sha.padEnd(8, '0'), kind, role, module: null };
}
const names = (pairs: ReturnType<typeof pairRounds>) =>
  pairs.map((p) => [p.before?.filename ?? null, p.after?.filename ?? null]);

describe('one pairing of a round with the round before', () => {
  it('pairs the same bytes whatever the name and the place', () => {
    const old = [file('home.png', 'aaa'), file('perfil.png', 'bbb')];
    const now = [file('inicio-final.png', 'bbb'), file('portada.png', 'aaa')];
    const pairs = pairRounds(old, now);
    expect(names(pairs)).toEqual([
      ['perfil.png', 'inicio-final.png'],
      ['home.png', 'portada.png'],
    ]);
    expect(pairs.every((p) => p.how === 'bytes')).toBe(true);
  });

  it('pairs a name that came again with another round mark, never by position', () => {
    // The person's own file stands first in the second round: nothing shifts.
    const old = [file('logo-2026-chico.png', 'a1'), file('ficha.png', 'b1')];
    const now = [
      file('referencia.png', 'z9'),
      file('ficha2.png', 'b2'),
      file('r2-logo-chico.png', 'a2'),
    ];
    expect(names(pairRounds(old, now))).toEqual([
      [null, 'referencia.png'],
      ['ficha.png', 'ficha2.png'],
      ['logo-2026-chico.png', 'r2-logo-chico.png'],
    ]);
  });

  it('never gives a file that is not a picture the slot of a picture', () => {
    const old = [file('cambios.png', 'a1', 'image'), file('cambios.diff', 'd1', 'diff')];
    const now = [file('cambios.diff', 'd2', 'diff'), file('cambios.png', 'a2', 'image')];
    expect(names(pairRounds(old, now))).toEqual([
      ['cambios.diff', 'cambios.diff'],
      ['cambios.png', 'cambios.png'],
    ]);
    // A lone picture and a lone log are not each other's, whatever the lone rule says.
    const lone = pairRounds([file('captura.png', 'a1')], [file('salida.log', 'l1', 'log')]);
    expect(names(lone)).toEqual([
      [null, 'salida.log'],
      ['captura.png', null],
    ]);
  });

  it('keeps the side and the viewport a capture was taken at', () => {
    const old = [
      file('movil-antes.png', 'a1', 'image', 'before'),
      file('escritorio-antes.png', 'a2', 'image', 'before'),
    ];
    const now = [
      file('escritorio-antes-v2.png', 'a4', 'image', 'before'),
      file('movil-antes-v2.png', 'a3', 'image', 'before'),
    ];
    expect(names(pairRounds(old, now))).toEqual([
      ['escritorio-antes.png', 'escritorio-antes-v2.png'],
      ['movil-antes.png', 'movil-antes-v2.png'],
    ]);
  });

  it('pairs the one left on each side of a kind, and leaves the rest alone', () => {
    const old = [file('actual.png', 'a1'), file('notas.md', 'n1', 'file')];
    const now = [file('propuesta.png', 'a2')];
    expect(names(pairRounds(old, now))).toEqual([
      ['actual.png', 'propuesta.png'],
      ['notas.md', null],
    ]);
  });

  it('counts the same bytes attached twice as one file that came back', () => {
    const old = [file('a.png', 'same')];
    const now = [file('a.png', 'same'), file('copia.png', 'same')];
    const marks = marksOf(old, now);
    expect([...marks.values()]).toEqual(['same', 'same']);
  });
});

describe('the marks of a round agree with the pairing', () => {
  it('says same for bytes that came back under another name, changed for a name with new bytes, new for the rest', () => {
    const old = [file('a.png', 'a1'), file('b.png', 'b1'), file('c.diff', 'c1', 'diff')];
    const now = [
      file('renombrado.png', 'a1'),
      file('b.png', 'b2'),
      file('c.diff', 'c2', 'diff'),
      file('nuevo.log', 'n1', 'log'),
    ];
    expect([...marksOf(old, now).values()]).toEqual(['same', 'changed', 'changed', 'new']);
  });

  it('marks nothing on a first round', () => {
    expect(marksOf([], [file('a.png', 'a1')]).size).toBe(0);
  });

  it('leaves out the files of a part judged blind', () => {
    const old = [file('a.png', 'a1')];
    const blind = { ...file('a.png', 'a2'), module: 'pick' };
    expect(marksOf(old, [blind], new Set(['pick'])).size).toBe(0);
  });
});
