import { useApp } from '../../app/context.tsx';
import { t } from '../../i18n/i18n.ts';
import { Seg } from '../../kit/Seg.tsx';
import { waitingCount, waitingRead } from '../../pending.ts';
import { everywhereCount } from '../../projects.ts';

export type Scope = 'here' | 'all';

// «Te toca» is one view of two scopes: this project (`#/`) and every project on this computer
// (`#/projects`), each with its number. Nothing with one project: there is nothing to switch to.
export function ScopeSwitch({ scope }: { scope: Scope }) {
  const app = useApp();
  if ((app.projects?.length ?? 0) < 2) return null;
  // No number before what waits is read: a zero would say nothing waits.
  const read = waitingRead(app);
  const here = waitingCount(app);
  const label = (name: string, count: number) => (
    <>
      {name} {read ? <span className="n">{count}</span> : null}
    </>
  );
  return (
    <div className="toca-scope" data-leaf="" data-guide="everywhere">
      <Seg<Scope>
        label={t('scope.label')}
        value={scope}
        onChange={(next) => app.go(next === 'all' ? { view: 'projects' } : { view: 'toca' })}
        options={[
          { value: 'here', label: label(t('scope.here'), here) },
          { value: 'all', label: label(t('scope.all'), everywhereCount(here, app.projects ?? [])) },
        ]}
      />
    </div>
  );
}
