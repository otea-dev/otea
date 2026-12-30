// The rules of a throwaway project for the checks of the page: the person's own, and what only the
// assistant's bound session may write through the command line, made here by the same functions.
//   OTEA_HOME=<throwaway home> node scripts/toast-check/seed-rules.mjs <project dir> <json>
import { openMachine } from '../../src/app/machine.ts';
import { openProject } from '../../src/app/project.ts';
import { takeReview } from '../../src/app/review-due.ts';
import { addAssistantRule, addRule, proposeRule } from '../../src/app/rules.ts';
import { answerReview } from '../../src/app/rules-review.ts';

const [dir, what] = process.argv.slice(2);
if (!process.env.OTEA_HOME) throw new Error('OTEA_HOME is needed: a throwaway home, never ~/.otea');
const project = openProject(dir);
const machine = openMachine();
const { agent, mine = [], added, proposed, clashes } = JSON.parse(what);
for (const rule of mine) addRule(project, machine, rule);
if (added) addAssistantRule(project, machine, { agent, ...added });
if (proposed) proposeRule(project, machine, { agent, ...proposed });
if (clashes) {
  takeReview(project);
  answerReview(project, { agent, clashes });
}
project.db.close();
machine.close();
