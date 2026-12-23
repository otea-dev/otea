// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it } from 'vitest';
import type { Evidence } from '../../../types.ts';
import { ViewBoundary } from './ViewBoundary.tsx';

const file = (id: number) => ({ id, filename: `f${id}.txt`, kind: 'text' }) as unknown as Evidence;
function Draw({ id }: { id: number }) {
  if (id === 2) throw new Error('cannot draw 2');
  return <p>file {id}</p>;
}

it('a file that throws as it takes the place of one that drew is contained, and the next one draws', async () => {
  const box = document.createElement('div');
  document.body.append(box);
  const outer: unknown[] = [];
  const root = createRoot(box, { onUncaughtError: (e) => outer.push(e), onCaughtError: () => {} });
  const show = (id: number) =>
    act(async () =>
      root.render(
        <ViewBoundary after={[file(id)]}>
          <Draw id={id} />
        </ViewBoundary>,
      ),
    );
  await show(1);
  expect(box.textContent).toContain('file 1');
  await show(2);
  expect(outer).toEqual([]);
  expect(box.textContent).toContain('f2.txt');
  await show(3);
  expect(box.textContent).toContain('file 3');
  await act(async () => root.unmount());
});
