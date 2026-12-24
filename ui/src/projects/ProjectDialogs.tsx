import { useEffect, useId, useRef, useState } from 'react';
import { useApp } from '../app/context.tsx';
import { projectPage } from '../base.ts';
import { t, tx, useLanguage } from '../i18n/i18n.ts';
import { dropProjects } from '../kept-device.ts';
import { Button } from '../kit/Button.tsx';
import { Dialog } from '../kit/pop/Dialog.tsx';
import { toast } from '../kit/pop/toast.tsx';
import { sizeLabel } from '../projects.ts';
import {
  type Added,
  addProject,
  checkFolder,
  deleteProject,
  type Facts,
  type FolderCheck,
  purgeKept,
  type RemovalView,
  readRemoval,
} from './api.ts';
import { closeDialog, desktopProjects, useDialog } from './dialogs.ts';
import { markProjectGone } from './gone.ts';

// The windows about projects: add one, delete the one this page is on, delete a kept one now. Each is
// the app's own Dialog (focus held inside, Escape closes, the focus back where it was).
export function ProjectDialogs() {
  const open = useDialog();
  return (
    <>
      <AddDialog open={open?.kind === 'add'} />
      <DeleteDialog open={open?.kind === 'delete'} />
      <PurgeDialog
        open={open?.kind === 'purge'}
        target={
          open?.kind === 'purge'
            ? { id: open.id, name: open.name, both: open.both === true }
            : undefined
        }
      />
    </>
  );
}

const reason = (error: unknown) => (error instanceof Error ? error.message : String(error));

// What the checked folder says, in words. `null`: nothing to say yet.
function verdictOf(check: FolderCheck): string {
  switch (check.state) {
    case 'invalid':
      return check.reason === 'empty' ? '' : t(`prj.add.invalid.${check.reason}`);
    case 'missing':
    case 'not_folder':
    case 'unwritable':
    case 'network':
    case 'slow':
      return t(`prj.add.${check.state}`);
    case 'local':
      return t('prj.add.local', { root: check.root });
    case 'has_project':
    case 'inside_project':
      return t(`prj.add.${check.state}`, { name: check.name, root: check.root });
    case 'new':
      return t('prj.add.new', { name: check.name });
  }
}

// Whether the desk may offer to make something for what the folder checked as.
const settled = (check: FolderCheck | undefined): check is FolderCheck => check !== undefined;

