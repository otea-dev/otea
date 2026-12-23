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
      file('ficha-v2.png', 'b2'),
      file('r2-logo-chico.png', 'a2'),
    ];
    expect(names(pairRounds(old, now))).toEqual([
      [null, 'referencia.png'],
      ['ficha.png', 'ficha-v2.png'],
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

describe('what scoring rejects, the lone rule never pairs', () => {
  it('leaves the only picture of each side alone when their viewport, side or part differ', () => {
    const phone = file('movil.png', 'a1');
    const desk = file('escritorio.png', 'a2');
    expect(names(pairRounds([phone], [desk]))).toEqual([
      [null, 'escritorio.png'],
      ['movil.png', null],
    ]);
    const before = file('a.png', 'b1', 'image', 'before');
    const after = file('b.png', 'b2', 'image', 'after');
    expect(pairRounds([before], [after]).map((p) => p.how)).toEqual(['none', 'none']);
    const partA = { ...file('uno.png', 'c1'), module: 'eart' };
    const partB = { ...file('dos.png', 'c2'), module: 'eswamp' };
    expect(pairRounds([partA], [partB]).map((p) => p.how)).toEqual(['none', 'none']);
  });
});

describe('a number in a name is part of what the file is', () => {
  it('does not take pantalla-1 for pantalla-3', () => {
    const old = [file('pantalla-1.png', 'p1'), file('pantalla-2.png', 'p2')];
    const now = [file('pantalla-3.png', 'p3'), file('pantalla-4.png', 'p4')];
    expect(pairRounds(old, now).map((p) => p.how)).toEqual(['none', 'none', 'none', 'none']);
  });

  it('follows a numbered set that shifts: the bytes and the names say who is who', () => {
    const old = [
      file('pantalla-1.png', 'p1'),
      file('pantalla-2.png', 'p2'),
      file('pantalla-3.png', 'p3'),
    ];
    // A new first screen: the old ones are one number further on, and the third is gone.
    const now = [
      file('pantalla-1.png', 'p0'),
      file('pantalla-2.png', 'p1'),
      file('pantalla-3.png', 'p2'),
    ];
    expect(names(pairRounds(old, now))).toEqual([
      [null, 'pantalla-1.png'],
      ['pantalla-1.png', 'pantalla-2.png'],
      ['pantalla-2.png', 'pantalla-3.png'],
      ['pantalla-3.png', null],
    ]);
  });

  it('still takes the width of a viewport and a round mark for no part of the name', () => {
    expect(
      names(
        pairRounds(
          [file('home-390.png', 'a1'), file('perfil-390.png', 'b1')],
          [file('perfil-390-v2.png', 'b2'), file('home-390-v2.png', 'a2')],
        ),
      ),
    ).toEqual([
      ['perfil-390.png', 'perfil-390-v2.png'],
      ['home-390.png', 'home-390-v2.png'],
    ]);
  });
});

describe('the parts judged blind', () => {
  it('leave the old side out of every pairing, so nothing says which is old', () => {
    const oldBlind = { ...file('a.png', 'z1'), module: 'pick' };
    const oldPlain = file('ficha.png', 'f1');
    const newBlind = { ...file('a.png', 'z1'), module: 'pick' };
    const newPlain = file('ficha.png', 'f2');
    const marks = marksOf([oldBlind, oldPlain], [newBlind, newPlain], new Set(['pick']));
    expect(marks.has(newBlind.id)).toBe(false);
    expect(marks.get(newPlain.id)).toBe('changed');
    // A plain file never takes the blind one for its counterpart.
    const lone = marksOf([oldBlind], [newPlain], new Set(['pick']));
    expect(lone.get(newPlain.id)).toBe('new');
  });
});

// A diagram: its boxes as `id` or `id:words`, its arrows as `from>to`.
function drawn(filename: string, boxes: string, sha = filename, arrows = ''): PairFile {
  return {
    ...file(filename, sha, 'diagram'),
    module: 'emap',
    links: arrows === '' ? [] : arrows.split(' ').map((arrow) => arrow.replaceAll('>', '\t')),
    boxes: boxes.split(' ').map((said) => {
      const [id, words = id] = said.split(':');
      return `${id}\t${words}`;
    }),
  };
}

// The places a person gave the boxes go with a pair, so a false one is worse than none.
describe('a diagram under another name', () => {
  const orders = 'web app gw orders pay stock mail db cache bank';
  const paired = (old: PairFile[], now: PairFile[]) =>
    pairRounds(old, now).flatMap(({ before, after, how }) =>
      before && after ? [[before.filename, after.filename, how]] : [],
    );

  it('is the same one when it kept most of its boxes, whatever its format', () => {
    const now = drawn('orders.diagram.json', `${orders} queue`);
    expect(paired([drawn('flow.mmd', orders)], [now])).toEqual([
      ['flow.mmd', 'orders.diagram.json', 'boxes'],
    ]);
  });

  it('is not another diagram of the same system that shares some of them', () => {
    const view = drawn('deploy.mmd', 'web gw db cache cdn lb pool logs vault ci');
    expect(paired([drawn('orders.mmd', orders)], [view])).toEqual([]);
  });

  it('is neither part of one split in two, however unequal', () => {
    for (const cut of [5, 8]) {
      const all = orders.split(' ');
      const halves = [
        drawn('front.mmd', all.slice(0, cut).join(' ')),
        drawn('back.mmd', all.slice(cut).join(' ')),
      ];
      expect(paired([drawn('orders.mmd', orders)], halves)).toEqual([]);
    }
  });

  it('is none of two that are near each other', () => {
    const old = [
      drawn('now.mmd', orders),
      drawn('next.mmd', 'web app gw orders pay stock queue worker lake bi'),
    ];
    expect(paired(old, [drawn('orders-r2.mmd', orders)])).toEqual([]);
  });

  it('is not one whose ids say nothing and whose words are others', () => {
    const old = [drawn('a.mmd', 'A:Login B:Session C:User D:Token')];
    const now = [drawn('b.mmd', 'A:Invoice B:Ledger C:Bank D:Tax')];
    expect(paired(old, now)).toEqual([]);
  });

  // The person's places are kept by name: a name still handed in keeps its own earlier file.
  it('keeps each name its own file when two swapped what they hold', () => {
    const [one, two] = [orders, 'a b c d e'];
    const old = [drawn('a.mmd', one, 'one'), drawn('b.mmd', two, 'two')];
    for (const now of [
      [drawn('a.mmd', two, 'two'), drawn('b.mmd', one, 'one')],
      [drawn('a.mmd', `${two} f`), drawn('b.mmd', `${one} x`)],
    ])
      expect(paired(old, now)).toEqual([
        ['a.mmd', 'a.mmd', 'name'],
        ['b.mmd', 'b.mmd', 'name'],
      ]);
  });

  it('never gives a name that is still handed in to a second file', () => {
    // Two versions of one name in the round before: the other one is not free.
    const old = [drawn('orders.mmd', orders, 'v1'), drawn('orders.mmd', `${orders} q`, 'v2')];
    const now = [drawn('orders.mmd', orders, 'v3'), drawn('target.mmd', `${orders} q`, 'v4')];
    expect(paired(old, now)).toEqual([['orders.mmd', 'orders.mmd', 'name']]);
    // A copy of the earlier bytes kept beside the new version is no rename either.
    const copy = [drawn('orders.mmd', orders, 'v3'), drawn('as-it-was.mmd', `${orders} q`, 'v2')];
    expect(paired(old, copy)).toEqual([['orders.mmd', 'orders.mmd', 'name']]);
  });

  it('is not another view of the same boxes with other arrows', () => {
    const boxes = 'web app db mail';
    const current = drawn('current.mmd', boxes, 'c', 'web>app app>db app>mail');
    const target = drawn('target.mmd', boxes, 't', 'db>mail mail>web web>db');
    expect(paired([current], [target])).toEqual([]);
    const redrawn = drawn('flow.mmd', boxes, 'r', 'web>app app>db db>mail');
    expect(paired([current], [redrawn])).toEqual([['current.mmd', 'flow.mmd', 'boxes']]);
    // With arrows on one side only, the boxes say it.
    const bare = drawn('bare.mmd', boxes, 'b');
    expect(paired([current], [bare])).toEqual([['current.mmd', 'bare.mmd', 'boxes']]);
  });

  // A sequence diagram: Otea keeps the file and reads no boxes of it.
  it('leaves a name handed in again to its own file when the diagrams cannot be read', () => {
    const unread = (filename: string, sha: string) => file(filename, sha, 'diagram');
    const old = [unread('login-flow.mmd', 'v1'), unread('login-flow.mmd', 'v2')];
    const now = [unread('login-flow.mmd', 'v3'), unread('login-flow-errors.mmd', 'v4')];
    expect(paired(old, now)).toEqual([['login-flow.mmd', 'login-flow.mmd', 'name']]);
  });

  it('is never told by fewer than three boxes', () => {
    expect(paired([drawn('a.mmd', 'web db')], [drawn('b.mmd', 'web db')])).toEqual([]);
  });
});
