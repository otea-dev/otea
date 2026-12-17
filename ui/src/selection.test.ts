import { describe, expect, it } from 'vitest';
import {
  boardHash,
  briefHash,
  hablarHash,
  hashFor,
  hashOf,
  idFromHash,
  modulesHash,
  type Route,
  routeFromHash,
  studioHash,
} from './selection.ts';

describe('selection', () => {
  it.each([
    ['#TASKS-2', 'TASKS-2'],
    ['#BUG%20REPORTS-1', 'BUG REPORTS-1'],
    ['#', undefined],
    ['', undefined],
  ])('reads %j as %j', (hash, id) => {
    expect(idFromHash(hash)).toBe(id);
  });

  it('ignores a malformed hash', () => {
    expect(idFromHash('#%E0%A4%A')).toBeUndefined();
  });

  it('writes an id as a hash', () => {
    expect(hashFor('TASKS-2')).toBe('#TASKS-2');
  });

  it.each([
    ['', { view: 'toca' }],
    ['#', { view: 'toca' }],
    ['#/', { view: 'toca' }],
    ['#TASKS-2', { view: 'toca', item: 'TASKS-2' }],
    ['#BUG%20REPORTS-1', { view: 'toca', item: 'BUG REPORTS-1' }],
    ['#/i/ERR-214', { view: 'toca', item: 'ERR-214' }],
    ['#/atasco', { view: 'atasco' }],
    ['#/atasco/i/ERR-9', { view: 'atasco', item: 'ERR-9' }],
    ['#/b/Errores', { view: 'board', board: 'Errores' }],
    ['#/b/Mis%20cosas', { view: 'board', board: 'Mis cosas' }],
    ['#/b/Errores/i/ERR-214', { view: 'board', board: 'Errores', item: 'ERR-214' }],
    ['#/b/', { view: 'toca' }],
    ['#/modules', { view: 'modules' }],
    ['#/modules/', { view: 'modules' }],
    ['#/modules/enum', { view: 'modules', name: 'enum' }],
    ['#/modules/my%20rating', { view: 'modules', name: 'my rating' }],
    ['#/modulesx', { view: 'toca' }],
    ['#/elsewhere', { view: 'toca' }],
    ['#/modules/%E0%A4%A', { view: 'modules' }],
    ['#/triage', { view: 'triage' }],
    ['#/projects', { view: 'projects' }],
    ['#/settings', { view: 'settings' }],
    ['#/performance', { view: 'performance' }],
    ['#/preferences', { view: 'preferences' }],
    ['#/preferences/x', { view: 'toca' }],
    ['#/projects/x', { view: 'toca' }],
    ['#/triagex', { view: 'toca' }],
    ['#/triage/x', { view: 'toca' }],
    ['#/triage/i/ERR-9', { view: 'triage', item: 'ERR-9' }],
    ['#/lan', { view: 'lan' }],
    ['#/settings/lan', { view: 'lan', over: 'settings' }],
    ['#/i/%E0%A4%A', { view: 'toca' }],
  ])('routes %j to %j', (hash, route) => {
    expect(routeFromHash(hash)).toEqual(route);
  });

  it.each([
    [{ view: 'toca' }, '#/'],
    [{ view: 'toca', item: 'ERR-214' }, '#/i/ERR-214'],
    [{ view: 'atasco' }, '#/atasco'],
    [{ view: 'atasco', item: 'ERR 9' }, '#/atasco/i/ERR%209'],
    [{ view: 'board', board: 'Errores' }, '#/b/Errores'],
    [{ view: 'board', board: 'Mis cosas', item: 'MC-1' }, '#/b/Mis%20cosas/i/MC-1'],
    [{ view: 'triage' }, '#/triage'],
    [{ view: 'triage', item: 'ERR-214' }, '#/triage/i/ERR-214'],
    [{ view: 'projects' }, '#/projects'],
    [{ view: 'settings' }, '#/settings'],
    [{ view: 'performance' }, '#/performance'],
    [{ view: 'preferences' }, '#/preferences'],
    [{ view: 'lan' }, '#/lan'],
    // TS-14: Emparejar un teléfono from Configuración opens over it, and Hecho goes back there.
    [{ view: 'lan', over: 'settings' }, '#/settings/lan'],
    [{ view: 'modules', name: 'enum' }, '#/modules/enum'],
    [{ view: 'brief', ids: ['A', 'B'] }, '#/brief/A,B'],
    [{ view: 'studio', page: { kind: 'boards' } }, '#/studio'],
    [{ view: 'studio', page: { kind: 'board', board: 'bk3j9x2q' } }, '#/studio/board/bk3j9x2q'],
  ] as [Route, string][])('writes %j as %j, and reads it back', (route, hash) => {
    expect(hashOf(route)).toBe(hash);
    expect(routeFromHash(hash)).toEqual(route);
  });

  it('opens an item only on the views that list items, and over Triage', () => {
    expect(hashOf({ view: 'settings', item: 'A' })).toBe('#/settings');
    expect(hashOf({ view: 'triage', item: 'A' })).toBe('#/triage/i/A');
  });

  it('writes a board as a hash', () => {
    expect(boardHash('Mis cosas')).toBe('#/b/Mis%20cosas');
  });

  it('writes a brief for its items as a hash, in their order', () => {
    expect(briefHash(['WORK-2', 'BUGS-1'])).toBe('#/brief/WORK-2,BUGS-1');
    expect(routeFromHash(briefHash(['A,1', 'B']))).toEqual({ view: 'brief', ids: ['A,1', 'B'] });
    expect(routeFromHash('#/brief')).toEqual({ view: 'brief', ids: [] });
  });

  it('writes the catalog and one module as a hash', () => {
    expect(modulesHash()).toBe('#/modules');
    expect(modulesHash('my rating')).toBe('#/modules/my%20rating');
    expect(routeFromHash(modulesHash('a/b'))).toEqual({ view: 'modules', name: 'a/b' });
  });

  it.each([
    ['#/studio', { kind: 'boards' }],
    ['#/studio/boards', { kind: 'boards' }],
    ['#/studio/board/bk3j9x2q', { kind: 'board', board: 'bk3j9x2q' }],
    ['#/studio/board/', { kind: 'boards' }],
    ['#/studio/preset/my-tasks', { kind: 'boards' }],
    ['#/studio/blueprint', { kind: 'boards' }],
    ['#/studio/elsewhere', { kind: 'boards' }],
  ])('routes %j to the Studio page %j', (hash, page) => {
    expect(routeFromHash(hash)).toEqual({ view: 'studio', page });
  });

  it('writes each Studio page as a hash it reads back', () => {
    const pages = [{ kind: 'boards' }, { kind: 'board', board: 'bk3j9x2q' }] as const;
    for (const page of pages)
      expect(routeFromHash(studioHash(page))).toEqual({ view: 'studio', page });
    expect(studioHash()).toBe('#/studio');
  });

  // Hablar opens at a turn (the number of the message that began it) or at a Bandeja note; the old
  // Temas address is no route any more, and an old topic's address opens the conversation itself.
  it('routes Hablar, at a turn or at a note, and writes them back', () => {
    expect(routeFromHash('#/hablar')).toEqual({ view: 'hablar' });
    expect(routeFromHash('#/hablar/12')).toEqual({ view: 'hablar', turn: 12 });
    expect(routeFromHash('#/hablar/TEM-3')).toEqual({ view: 'hablar' });
    expect(routeFromHash('#/hablar/B-3')).toEqual({ view: 'hablar', bandeja: 'B-3' });
    // An open topic is an address: it reloads, and the desk and the phone share it.
    expect(routeFromHash('#/hablar/t12')).toEqual({ view: 'hablar', topic: 't12' });
    expect(routeFromHash(hablarHash({ topic: 't12' }))).toEqual({ view: 'hablar', topic: 't12' });
    expect(routeFromHash('#/hablar/b-12')).toEqual({ view: 'hablar', bandeja: 'B-12' });
    expect(hablarHash({ bandeja: 'B-3' })).toBe('#/hablar/B-3');
    expect(hablarHash()).toBe('#/hablar');
    expect(hablarHash({ turn: 12 })).toBe('#/hablar/12');
    for (const route of [{ view: 'hablar' }, { view: 'hablar', turn: 12 }] as const)
      expect(routeFromHash(hashOf(route))).toEqual(route);
    expect(routeFromHash('#/topics')).toEqual({ view: 'toca' });
  });

  it('reads the old Customize pages as Te toca', () => {
    expect(routeFromHash('#/customize/A-1')).toEqual({ view: 'toca' });
    expect(routeFromHash('#/customize/preset/tasks')).toEqual({ view: 'toca' });
  });
});