// Adding in the browser: there is no system chooser for a path, so a box for it, checked by the
// server as it is typed (it only says what the answer needs: nothing is listed), and the project is
// made only when the person says so, after seeing where it would go.
function AddDialog({ open }: { open: boolean }) {
  useLanguage();
  const [path, setPath] = useState('');
  const [check, setCheck] = useState<FolderCheck>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  // The person tapped «Mirarla» for a folder on the network: only then is it looked at.
  const [network, setNetwork] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const field = useId();
  const verdict = useId();

  useEffect(() => {
    if (!open) return;
    setPath('');
    setNetwork(false);
    setCheck(undefined);
    setError(undefined);
    const at = setTimeout(() => input.current?.focus(), 120);
    return () => clearTimeout(at);
  }, [open]);

  // Looks at the typed folder a moment after the last key, never for an empty box.
  useEffect(() => {
    if (!open) return;
    const typed = path.trim();
    if (typed === '') {
      setCheck(undefined);
      return;
    }
    let current = true;
    setCheck(undefined);
    const at = setTimeout(() => {
      checkFolder(typed, network).then(
        (found) => current && setCheck(found),
        (failure: unknown) => current && setError(reason(failure)),
      );
    }, 320);
    return () => {
      current = false;
      clearTimeout(at);
    };
  }, [open, path, network]);

  const go = (made: Added) => window.location.assign(projectPage(made.id));
  const make = (here: boolean) => {
    setBusy(true);
    setError(undefined);
    addProject(path.trim(), here, network).then(go, (failure: unknown) => {
      setBusy(false);
      setError(t('prj.add.failed', { why: reason(failure) }));
    });
  };

  const primary =
    check?.state === 'new'
      ? { label: t('prj.add.create'), run: () => make(false) }
      : check?.state === 'has_project' || check?.state === 'inside_project'
        ? {
            label: t('prj.add.open', { name: check.name }),
            run: () => window.location.assign(projectPage(check.id)),
          }
        : undefined;
  const typed = path.trim() !== '';
  const quiet = check?.state === 'invalid' && check.reason === 'empty';

  return (
    <Dialog
      open={open}
      label={t('prj.add.title')}
      onClose={closeDialog}
      size="md"
      className="sh-dlg prj-dlg"
    >
      <h4 data-i="">{t('prj.add.title')}</h4>
      <p className="lede" data-i="">
        {t('prj.add.lede')}
      </p>
      <div data-i="">
        <label className="flab" htmlFor={field}>
          {t('prj.add.label')}
        </label>
        <input
          ref={input}
          id={field}
          className="tx prj-path"
          value={path}
          placeholder={t('prj.add.placeholder')}
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          aria-describedby={verdict}
          onChange={(event) => {
            setNetwork(false);
            setPath(event.target.value);
          }}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' || !primary || busy) return;
            event.preventDefault();
            primary.run();
          }}
        />
      </div>
      <div className="prj-verdict" id={verdict} aria-live="polite" data-i="">
        {typed && !settled(check) && !error ? (
          <p className="fhint">{t('prj.add.checking')}</p>
        ) : null}
        {settled(check) && !quiet ? <p className="prj-says">{verdictOf(check)}</p> : null}
        {check?.state === 'new' ? (
          <p className="fhint">
            {check.inRepo
              ? t('prj.add.newInRepo', { root: check.root })
              : check.git
                ? null
                : t('prj.add.newPlain')}{' '}
            {t('prj.add.writes')}
          </p>
        ) : null}
        {error ? (
          <p className="prj-says prj-warn" role="alert">
            {error}
          </p>
        ) : null}
      </div>
      {check?.state === 'network' ? (
        <div className="prj-second" data-i="">
          <Button variant="quiet" onClick={() => setNetwork(true)}>
            {t('prj.add.lookNetwork')}
          </Button>
        </div>
      ) : null}
      {check?.state === 'inside_project' ? (
        <div className="prj-second" data-i="">
          <Button variant="text" disabled={busy} onClick={() => make(true)}>
            {t('prj.add.separate')}
          </Button>
        </div>
      ) : null}
      <p className="fhint prj-cmd" data-i="">
        {t('prj.add.command')} <code className="pj-code">otea init</code>
      </p>
      <div className="dbtns" data-i="">
        <Button variant="quiet" onClick={closeDialog}>
          {t('prj.add.cancel')}
        </Button>
        <Button variant="primary" disabled={!primary || busy} onClick={primary?.run}>
          {primary?.label ?? t('prj.add.create')}
        </Button>
      </div>
    </Dialog>
  );
}

// What the project holds, each number read by the server from the project itself. What is zero is
// left out, what could not be read says so, and with nothing at all it says that in a line.
export function factRows(facts: Facts): string[] {
  const rows: string[] = [];
  const unknown = (
    what: 'items' | 'messages' | 'notes' | 'files' | 'boards' | 'agents' | 'phones',
  ) => rows.push(t('prj.del.unknown', { what: t(`prj.del.what.${what}`) }));
  if (facts.items === null) unknown('items');
  else if (facts.items > 0) {
    const open = facts.open === null ? '' : ` (${t('prj.del.openItems', { count: facts.open })})`;
    rows.push(`${t('prj.del.items', { count: facts.items })}${open}`);
  }
  if (facts.messages === null) unknown('messages');
  else if (facts.messages > 0) rows.push(t('prj.del.messages', { count: facts.messages }));
  if (facts.notes === null) unknown('notes');
  else if (facts.notes > 0) rows.push(t('prj.del.notes', { count: facts.notes }));
  if (facts.files === null || facts.bytes === null) unknown('files');
  else if (facts.files > 0) {
    rows.push(t('prj.del.files', { count: facts.files, size: sizeLabel(facts.bytes) }));
  }
  if (facts.boards === null) unknown('boards');
  else if (facts.boards > 0) rows.push(t('prj.del.boards', { count: facts.boards }));
  if (facts.agents === null) unknown('agents');
  else if (facts.agents.length > 0) {
    rows.push(t('prj.del.agentsNow', { names: facts.agents.map(({ name }) => name).join(', ') }));
  }
  if (facts.phones === null) unknown('phones');
  else if (facts.phones > 0) rows.push(t('prj.del.phones', { count: facts.phones }));
  return rows.length > 0 ? rows : [t('prj.del.nothing')];
}

