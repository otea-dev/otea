import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { landWorld } from './land-testing.ts';

// A computer whose git has no name and email (a CI runner, a new laptop). Where Otea signs a commit
// itself it never fails with git's own words: the merge it makes when the base moved is signed `otea`,
// whoever the person is; the commit of `handoff --commit` is the person's own identity of that
// repository, and without one the handoff says how to set it and hands nothing in.
describe('a computer whose git has no identity', () => {
  const w = landWorld();
  const config = join(tmpdir(), `otea-no-identity-${process.pid}.gitconfig`);
  const home = join(tmpdir(), `otea-no-identity-${process.pid}-home`);
  const saved: Record<string, string | undefined> = {};
  const set = (name: string, value: string | undefined) => {
    saved[name] = process.env[name];
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  };
  beforeAll(() => {
    // A git with no identity on every system: an empty home, no global or system configuration, nothing
    // in the environment that names a person, and nothing it may work out by itself. Its words are in
    // another language where the computer has one (a Mac's git spoke Spanish): Otea never reads them.
    mkdirSync(home, { recursive: true });
    writeFileSync(config, '[user]\n\tuseConfigOnly = true\n');
    set('GIT_CONFIG_GLOBAL', config);
    set('GIT_CONFIG_NOSYSTEM', '1');
    set('HOME', home);
    set('USERPROFILE', home);
    set('XDG_CONFIG_HOME', home);
    for (const name of [
      'EMAIL',
      'GIT_AUTHOR_NAME',
      'GIT_AUTHOR_EMAIL',
      'GIT_COMMITTER_NAME',
      'GIT_COMMITTER_EMAIL',
    ])
      set(name, undefined);
    set('LANGUAGE', 'es_ES.UTF-8');
    set('LC_ALL', 'es_ES.UTF-8');
  });
  afterAll(() => {
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    rmSync(config, { force: true });
    rmSync(home, { recursive: true, force: true });
  });

  it('the merge Otea makes when main moved is signed otea, and the landing goes through', async () => {
    const id = await w.handedIn(1, 'Make it two', { 'shared.txt': 'two\n' });
    // The person's repository has no identity now.
    w.git('config', '--unset', 'user.name');
    w.git('config', '--unset', 'user.email');
    expect(readFileSync(join(w.repo.dir, '.git', 'config'), 'utf8')).not.toMatch(/\[user\]/);
    const moved = w.moveRemote({ 'other.txt': 'changed elsewhere\n' });
    await w.approve(id);
    expect(w.done(id), JSON.stringify(w.view(id))).toBe(true);
    const landed = w.remoteMain();
    expect(landed).not.toBe(moved);
    expect(w.onRemote('log', '-1', '--format=%an <%ae>', landed)).toBe('otea <otea@localhost>');
    expect(w.onRemote('show', `${landed}:shared.txt`)).toBe('two');
    expect(w.onRemote('show', `${landed}:other.txt`)).toBe('changed elsewhere');
  }, 240_000);

  it('a handoff that commits says plainly that git has no name and email, hands nothing in, and goes on once they are set', async () => {
    const id = 'CAM-1';
    const ok = async (...argv: string[]) => {
      const done = await w.otea(...argv);
      expect(done.code, `${argv.join(' ')}: ${done.out}${done.err}`).toBe(0);
    };
    await ok(
      'create',
      '--collection',
      'Cambios',
      '--title',
      'Make it two',
      '--field',
      'Qué quiero=two',
    );
    await ok('claim', id);
    await ok('update', id, '--field', 'Cómo lo valido=existe', '--field', 'Clase de cambio=Otro');
    await ok('handoff', id);
    await ok('next', '--collection', 'Cambios', '--claim', '--copy');
    w.git('config', '--unset', 'user.name');
    w.git('config', '--unset', 'user.email');
    writeFileSync(join(w.treeOf(id), 'shared.txt'), 'two\n');
    const agent = w.asAgent(id);
    const refused = await agent('handoff', id, '--commit', '--push', '--note', 'two');
    expect(refused.code).not.toBe(0);
    const said = `${refused.out}${refused.err}`;
    expect(said).toContain('git has no name and email to sign the commit with');
    expect(said).toContain('git config user.name');
    expect(said).not.toMatch(/Author identity unknown|Please tell me who you are/);
    // Nothing was handed in, and the work is still in the copy.
    expect(w.git('-C', w.treeOf(id), 'status', '--porcelain')).toContain('shared.txt');
    w.git('config', 'user.name', 't');
    w.git('config', 'user.email', 't@t');
    const again = await agent('handoff', id, '--commit', '--push', '--note', 'two');
    expect(again.code, `${again.out}${again.err}`).toBe(0);
  }, 240_000);
});
