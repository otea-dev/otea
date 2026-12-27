// The scene of a drawing that is a sequence, a timeline or a comparison; a flow has none, and is
// arranged by layout.ts.

import type { Drawn } from '../model.ts';
import { compareScene } from './compare.ts';
import type { Scene } from './scene.ts';
import { sequenceScene } from './sequence.ts';
import { timelineScene } from './timeline.ts';

export function formScene(view: Drawn, narrow: boolean): Scene | undefined {
  if (view.form === 'sequence') return sequenceScene(view, narrow);
  if (view.form === 'timeline') return timelineScene(view, narrow);
  if (view.form === 'compare') return compareScene(view, narrow);
  return undefined;
}

// The boxes as the form draws them: on a phone a sequence's participants are narrow heads.
export const slimmed = (view: Drawn, narrow: boolean): Drawn =>
  narrow && view.form === 'sequence'
    ? { ...view, nodes: view.nodes.map((n) => ({ ...n, slim: true })) }
    : view;
