// The scene of a drawing that is a sequence, a timeline or a comparison; a flow has none, and is
// arranged by layout.ts.

import { boxHeight } from '../box-size.ts';
import type { Drawn, DrawnNode } from '../model.ts';
import { compareRows, compareScene } from './compare.ts';
import type { Scene } from './scene.ts';
import { sequenceScene } from './sequence.ts';
import { timelineScene } from './timeline.ts';

// `tight`: a comparison whose columns have no room for the rows' names beside them.
export function formScene(view: Drawn, narrow: boolean, tight = false): Scene | undefined {
  if (view.form === 'sequence') return sequenceScene(view, narrow);
  if (view.form === 'timeline') return timelineScene(view, narrow);
  if (view.form === 'compare') return compareScene(view, narrow, tight);
  return undefined;
}

// The boxes as the form draws them: their names and details whole (on a phone a sequence's
// participants are narrow heads), the participants of a sequence as tall as the tallest, and the
// cells of a comparison as tall as the tallest of their row. A flow keeps its boxes as they are.
export function formBoxes(view: Drawn, narrow: boolean): Drawn {
  if (!view.form) return view;
  const slim = narrow && view.form === 'sequence';
  const nodes = view.nodes.map((n) => ({ ...n, full: true, ...(slim ? { slim } : {}) }));
  const level = (row: readonly DrawnNode[]) => {
    const tall = Math.max(0, ...row.map(boxHeight));
    for (const n of row) n.tall = tall;
  };
  if (view.form === 'sequence') level(nodes);
  if (view.form === 'compare')
    for (const row of compareRows(nodes, view.zones).rows)
      level([...row.cells.values()].flatMap((cell) => (cell.length === 1 ? cell : [])));
  return { ...view, nodes };
}