export function FactList({ facts }: { facts: Facts }) {
  return (
    <ul className="prj-facts">
      {factRows(facts).map((row) => (
        <li key={row}>{row}</li>
      ))}
    </ul>
  );
}

// What deleting leaves alone, said before it is done.
function Stays({ facts }: { facts: Facts }) {
  const command = <code className="pj-code">otea hook remove --git</code>;
  return (
    <ul className="prj-stays">
      <li>{t('prj.del.staysRepo')}</li>
      <li>{t('prj.del.staysOthers')}</li>
      {facts.hooks.length > 0 ? (
        <li>
          {tx('prj.del.staysHooks', {
            folders: <span className="prj-dim">{facts.hooks.join(', ')}</span>,
            command,
          })}
        </li>
      ) : null}
    </ul>
  );
}

type Way = 'keep' | 'now';

// Deleting the project the page is on, in two ways, the safe one first. For good asks for its name;
// agents at work ask for one more tap. Done, the page says it is gone and offers to bring it back.
function DeleteDialog({ open }: { open: boolean }) {
  useLanguage();
  const app = useApp();
  const [view, setView] = useState<RemovalView>();
  const [way, setWay] = useState<Way>('keep');
  const [typed, setTyped] = useState('');
  const [agentsOk, setAgentsOk] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const name = app.project?.name ?? '';
  const group = useId();
  const nameField = useId();

  useEffect(() => {
    if (!open) return;
    setView(undefined);
    setWay('keep');
    setTyped('');
    setAgentsOk(false);
    setBusy(false);
    setError(undefined);
    let current = true;
    readRemoval().then(
      (read) => current && setView(read),
      (failure: unknown) => current && setError(reason(failure)),
    );
    return () => {
      current = false;
    };
  }, [open]);

  const facts = view?.canDelete ? view.facts : undefined;
  const older = view?.canDelete ? (view.olderCopy ?? null) : null;
  const atWork = (facts?.agents?.length ?? 0) > 0;
  const ready =
    facts !== undefined &&
    (way === 'keep' || (typed.trim() === name && older === null)) &&
    (!atWork || agentsOk);

  const run = () => {
    if (!ready || busy || !view?.canDelete) return;
    setBusy(true);
    setError(undefined);
    deleteProject({
      mode: way,
      ...(way === 'now' ? { name: typed.trim() } : {}),
      ...(atWork ? { withAgents: true } : {}),
    }).then(
      (removed) => {
        // The desktop app forgets the folders it remembered of it, and the browser its drafts.
        void desktopProjects()?.forgetFolders(removed.paths);
        closeDialog();
        markProjectGone({
          id: view.id,
          name: view.name,
          next: removed.next,
          status: removed.status,
          held: removed.held,
          nothingKept: removed.nothingKept === true,
          conflict: removed.conflict,
        });
      },
      (failure: unknown) => {
        setBusy(false);
        setError(t('prj.del.failed', { why: reason(failure) }));
      },
    );
  };

  return (
    <Dialog
      open={open}
      label={t('prj.del.title', { name })}
      onClose={closeDialog}
      size="md"
      className="sh-dlg prj-dlg"
    >
      <h4 data-i="">{t('prj.del.title', { name })}</h4>
      {view && !view.canDelete ? (
        <p className="lede" data-i="">
          {tx('prj.del.local', {
            command: <code className="pj-code">otea migrate --to common</code>,
          })}
        </p>
      ) : !facts ? (
        <p className="lede" data-i="" aria-live="polite">
          {error ?? t('prj.del.reading')}
        </p>
      ) : (
        <>
          <div data-i="">
            <div className="prj-kicker">{t('prj.del.holds')}</div>
            <FactList facts={facts} />
            <div className="prj-kicker">{t('prj.del.stays')}</div>
            <Stays facts={facts} />
          </div>
          {older !== null ? (
            <p className="prj-says prj-warn" data-i="">
              {t('prj.del.older', { trash: older })}
            </p>
          ) : null}
          <fieldset className="prj-ways" data-i="" aria-label={t('prj.del.title', { name })}>
            {(['keep', 'now'] as const).map((each) => (
              <label key={each} className="prj-way" data-on={way === each ? '' : undefined}>
                <input
                  type="radio"
                  name={group}
                  checked={way === each}
                  onChange={() => setWay(each)}
                />
                <span>
                  <b>{t(`prj.del.${each}`)}</b>
                  <span className="prj-dim">
                    {each === 'keep' ? t('prj.del.keepText') : t('prj.del.nowText')}
                  </span>
                </span>
              </label>
            ))}
          </fieldset>
          {way === 'now' ? (
            <div data-i="">
              <label className="flab" htmlFor={nameField}>
                {t('prj.del.type', { name })}
              </label>
              <input
                id={nameField}
                className="tx"
                value={typed}
                placeholder={name}
                autoComplete="off"
                spellCheck={false}
                onChange={(event) => setTyped(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key !== 'Enter') return;
                  event.preventDefault();
                  run();
                }}
              />
            </div>
          ) : null}
          {atWork ? (
            <div className="prj-agents" data-i="">
              <p>
                <b>
                  {t('prj.del.agents', {
                    count: facts.agents?.length ?? 0,
                    names: (facts.agents ?? []).map((agent) => agent.name).join(', '),
                  })}
                </b>{' '}
                {t('prj.del.agentsText')}
              </p>
              <label className="prj-check">
                <input
                  type="checkbox"
                  checked={agentsOk}
                  onChange={(event) => setAgentsOk(event.target.checked)}
                />
                <span>{t('prj.del.agentsOk')}</span>
              </label>
            </div>
          ) : null}
        </>
      )}
      <p className="bsp-dwarn" aria-live="polite" role={error ? 'alert' : undefined}>
        {facts ? error : undefined}
      </p>
      <div className="dbtns" data-i="">
        <Button variant="quiet" onClick={closeDialog}>
          {t('prj.del.cancel')}
        </Button>
        {facts ? (
          <Button
            variant={way === 'now' ? 'danger' : 'primary'}
            disabled={!ready || busy}
            onClick={run}
          >
            {way === 'now' ? t('prj.del.doNow') : t('prj.del.doKeep')}
          </Button>
        ) : null}
      </div>
    </Dialog>
  );
}

