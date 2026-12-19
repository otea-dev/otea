import { freeUnreadAnswers } from './answer-unread.ts';
import { openProject } from './project.ts';

// One look of the answers nobody read, as a process of its own: it opens the project, waits for the
// moment all the processes of a test agreed on, and looks once. Two of them at the same moment are
// two real processes looking at once (answer-unread-processes.test.ts); nothing ships this file.
const [folder, startAt] = process.argv.slice(2);
if (folder === undefined || startAt === undefined) throw new Error('a folder and a start time');
const project = openProject(folder);
while (Date.now() < Number(startAt)) {
  // Both processes leave this loop in the same millisecond.
}
freeUnreadAnswers(project);
project.db.close();
