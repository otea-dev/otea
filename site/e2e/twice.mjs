// A check of what moves, frame by frame, on a machine that is shared: a stall of the machine shows as a fault of one frame, in
// one run. A fault of the page is there every time. So a failure counts when it comes twice: the first is written in the test's
// output, and the second fails it.
import { AssertionError } from 'node:assert';

export async function twice(t, run) {
  try {
    await run();
  } catch (e) {
    if (!(e instanceof AssertionError)) throw e;
    t.diagnostic(`failed once, run again: ${e.message.split('\n').slice(0, 14).join('\n')}`);
    await run();
  }
}
