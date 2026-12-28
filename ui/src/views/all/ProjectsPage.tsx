import { useApp } from '../../app/context.tsx';
import { projectPage } from '../../base.ts';
import { t } from '../../i18n/i18n.ts';
import { Button } from '../../kit/Button.tsx';
import { Icon } from '../../kit/Icon.tsx';
import { AgentMark } from '../../kit/Marks.tsx';
import { addProject } from '../../projects/dialogs.ts';
import { agentsAcross, placeOf, projectHref, waitingIn, whereOf } from '../../projects.ts';
import { COMPUTER_HASH, hashOf, PROJECTS_HASH } from '../../selection.ts';
import type { ProjectOverview } from '../../types.ts';
import { dayLine } from '../toca/blocks.tsx';

// «Proyectos» (#/projects/list): each project on this computer, how it stands and who works there.

export function ProjectLine({ project }: { project: ProjectOverview }) {
  const where = whereOf(project);
  const unread = project.unavailable !== undefined;
  const waiting = waitingIn(project);
  const agents = unread ? [] : agentsAcross([project]);
  const toca = project.current ? hashOf({ view: 'toca' }) : projectPage(project.id, '#/');
  return (
    <li data-project={project.id}>
      <div className="all-pl">
        <h2>
          <a href={projectHref(project)}>{project.name}</a>
        </h2>
        {project.current ? <span className="st">{t('projects.openNow')}</span> : null}
        {where ? (
          <span className="gloss" data-tip={where}>
            {placeOf(where)}
          </span>
        ) : null}
      </div>
      <p className="all-state">
        {unread ? (
          t('projects.unavailable', { name: project.name, reason: project.unavailable ?? '' })
        ) : (
          <>
            {waiting > 0 ? (
              <a href={toca}>{t('shell.waitingThere', { count: waiting })}</a>
            ) : (
              <span>{t('shell.nothingThere')}</span>
            )}
            {project.withAgents > 0 ? (
              <span> · {t('all.list.withAgents', { count: project.withAgents })}</span>
            ) : null}
            {/* In no count, yet not nothing: its Te toca lists them apart. */}
            {project.strangers ? (
              <span>
                {' · '}
                <a href={toca}>{t('projects.strangers', { count: project.strangers })}</a>
              </span>
            ) : null}
          </>
        )}
      </p>
      {agents.length > 0 ? (
        <ul className="all-who">
          {agents.map((agent) => (
            <li key={agent.name} data-status={agent.status}>
              <AgentMark name={agent.name} decorative />
              <b>{agent.name}</b>
              <span className="st">
                {/* As the stuck row and the switcher say it: without news, nothing more. */}
                {agent.status === 'silent'
                  ? t('projects.agents.silent')
                  : t(`agent.status.${agent.status}`)}
              </span>
              {agent.holding > 0 ? (
                <span className="ct">{t('projects.agents.holding', { count: agent.holding })}</span>
              ) : null}
            </li>
          ))}
        </ul>
      ) : unread ? null : (
        <p className="all-nobody">{t('all.list.nobody')}</p>
      )}
    </li>
  );
}

export function ProjectsPage() {
  const app = useApp();
  const projects = app.projects ?? [];
  return (
    <div className="panel inbox all-list">
      <section className="listcol">
        <header className="head" data-enter="head">
          <div className="kicker" data-leaf="">
            <b>{t('projects.kicker')}</b> &nbsp;·&nbsp; {dayLine(app.now)}
          </div>
          <h1 className="display" data-leaf="">
            {t('all.list.title')}
          </h1>
          <p className="dek" data-leaf="">
            {t('all.list.dek')}
          </p>
          <div className="all-bar" data-leaf="">
            {projects.length > 1 ? (
              <a className="btn quiet sm" href={PROJECTS_HASH}>
                {t('rail.everywhere')}
              </a>
            ) : null}
            <a className="btn quiet sm" href={COMPUTER_HASH}>
              {t('computer.title')}
            </a>
            {app.phone ? null : (
              <Button size="sm" variant="quiet" onClick={() => void addProject()}>
                <Icon name="plus" />
                {t('prj.add')}
              </Button>
            )}
          </div>
        </header>
        <ul className="all-projects" data-leaf="">
          {projects.map((project) => (
            <ProjectLine key={project.id} project={project} />
          ))}
        </ul>
      </section>
      <aside className="agents" data-leaf="" />
    </div>
  );
}
