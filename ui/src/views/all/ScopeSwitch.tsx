import { type ReactNode, useLayoutEffect, useRef } from 'react';
import { useApp } from '../../app/context.tsx';
import { t } from '../../i18n/i18n.ts';
import { Seg } from '../../kit/Seg.tsx';
import { waitingCount, waitingRead } from '../../pending.ts';
import { everywhereCount } from '../../projects.ts';

export type Scope = 'here' | 'all';

// The scope the person just chose with the switch: the view it opens draws a new one, which takes
// the focus the old one had. Unset when the address changed by itself.
let chosen: Scope | null = null;

// «Te toca» is one view of two scopes: this project (`#/`) and every project on this computer
// (`#/projects`), each with its number. It stands under the title and its line, so the title is in
// one place whatever the scope. No switch with one project: there is nothing to switch to.
// `aside`: the scope's own control, at the far end of the same row.
export function ScopeSwitch({ scope, aside }: { scope: Scope; aside?: ReactNode }) {
  const app = useApp();
  const many = (app.projects?.length ?? 0) > 1;
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (chosen !== scope) return;
    chosen = null;
    box.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus();
  }, [scope]);
  if (!many && !aside) return null;
  // No number before what waits is read: a zero would say nothing waits.
  const read = waitingRead(app);
  const here = waitingCount(app);
  const label = (name: string, count: number) => (
    <>
      {name} {read ? <span className="n">{count}</span> : null}
    </>
  );
  return (
    <div className="toca-bar" data-leaf="">
      {many ? (
        <div ref={box} className="toca-scope" data-guide="everywhere">
          <Seg<Scope>
            label={t('scope.label')}
            value={scope}
            onChange={(next) => {
              if (next !== scope) chosen = next;
              app.go(next === 'all' ? { view: 'projects' } : { view: 'toca' });
            }}
            options={[
              { value: 'here', label: label(t('scope.here'), here) },
              {
                value: 'all',
                label: label(t('scope.all'), everywhereCount(here, app.projects ?? [])),
              },
            ]}
          />
        </div>
      ) : null}
      {aside}
    </div>
  );
}
