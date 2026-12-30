import { useEffect, useRef, useState } from 'react';
import {
  addRule,
  editRule,
  fetchRuleLog,
  fetchRules,
  fetchRulesReview,
  type LogComment,
  moveRule,
  Refused,
  type RuleList,
  type RulesView,
  type RuleUndo,
  type RuleView,
  type RuleWhereInput,
  type RuleWrite,
  removeRule,
  setRuleBatch,
  undoRule,
} from '../../api.ts';
import { useApp } from '../../app/context.tsx';
import { PageSection } from '../../components/PageSection.tsx';
import { SettingsSignIn } from '../../components/ProjectSettings.tsx';
import { useRemote } from '../../hooks.ts';
import { t } from '../../i18n/i18n.ts';
import { Button } from '../../kit/Button.tsx';
import { toast } from '../../kit/index.ts';
import { MenuItem } from '../../kit/pop/Menu.tsx';
import { Pop } from '../../kit/pop/Pop.tsx';
import { hablarHash, hashFor } from '../../selection.ts';
import { changedSince, type Editing, useRuleDrafts } from './drafts.ts';
import { ReviewLine } from './ReviewLine.tsx';
import { draftOf, RuleEditor } from './RuleEditor.tsx';
import { dayWords, onNoBoard, refusalWords, whereWords, writerWords } from './words.ts';

// «Reglas» (`#/rules`): what the person said once about how they like to work, in two lists, and the
// log of the comments they left on tasks. This computer's signed-in browser changes it; the phone
// and a browser without a session read it.

const failed = (error: unknown) => toast({ msg: refusalWords(error), fail: 'rules' });

// A move the two lists cannot join (the same rule, for other boards or topics) names no kind of
// refusal: said in the page's words.
const moveFailed = (error: unknown) =>
  toast({
    msg:
      error instanceof Refused && error.code === 'invalid_fields' && error.kind === undefined
        ? t('rules.move.scopes')
        : refusalWords(error),
    fail: 'rules',
  });

// Where each rule came from, as a link: the message in the conversation, or the item commented.
function Source({ rule, log }: { rule: RuleView; log: readonly LogComment[] }) {
  const [source] = rule.sources;
  if (!source) return null;
  if (!source.here) return <span>{t('rules.from.elsewhere')}</span>;
  if (source.ref.startsWith('m'))
    return (
      <a href={hablarHash({ turn: Number(source.ref.slice(1)) })}>{t('rules.from.message')}</a>
    );
  const comment = log.find((each) => each.ref === source.ref);
  return comment ? (
    <a href={hashFor(comment.item)}>{t('rules.from.comment', { item: comment.item })}</a>
  ) : null;
}

type ListProps = {
  list: RuleList;
  view: RulesView;
  log: readonly LogComment[];
  canEdit: boolean;
  changed: () => void;
  // The rule an address asks to light.
  lit?: string | undefined;
  // Whether the first line is what the guide lights (the page's; the tab's never is).
  guided?: boolean;
};

