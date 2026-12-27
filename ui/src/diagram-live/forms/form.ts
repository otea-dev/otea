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
