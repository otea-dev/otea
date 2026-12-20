// A real desk over a throwaway Otea home, with one item in review that has a picture and a diff, for the
// checks of the send-back (sendback-check.mjs). Prints one JSON line, { link, page, id, pid }, and serves
// until its input ends (or it is killed by that pid). Nothing of the person's own ~/.otea or port 4400 is
// touched: the home is a folder under the system temp dir and the port is the one asked (default 4990).
//
//   node scripts/toast-check/sendback-desk.mjs [--lang es|en] [--port 4990]
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { ASSISTANT, BOARDS, startStory, TASK, WORKERS } from '../../site/scripts/capture-lib.mjs';

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : fallback;
};
const lang = opt('lang', 'es');
const port = Number(opt('port', '4990'));
const items = Number(opt('items', '1'));

const story = await startStory(lang, { port, name: 'tienda-web' });
const { otea } = story;
const s = TASK[lang];
const worker = WORKERS.tasks;
try {
  await otea(['board', 'add', BOARDS[lang].tasks, '--template', 'tasks']);
  const desk = await story.serve();
  await otea(
    [
      'profile',
      '--role',
      'assistant',
      '--model',
      'claude-opus-5-5',
      '--effort',
      'high',
      '--harness',
      'claude-code',
    ],
    ASSISTANT[lang],
  );
  await otea(
    ['profile', '--model', 'claude-opus-5-5', '--effort', 'high', '--harness', 'claude-code'],
    worker,
  );
  // A picture the person can leave a comment on, and a diff.
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 640, height: 420 } });
  await page.setContent(
    '<body style="margin:0;font:28px Georgia;background:#f2e8cf"><h1 style="margin:40px">Metodologia</h1><p style="margin:40px;width:420px">Tarot como idioma: se aprende con unas pocas piezas y se afina con la practica.</p></body>',
  );
  await page.screenshot({ path: join(story.base, 'pic.png') });
  await browser.close();
  writeFileSync(
    join(story.base, 'one.diff'),
    'diff --git a/src/a.ts b/src/a.ts\nindex 1..2 100644\n--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1,2 +1,3 @@\n keep\n+added\n keep2\n',
  );
  // `--items N`: N items, each in review with its own title («… 1», «… 2»), made one after the other.
  const ids = [];
  for (let n = 1; n <= items; n++) {
    const title = items > 1 ? `${s.title} ${n}` : s.title;
    await otea(
      [
        'create',
        '--collection',
        BOARDS[lang].tasks,
        '--title',
        title,
        '--field',
        `${s.wantField}=${s.want}`,
      ],
      ASSISTANT[lang],
    );
    const id = s.id.replace(/\d+$/, String(n));
    await otea(['next', '--collection', BOARDS[lang].tasks, '--claim'], worker);
    await otea(['attach', id, join(story.base, 'pic.png'), '--caption', 'pagina'], worker);
    await otea(['attach', id, join(story.base, 'one.diff')], worker);
    await otea(['update', id, '--field', `${s.did}=${s.did1}`], worker);
    await otea(['handoff', id, '--note', s.note1], worker);
    ids.push({ id, title });
  }
  process.stdout.write(
    `${JSON.stringify({ link: desk.link, page: desk.page('#/'), ids, base: story.base })}\n`,
  );
  const stop = async () => {
    desk.stop();
    await story.clean();
    process.exit(0);
  };
  process.on('SIGTERM', stop);
  // `--hold` keeps it up for a run with no input of its own (stopped by its pid); otherwise its input ends it.
  if (args.includes('--hold')) setInterval(() => {}, 60_000);
  else {
    process.stdin.on('end', stop);
    process.stdin.resume();
  }
} catch (e) {
  console.error(e);
  await story.clean();
  process.exit(1);
}
