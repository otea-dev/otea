// What a demo's node looks like as the demo plays. A demo has ONE node on the route, level with its title, held with it: it
// is the work of that demo, and as the work changes hands (the demo says which step it is at) the node crossfades to the
// lane and the look the app gives its new holder. Nothing travels between them.
import type { Holder, LookK } from './model.ts';

export type SceneLook = { holder: Holder; look: LookK };
export type SceneSpec = {
  looks: SceneLook[];
  // the look the work has at each step the demo announces (a step that is not here leaves it where it was)
  steps: Record<string, number>;
};

const AGENT: SceneLook = { holder: 'agents', look: 'working' };
const YOU: SceneLook = { holder: 'you', look: 'yours' };
const DONE: SceneLook = { holder: 'closed', look: 'done' };

const SPECS: Record<string, SceneSpec> = {
  // an agent works the task, hands it over (it comes to your lane), you send it back with a note (an agent has it again),
  // it comes back to you and you approve it: it closes
  handoff: {
    looks: [AGENT, YOU, DONE],
    steps: {
      working: 0,
      handed: 1,
      review: 1,
      'decide-1': 1,
      notes: 1,
      'decide-send': 1,
      sent: 0,
      claimed: 0,
      handed2: 1,
      'decide-2': 1,
      approved: 2,
    },
  },
  // the desk shows a code, the phone scans it and pairs, and from then on the phone is where you review and approve: yours,
  // until you approve it
  phone: { looks: [YOU, DONE], steps: { qr: 0, approved: 1 } },
};

export const sceneSpec = (id: string): SceneSpec | undefined => SPECS[id];
