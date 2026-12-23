// Fills a project the way a long-used one looks, for scripts/measure/assistant-turn.mjs --size large:
// items on a board and a long conversation in which every message of the person was read and
// answered by the assistant. It runs in the project's folder with OTEA_HOME set, over the app's own
// functions (the source of the checkout given), because a few thousand commands would take longer
// than the measurement.
//   node scripts/measure/seed-project.mjs <checkout> <items> <messages>
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { assertOwnHome } from '../../test/own-home.ts';

assertOwnHome();
const [checkout, itemCount, messageCount] = process.argv.slice(2);
if (!checkout || !itemCount || !messageCount) {
  throw new Error('usage: seed-project.mjs <checkout> <items> <messages>');
}
const load = (file) => import(pathToFileURL(join(checkout, 'src', file)).href);
const { openProject } = await load('app/project.ts');
const { addCollection } = await load('app/collections.ts');
const { createItem } = await load('app/items.ts');
const { postPersonMessage, readAsAssistant, sayAsAssistant } = await load('app/conversation.ts');

const assistant = 'sol';
const project = openProject(process.cwd());
try {
  addCollection(project, { name: 'tasks' });
  for (let n = 1; n <= Number(itemCount); n++) {
    createItem(project, {
      collection: 'tasks',
      title: `Task ${n}: change the ${['header', 'footer', 'menu', 'form', 'list'][n % 5]}`,
      fields: { description: `What to change, for the ${n}th time.` },
      actor: { kind: 'agent', name: assistant },
    });
  }
  // Half of the messages are the person's, half the assistant's answers.
  for (let n = 1; n <= Math.floor(Number(messageCount) / 2); n++) {
    const { message } = postPersonMessage(project, {
      text: `Message ${n}: could you look at the task ${(n % Number(itemCount)) + 1} and tell me?`,
    });
    readAsAssistant(project, { agent: assistant, limit: 1 });
    sayAsAssistant(project, {
      agent: assistant,
      text: `Answer ${n}: it is done, the change is in the task ${(n % Number(itemCount)) + 1}.`,
      replyTo: message.id,
      topics: [],
      newTopics: [],
    });
  }
} finally {
  project.db.close();
}