function Row({
  rule,
  view,
  log,
  canEdit,
  changed,
  first,
  lit,
  editing,
  setEditing,
  opened,
}: ListProps & {
  rule: RuleView;
  first: boolean;
  editing: Editing | undefined;
  setEditing: (editing: Editing | undefined) => void;
  // Whether its editor was opened by a press on this page.
  opened: { current: Set<string> };
}) {
  const app = useApp();
  const line = useRef<HTMLLIElement>(null);
  const isLit = lit === rule.ref;
  // Lit for a moment, and brought into sight.
  const [glow, setGlow] = useState(false);
  useEffect(() => {
    if (!isLit) return;
    setGlow(true);
    line.current?.scrollIntoView?.({ block: 'nearest' });
    const timer = setTimeout(() => setGlow(false), 2400);
    return () => clearTimeout(timer);
  }, [isLit]);
  const edit = () => {
    opened.current.add(rule.ref);
    setEditing({ opened: { text: rule.text, where: rule.where }, draft: draftOf(rule) });
  };
  const [busy, setBusy] = useState(false);
  const [menu, setMenu] = useState<HTMLElement | null>(null);

  // One write of this rule, told with what it did and the way back.
  const write = (
    run: () => Promise<RuleWrite>,
    told: string,
    done?: () => void,
    refused: (error: unknown) => void = failed,
  ) => {
    setBusy(true);
    run().then(
      ({ undo }) => {
        setBusy(false);
        done?.();
        changed();
        toast({ msg: told, undo: () => back(undo) });
      },
      (error: unknown) => {
        setBusy(false);
        refused(error);
      },
    );
  };
  const back = (undo: RuleUndo) => void undoRule(undo).then(changed, failed);

  if (editing && canEdit) {
    const moved = changedSince(editing.opened, rule);
    return (
      <li className="rl-rule">
        <RuleEditor
          draft={editing.draft}
          onDraft={(draft) => setEditing({ ...editing, draft })}
          focus={opened.current.has(rule.ref)}
          saveWords={moved ? t('rules.saveAnyway') : undefined}
          notice={
            moved ? (
              <p className="rl-notice warn-t" role="status">
                {t('rules.changedMeanwhile', {
                  text: rule.text,
                  where: whereWords(rule.where, view.boards),
                })}
              </p>
            ) : null
          }
          withBoards={rule.list === 'project'}
          boards={view.boards}
          busy={busy}
          onCancel={() => setEditing(undefined)}
          onSave={(text, where) =>
            // `was` is what the person is looking at: a newer one refuses the save.
            write(
              () =>
                editRule(rule.ref, {
                  text,
                  where,
                  was: { text: rule.text, where: rule.where },
                }),
              t('rules.done.edited'),
              () => setEditing(undefined),
              // Read again, and the editor says what there is now.
              (error) => {
                if (error instanceof Refused && error.kind === 'rule') changed();
                failed(error);
              },
            )
          }
        />
      </li>
    );
  }
  return (
    // The first rule of the page is what the guide lights.
    <li
      ref={line}
      className="rl-rule"
      data-lit={glow || undefined}
      {...(first ? { 'data-guide': 'rules' } : {})}
    >
      <p className="rl-text">{rule.text}</p>
      <p className="rl-meta">
        <span className={onNoBoard(rule.where) ? 'rl-where warn-t' : 'rl-where'}>
          {whereWords(rule.where, view.boards)}
        </span>
        {writerWords(rule, app.now).map((words) => (
          <span key={words}>{words}</span>
        ))}
        {rule.sources.length ? (
          <span>
            <Source rule={rule} log={log} />
          </span>
        ) : null}
      </p>
      {canEdit && onNoBoard(rule.where) ? (
        <button type="button" className="rl-fix" onClick={edit}>
          {t('rules.noBoard.change')}
        </button>
      ) : null}
      {canEdit ? (
        <>
          <button
            type="button"
            className="rl-more"
            aria-haspopup="menu"
            aria-expanded={menu !== null}
            aria-label={`${t('rules.menu')}: ${rule.text}`}
            onClick={(event) => setMenu(menu ? null : event.currentTarget)}
          >
            <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
              <path d="M3.5 8h.01M8 8h.01M12.5 8h.01" />
            </svg>
          </button>
          <Pop
            open={menu !== null}
            anchor={menu}
            place="below-right"
            label={t('rules.menu')}
            onClose={() => setMenu(null)}
          >
            <MenuItem onPick={edit}>{t('rules.edit')}</MenuItem>
            <MenuItem
              onPick={() =>
                write(
                  () => moveRule(rule.ref),
                  t(rule.list === 'project' ? 'rules.done.toGeneral' : 'rules.done.toProject'),
                  undefined,
                  moveFailed,
                )
              }
            >
              {t(rule.list === 'project' ? 'rules.toGeneral' : 'rules.toProject')}
            </MenuItem>
            <MenuItem onPick={() => write(() => removeRule(rule.ref), t('rules.done.removed'))}>
              {t('rules.delete')}
            </MenuItem>
          </Pop>
        </>
      ) : null}
    </li>
  );
}

