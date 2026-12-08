// The talk demo's part in the route. The conversation is its own: its two lanes are the page's (they come from above and
// run on at the same x), the nodes in the thread are the app's and its light is the app's, so the page puts no node there. Where
// the page takes part: the sentence that leaves the thread fills the pinned screen and comes back as three rows (wow.ts).
import type { Where } from './model.ts';
import { talk, tk } from './talk-state.ts';
import { wow, wowReconcile, wowSnap } from './wow.ts';

// what the scene tells the page (its steps, its state, and where the pressed control is)
export function onTalkMessage(d: { type?: string; step?: string; state?: string; where?: Where }) {
  if (d.type === 'step') {
    // it made three tasks: the sentence folds into three rows, and each flies to its chip in the thread
    if (d.step === 'replied' && wow.want >= 1) {
      wow.want = 4;
      wowReconcile();
    }
  } else if (d.type === 'state') {
    tk.held = d.state === 'paused';
    // a replay: what the sentence left on the screen goes away at once
    if (d.state === 'ready') wowSnap();
  } else if (d.type === 'decided' && d.where && d.where.w > 0 && talk) {
    wow.where = d.where;
    wow.want = Math.max(wow.want, 1);
    wowReconcile();
  }
}
