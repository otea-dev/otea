// Where the work stands in each scene of the page, and what a scene's steps say about it. A scene is a stage with a
// few nodes in the margin beside it (above and below it when the stage leaves no room): one for each place the work
// stands as the scene plays, in the look the app gives it. The scene's own steps (what it announces as it plays) say
// which node is the work's; the page follows a node at a time, as Plegar.
import type { Holder, LookK } from './model.ts';

export type Stop = {
  id: string;
  holder: Holder;
  look: LookK;
  f: number; // where it stands along the stage's height, beside it (the first stands at the stage's top)
  below?: number; // when the stage is too close to the lanes, the nth node under it
  quiet?: boolean; // the page draws no node there: the scene's own picture has it
};
export type SceneSpec = {
  stops: Stop[];
  // the stop the work is at for each step the scene announces (a step that is not here leaves it where it was)
  steps: Record<string, number>;
};

const SPECS: Record<string, SceneSpec> = {
  // the talk demo is the conversation itself: its nodes and its light are the app's, in the thread (talk.ts). The page has
  // one stop there, drawn by no one, which is where the work waits for the next demo
  talk: {
    stops: [{ id: 'talk', holder: 'agents', look: 'working', f: 0, quiet: true }],
    steps: {},
  },
  // an agent works the task, hands it over (it comes to your lane), you send it back with a note (it goes to an
  // agent, round 2), the agent takes it again and hands it over, you approve it and it closes
  handoff: {
    stops: [
      { id: 'handoff', holder: 'agents', look: 'working', f: 0 },
      { id: 'h-you', holder: 'you', look: 'yours', f: 0.3, below: 0 },
      { id: 'h-back', holder: 'agents', look: 'working', f: 0.52, below: 1 },
      { id: 'h-you2', holder: 'you', look: 'yours', f: 0.72, below: 2 },
      { id: 'h-done', holder: 'closed', look: 'done', f: 0.92, below: 3 },
    ],
    steps: {
      working: 0,
      handed: 1,
      review: 1,
      'decide-1': 1,
      notes: 1,
      'decide-send': 1,
      sent: 2,
      claimed: 2,
      handed2: 3,
      'decide-2': 3,
      approved: 4,
    },
  },
  // the desk shows a code, the phone scans it and pairs, and from then on the phone is where you review and approve
  phone: {
    stops: [
      { id: 'phone', holder: 'you', look: 'yours', f: 0 },
      { id: 'p-phone', holder: 'you', look: 'yours', f: 0.45, below: 0 },
      { id: 'p-done', holder: 'closed', look: 'done', f: 0.9, below: 1 },
    ],
    steps: {
      qr: 0,
      camera: 1,
      'decide-pair': 1,
      paired: 1,
      'decide-open': 1,
      toca: 1,
      'decide-row': 1,
      review: 1,
      'decide-approve': 1,
      approved: 2,
    },
  },
};

export const sceneSpec = (id: string): SceneSpec | undefined => SPECS[id];