export function RuleLines(props: ListProps) {
  const app = useApp();
  const { list, view, canEdit, changed, guided = false } = props;
  const rules = view[list];
  const { drafts, setAdd, setEdit } = useRuleDrafts(app.project?.id ?? '', list);
  // The editors a press opened here: only those take the focus.
  const opened = useRef(new Set<string>());
  const [busy, setBusy] = useState(false);
  const full = rules.length >= view.limit;
  const add = (text: string, where: RuleWhereInput, done: () => void) => {
    setBusy(true);
    addRule({ list, text, where }).then(
      () => {
        setBusy(false);
        done();
        changed();
      },
      (error: unknown) => {
        setBusy(false);
        failed(error);
      },
    );
  };
  // Changes to rules that left this list while they were being written.
  const gone = Object.entries(drafts.edit).filter(
    ([ref]) => !rules.some((rule) => rule.ref === ref),
  );
  return (
    <>
      {rules.length === 0 ? (
        drafts.add || gone.length ? null : (
          <p className="rl-empty">{t(`rules.${list}.empty`)}</p>
        )
      ) : (
        <ul className="rl-list">
          {rules.map((rule, at) => (
            <Row
              key={rule.ref}
              {...props}
              rule={rule}
              first={guided && at === 0 && (list === 'general' || view.general.length === 0)}
              editing={drafts.edit[rule.ref]}
              setEditing={(editing) => setEdit(rule.ref, editing)}
              opened={opened}
            />
          ))}
        </ul>
      )}
      {canEdit
        ? gone.map(([ref, editing]) => (
            <RuleEditor
              key={ref}
              draft={editing.draft}
              onDraft={(draft) => setEdit(ref, { ...editing, draft })}
              focus={false}
              saveWords={t('rules.saveNew')}
              notice={
                <p className="rl-notice warn-t" role="status">
                  {t('rules.goneMeanwhile')}
                </p>
              }
              withBoards={list === 'project'}
              boards={view.boards}
              busy={busy}
              onCancel={() => setEdit(ref, undefined)}
              onSave={(text, where) => add(text, where, () => setEdit(ref, undefined))}
            />
          ))
        : null}
      {!canEdit ? null : drafts.add ? (
        <RuleEditor
          draft={drafts.add}
          onDraft={setAdd}
          focus={opened.current.has('')}
          withBoards={list === 'project'}
          boards={view.boards}
          busy={busy}
          onSave={(text, where) => add(text, where, () => setAdd(undefined))}
          onCancel={() => setAdd(undefined)}
        />
      ) : full ? (
        <p className="rl-empty">{t('rules.full', { limit: view.limit })}</p>
      ) : (
        <Button
          size="sm"
          className="rl-add"
          onClick={() => {
            opened.current.add('');
            setAdd(draftOf());
          }}
        >
          {t('rules.add')}
        </Button>
      )}
    </>
  );
}

// How many comments the log shows before the rest is asked for.
const FIRST = 8;
const STEP = 20;

function Batch({
  batchAt,
  canEdit,
  changed,
}: {
  batchAt: number;
  canEdit: boolean;
  changed: () => void;
}) {
  const set = (next: number) => void setRuleBatch(next).then(changed, failed);
  return (
    <div className="rl-batch">
      <p>{canEdit ? t('rules.log.every') : t('rules.log.everyN', { count: batchAt })}</p>
      {canEdit ? (
        // biome-ignore lint/a11y/useSemanticElements: a fieldset keeps its own min width beside the number
        <div className="rl-stepper" role="group" aria-label={t('rules.log.batch')}>
          <button
            type="button"
            aria-label={t('rules.log.less')}
            disabled={batchAt <= 1}
            onClick={() => set(batchAt - 1)}
          >
            −
          </button>
          <output>{batchAt}</output>
          <button
            type="button"
            aria-label={t('rules.log.moreOne')}
            disabled={batchAt >= 100}
            onClick={() => set(batchAt + 1)}
          >
            +
          </button>
        </div>
      ) : null}
    </div>
  );
}

