// @vitest-environment happy-dom
import { createRef } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { drawnOf } from '../../../site/src/diagrams/playground/app/view.ts';
import { type Mounted, mount, settle } from '../test-dom.tsx';
import { type CanvasHandle, DiagramCanvas } from './DiagramCanvas.tsx';
import { outline } from './flor.fixture.ts';
import { arrange } from './layout.ts';
import { type Drawn, drawn } from './model.ts';

vi.mock('../motion/reduced.ts', () => ({ reduced: () => true }));

let page: Mounted | undefined;
afterEach(() => page?.unmount());

const none = () => {};
const no = new Map<never, never>();

// live.css gives the boxes marked `data-under` one size, whatever the length of their names: the short
// ones stood larger than the long ones beside them. The app and the website mark the same ones.
it.each<[string, () => Drawn]>([
  ['the app', () => drawn(outline, undefined, [], [])],
  ['the website', () => drawnOf(outline as unknown as Parameters<typeof drawnOf>[0])],
])('every idea that hangs from a chapter is marked, and no chapter, in %s', async (_, make) => {
  const view = make();
  page = mount(
    <DiagramCanvas
      ref={createRef<CanvasHandle>()}
      drawn={view}
      dressed={no}
      arrows={no}
      zoneHues={no}
      positions={arrange(view, {})}
      stage="1"
      selection={new Set()}
      pins={no}
      editable={false}
      movable={false}
      dimSame={false}
      renaming={undefined}
      inset={{ top: 0, right: 0, bottom: 0, left: 0 }}
      map={false}
      onSelect={none}
      onMove={none}
      onDropZone={none}
      onConnect={none}
      onRename={none}
      onRenamed={none}
      onAddBox={none}
      onZoom={none}
    />,
  );
  await settle();
  const names = (marked: string) =>
    [...(page as Mounted).root.querySelectorAll(`.dl-box${marked} .dl-title`)].map(
      (title) => title.textContent ?? '',
    );
  expect(names('[data-under]')).toHaveLength(39);
  expect(names('[data-under]').every((name) => name.startsWith('+'))).toBe(true);
  expect(names(':not([data-under])')).toHaveLength(13);
});