// «Borrar ahora» on a project that is kept: for good, and its name typed.
function PurgeDialog({
  open,
  target,
}: {
  open: boolean;
  target: { id: string; name: string; both: boolean } | undefined;
}) {
  useLanguage();
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const field = useId();
  const name = target?.name ?? '';

  useEffect(() => {
    if (open) {
      setTyped('');
      setBusy(false);
      setError(undefined);
    }
  }, [open]);

  const run = () => {
    if (!target || busy || typed.trim() !== name) return;
    setBusy(true);
    purgeKept(target.id, typed.trim()).then(
      (done) => {
        void dropProjects(new Set([target.id]));
        closeDialog();
        window.dispatchEvent(new Event('otea:kept-changed'));
        // Its folder is held: it is deleted, and its folder goes when the holder lets go; the list says so.
        if (done.status === 'finishing') toast({ msg: t('prj.kept.purgeFinishing') });
      },
      (failure: unknown) => {
        setBusy(false);
        setError(t('prj.del.failed', { why: reason(failure) }));
      },
    );
  };

  return (
    <Dialog
      open={open}
      label={t('prj.kept.purgeTitle', { name })}
      onClose={closeDialog}
      size="sm"
      className="sh-dlg prj-dlg"
    >
      <h4 data-i="">{t('prj.kept.purgeTitle', { name })}</h4>
      <p className="lede" data-i="">
        {target?.both ? t('prj.kept.purgeBoth') : t('prj.kept.purgeText')}
      </p>
      <div data-i="">
        <label className="flab" htmlFor={field}>
          {t('prj.del.type', { name })}
        </label>
        <input
          id={field}
          className="tx"
          value={typed}
          placeholder={name}
          autoComplete="off"
          spellCheck={false}
          onChange={(event) => setTyped(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== 'Enter') return;
            event.preventDefault();
            run();
          }}
        />
      </div>
      <p className="bsp-dwarn" aria-live="polite" role={error ? 'alert' : undefined}>
        {error}
      </p>
      <div className="dbtns" data-i="">
        <Button variant="quiet" onClick={closeDialog}>
          {t('prj.del.cancel')}
        </Button>
        <Button variant="danger" disabled={busy || typed.trim() !== name} onClick={run}>
          {t('prj.del.doNow')}
        </Button>
      </div>
    </Dialog>
  );
}
