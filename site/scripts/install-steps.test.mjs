// The landing's install says what README «Start in 2 minutes» says: the desktop path has three steps, the last
// of them the otea command on macOS (without it the assistant cannot run `otea`), and the shared steps name the
// permissions to allow. These tests read the README as the source of truth, so a step that goes missing from the
// page, or a label the app renames, fails here.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { page } from '../src/page.ts';

const repo = (file) =>
  readFileSync(fileURLToPath(new URL(`../../${file}`, import.meta.url)), 'utf8');
const READMES = { es: repo('README.es.md'), en: repo('README.md') };
// the label of the menu entry, as the README and the desktop app write it
const MENU = { es: 'Instalar el comando otea', en: 'Install the otea command' };

for (const lang of ['es', 'en']) {
  test(`${lang}: the macOS step names the menu entry the README names`, () => {
    assert.ok(READMES[lang].includes(`**${MENU[lang]}**`), `the README says «${MENU[lang]}»`);
    const step = page[lang].appSteps.command;
    assert.ok(step.includes(MENU[lang]), `the page says «${MENU[lang]}»`);
    assert.match(step, /macOS/);
    assert.match(step, /`otea`/, 'and says why: so the agent can run otea');
  });

  test(`${lang}: the desktop path has download, open and publish a board, and the command`, () => {
    const steps = page[lang].appSteps;
    assert.deepEqual(Object.keys(steps), ['download', 'open', 'command']);
    assert.match(steps.open, lang === 'es' ? /publícalo/ : /publish it/);
  });

  test(`${lang}: the shared steps name the permissions an agent asks for`, () => {
    const then = page[lang].after.join(' ');
    for (const command of ['otea', 'git worktree add', 'git push']) {
      assert.ok(then.includes(`\`${command}\``), `${command}`);
    }
    assert.equal(page[lang].after.length, 3);
  });
}