function Said({ comment }: { comment: LogComment }) {
  const app = useApp();
  const said = [
    comment.step,
    ...(comment.round > 1 ? [t('rules.log.round', { n: comment.round })] : []),
    t(`rules.log.kind.${comment.kind}`),
    ...(comment.file ? [t('rules.log.onFile', { file: comment.file })] : []),
    dayWords(comment.at, app.now),
  ];
  return (
    <li className="rl-said">
      <blockquote>{comment.text}</blockquote>
      <p className="rl-meta">
        <a href={hashFor(comment.item)}>
          <span className="id">{comment.item}</span> {comment.title}
        </a>
        {said.map((words) => (
          <span key={words}>{words}</span>
        ))}
      </p>
      <p className="rl-out" data-outcome={comment.outcome ?? 'none'}>
        {t(`rules.log.out.${comment.outcome ?? 'none'}`)}
      </p>
    </li>
  );
}

function Log({ log }: { log: readonly LogComment[] }) {
  const [shown, setShown] = useState(FIRST);
  if (log.length === 0) return <p className="rl-empty">{t('rules.log.empty')}</p>;
  const left = log.length - shown;
  return (
    <>
      <ul className="rl-list">
        {log.slice(0, shown).map((comment) => (
          <Said key={comment.ref} comment={comment} />
        ))}
      </ul>
      {left > 0 ? (
        <Button size="sm" className="rl-add" onClick={() => setShown(shown + STEP)}>
          {t('rules.log.more', { count: Math.min(left, STEP) })}
        </Button>
      ) : null}
    </>
  );
}

// What both places of the rules read, again after each write made here: the page and the tab.
export function useRules() {
  const app = useApp();
  const [writes, setWrites] = useState(0);
  const changed = () => setWrites((n) => n + 1);
  const version = app.version * 1000 + writes;
  const rules = useRemote(fetchRules, version, app.connection);
  const comments = useRemote(fetchRuleLog, version, app.connection);
  const review = useRemote(fetchRulesReview, version, app.connection);
  // The phone and a browser without a session read them.
  const canEdit = app.session.canConfigure && !app.phone;
  return { rules, comments, review, changed, canEdit };
}

export function RulesPage() {
  const app = useApp();
  const { rules, comments, review, changed, canEdit } = useRules();
  const atLog = app.route.view === 'rules' && app.route.log === true;
  const ready = rules.status === 'ready' && comments.status === 'ready';
  useEffect(() => {
    if (atLog && ready) document.getElementById('rules-log')?.scrollIntoView?.({ block: 'start' });
  }, [atLog, ready]);
  const head = (
    <header className="head" data-enter="head">
      <div className="kicker">
        <b>{t('rules.kicker')}</b>
        {/* On the phone the bar above already names the project. */}
        {app.project?.name && !app.phone ? <> &nbsp;·&nbsp; {app.project.name}</> : null}
      </div>
      <h1 className="display">{t('rules.title')}</h1>
      <p className="dek">{t('rules.dek')}</p>
    </header>
  );
  if (rules.status !== 'ready' || comments.status !== 'ready') {
    const failure =
      rules.status === 'failed'
        ? rules.message
        : comments.status === 'failed'
          ? comments.message
          : undefined;
    return (
      <div className="page pj-settings rules-page">
        {head}
        <p className={failure ? 'pane-message action-error' : 'pane-message t-small'}>
          {failure ?? t('common.loading')}
        </p>
      </div>
    );
  }
  const view = rules.value;
  const log = comments.value;
  const list = (name: RuleList) => (
    <PageSection name={t(`rules.${name}`)} sub={t(`rules.${name}.sub`)}>
      <RuleLines list={name} view={view} log={log} canEdit={canEdit} changed={changed} guided />
    </PageSection>
  );
  return (
    <div className="page pj-settings rules-page">
      {head}
      {app.phone ? (
        <p className="rl-note">{t('rules.onComputer')}</p>
      ) : (
        <SettingsSignIn canConfigure={app.session.canConfigure} canWrite={app.session.canWrite} />
      )}
      {review.status === 'ready' ? (
        <ReviewLine review={review.value} rules={view} changed={changed} />
      ) : null}
      <div className="pj-body" data-enter="fade">
        {list('general')}
        {list('project')}
        <PageSection id="rules-log" name={t('rules.log')} sub={t('rules.log.sub')}>
          <Batch batchAt={view.batchAt} canEdit={canEdit} changed={changed} />
          <Log log={log} />
        </PageSection>
      </div>
    </div>
  );
}
