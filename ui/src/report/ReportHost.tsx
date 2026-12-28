import { type DragEvent, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { ReportData } from '../../../src/app/report-data.ts';
import {
  REPORT_KINDS,
  REPORT_LIMITS,
  REPORT_PLATFORMS,
  type ReportKind,
  type ReportPicture,
  type ReportPlatform,
} from '../../../src/core/reports.ts';
import { useApp } from '../app/context.tsx';
import { MarkEditor } from '../components/mark/MarkEditor.tsx';
import { t } from '../i18n/i18n.ts';
import { Button } from '../kit/Button.tsx';
import { Icon } from '../kit/Icon.tsx';
import { Checkbox, Chevron } from '../kit/Marks.tsx';
import { Dialog } from '../kit/pop/Dialog.tsx';
import { canShare } from './capture.ts';
import {
  addPictures,
  captureShared,
  close,
  cover,
  discard,
  type Flow,
  leaveMine,
  mark,
  originOf,
  type Picture,
  type Problem,
  readData,
  removePicture,
  resume,
  setAttach,
  setKind,
  setPlatform,
  setText,
  showMine,
  submit,
  toPictures,
  toWrite,
  useFlow,
  useMine,
  useReports,
  withoutPictures,
} from './flow.ts';
import { Mine } from './Mine.tsx';
import { numberedUpTo, pictureUrl } from './pictures.ts';
import { dataSaid, placeSaid, platformSaid } from './said.ts';

// The window of «Enviar comentario»: the pictures, then everything that is sent as it will be
// sent, then what came of it. Its state is flow.ts's, so closing it loses nothing.

const KIND_LABEL = {
  bug: 'report.kind.bug',
  suggestion: 'report.kind.suggestion',
  question: 'report.kind.question',
  comment: 'report.kind.comment',
} as const;
const KIND_ASKS = {
  bug: 'report.text.bug',
  suggestion: 'report.text.suggestion',
  question: 'report.text.question',
  comment: 'report.text.comment',
} as const;

const waitText = (seconds: number): string =>
  seconds < 90
    ? t('report.wait.seconds', { n: seconds })
    : seconds < 5400
      ? t('report.wait.minutes', { n: Math.ceil(seconds / 60) })
      : t('report.wait.hours', { n: Math.ceil(seconds / 3600) });

const PICTURE = { picture: 'failed', three: 'three' } as const;

function problemText(problem: Problem): string {
  if (problem.of === 'tab') return t('report.capture.tab');
  if (problem.of !== 'send')
    return t(
      problem.of === 'capture' ? 'report.capture.failed' : `report.picture.${PICTURE[problem.of]}`,
    );
  return [
    t(`report.fail.${problem.outcome}`),
    problem.retryAfter ? waitText(problem.retryAfter) : '',
    t(problem.kept ? 'report.kept.saved' : 'report.kept.page'),
  ]
    .filter(Boolean)
    .join(' ');
}

const imageFiles = (list: FileList | null | undefined): File[] =>
  [...(list ?? [])].filter((file) => file.type.startsWith('image/'));

// The notes of a picture's marks go as words under it: said here as they will be.
function Notes({ made }: { made: ReportPicture }) {
  if (!made.marks?.length) return null;
  return (
    <ol className="rep-notes">
      {made.marks.map((note) => (
        <li key={note.number}>
          <i>{note.number}</i>
          <span>{note.text}</span>
        </li>
      ))}
    </ol>
  );
}

function Pictures({
  flow,
  phone,
  onEdit,
  onPick,
}: {
  flow: Flow;
  phone: boolean;
  onEdit: (key: string) => void;
  onPick: (replace: boolean) => void;
}) {
  const [over, setOver] = useState(false);
  const share = !phone && canShare();
  const count = flow.pictures.length;
  const room = count < REPORT_LIMITS.pictures;
  const drop = (event: DragEvent) => {
    event.preventDefault();
    setOver(false);
    void addPictures(imageFiles(event.dataTransfer.files));
  };
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: a drop is a shortcut, the buttons do the same
    <div
      className="rep-pictures"
      data-over={over || undefined}
      onDragOver={(event) => {
        event.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={drop}
    >
      {count === 0 ? (
        <div className="rep-empty">
          <Icon name="image" />
          <p>{t(phone ? 'report.pick.none' : 'report.pick.drop')}</p>
          <div className="rep-row">
            {share ? (
              <Button variant="primary" onClick={() => void captureShared()}>
                {t('report.capture')}
              </Button>
            ) : null}
            <Button variant={share ? 'quiet' : 'primary'} onClick={() => onPick(false)}>
              {t(phone ? 'report.attach' : 'report.choose')}
            </Button>
          </div>
          <small>{t('report.pick.hint')}</small>
        </div>
      ) : (
        <>
          <ul className="rep-grid" data-count={count}>
            {flow.pictures.map((picture, i) => (
              <li key={picture.key}>
                <Thumb
                  picture={picture}
                  made={flow.ready?.[i]}
                  n={i + 1}
                  onEdit={() => onEdit(picture.key)}
                />
                <div className="rep-row">
                  {picture.made ? null : (
                    <Button variant="quiet" size="sm" onClick={() => onEdit(picture.key)}>
                      <Icon name="pen" />
                      {t('report.markCover')}
                    </Button>
                  )}
                  <button
                    type="button"
                    className="btn text sm rep-remove"
                    aria-label={t('report.remove', { n: i + 1 })}
                    onClick={() => removePicture(picture.key)}
                  >
                    <Icon name="close" />
                  </button>
                </div>
              </li>
            ))}
          </ul>
          <div className="rep-row rep-more">
            {count === 1 ? (
              <Button variant="text" size="sm" onClick={() => onPick(true)}>
                {t('report.replace')}
              </Button>
            ) : null}
            {room ? (
              <Button variant="text" size="sm" onClick={() => onPick(false)}>
                <Icon name="plus" />
                {t('report.add')}
              </Button>
            ) : null}
            {share && room ? (
              <Button variant="text" size="sm" onClick={() => void captureShared()}>
                <Icon name="image" />
                {t('report.capture')}
              </Button>
            ) : null}
          </div>
        </>
      )}
    </div>
  );
}

function Thumb({
  picture,
  made,
  n,
  onEdit,
}: {
  picture: Picture;
  made: ReportPicture | undefined;
  n: number;
  onEdit: () => void;
}) {
  if (!made)
    return (
      <span className="rep-shot rep-waiting" role="status">
        {t('report.preparing')}
      </span>
    );
  const image = <img src={pictureUrl(made)} alt={t('report.picture', { n })} />;
  return picture.made ? (
    <span className="rep-shot">{image}</span>
  ) : (
    // The button under it does the same, named: this one is for a pointer on the picture.
    <button type="button" className="rep-shot" tabIndex={-1} aria-hidden="true" onClick={onEdit}>
      {image}
    </button>
  );
}

const DATA_LINES = ['version', 'system', 'window', 'page'] as const;

function Data({ data }: { data: ReportData }) {
  return (
    <dl className="rep-data">
      {DATA_LINES.map((key) =>
        data[key] ? (
          <div key={key}>
            <dt>{t(`report.data.${key}`)}</dt>
            <dd>{dataSaid(key, data[key])}</dd>
          </div>
        ) : null,
      )}
      <div>
        <dt>{t('report.data.errors')}</dt>
        <dd>
          {data.errors.length === 0
            ? t('report.data.none')
            : data.errors.map((line, i) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: the same line can happen twice
                <span key={i}>{line}</span>
              ))}
        </dd>
      </div>
    </dl>
  );
}

const originSaid = ({ from, platform }: NonNullable<ReturnType<typeof originOf>>) =>
  platform ? `${placeSaid(from)}, ${platformSaid(platform)}` : placeSaid(from);

function Write({
  flow,
  name,
  origin,
}: {
  flow: Flow;
  name: string | undefined;
  origin: ReturnType<typeof originOf>;
}) {
  const id = useId();
  const bug = flow.kind === 'bug';
  const attach = flow.attach;
  // The pictures stand small, so the data under them is in sight before «Enviar»; a tap shows one
  // whole where it is.
  const [whole, setWhole] = useState<string>();
  useEffect(() => {
    if (bug && attach && flow.data === undefined) void readData();
  }, [bug, attach, flow.data]);
  return (
    <div className="rep-write">
      <label className="rep-label" htmlFor={`${id}-kind`}>
        {t('report.kind')}
      </label>
      <span className="rep-select">
        <select
          id={`${id}-kind`}
          value={flow.kind}
          // While it is being sent nothing changes: what arrives is what is on the screen.
          disabled={flow.sending}
          onChange={(event) => setKind(event.target.value as ReportKind)}
        >
          {REPORT_KINDS.map((kind) => (
            <option key={kind} value={kind}>
              {t(KIND_LABEL[kind])}
            </option>
          ))}
        </select>
        <Chevron />
      </span>
      <label className="rep-label" htmlFor={`${id}-text`}>
        {t('report.text')}
      </label>
      <textarea
        id={`${id}-text`}
        rows={4}
        maxLength={REPORT_LIMITS.text}
        placeholder={t(KIND_ASKS[flow.kind])}
        value={flow.text}
        // Read only, not disabled, so the focus stays where the person left it.
        readOnly={flow.sending}
        onChange={(event) => setText(event.target.value)}
      />
      <span className="rep-label">{t('report.pictures')}</span>
      {flow.pictures.length === 0 ? (
        <p className="rep-none">{t('report.pictures.none')}</p>
      ) : (
        <ul className="rep-sending" data-count={flow.pictures.length}>
          {flow.pictures.map((picture, i) => {
            const made = flow.ready?.[i];
            return (
              <li key={picture.key} data-whole={whole === picture.key || undefined}>
                {made ? (
                  <>
                    <button
                      type="button"
                      className="rep-small"
                      aria-expanded={whole === picture.key}
                      aria-label={t(
                        whole === picture.key ? 'report.picture.less' : 'report.picture.all',
                        { n: i + 1 },
                      )}
                      onClick={() => setWhole(whole === picture.key ? undefined : picture.key)}
                    >
                      <img src={pictureUrl(made)} alt={t('report.picture', { n: i + 1 })} />
                    </button>
                    <Notes made={made} />
                  </>
                ) : (
                  <span className="rep-waiting" role="status">
                    {t('report.preparing')}
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {bug ? (
        <div className="rep-internal">
          {/* biome-ignore lint/a11y/noLabelWithoutControl: Checkbox is the input inside it */}
          <label className="rep-check">
            <Checkbox checked={attach} onChange={setAttach} disabled={flow.sending} />
            <span>{t('report.data')}</span>
          </label>
          {!attach ? null : typeof flow.data === 'object' ? (
            <Data data={flow.data} />
          ) : (
            <p className="rep-none" role="status">
              {t(flow.data === 'failed' ? 'report.data.failed' : 'report.data.reading')}
            </p>
          )}
        </div>
      ) : null}
      {origin?.asks ? (
        <>
          <label className="rep-label" htmlFor={`${id}-platform`}>
            {t('report.platform')}
          </label>
          <span className="rep-select">
            <select
              id={`${id}-platform`}
              value={flow.picked ?? ''}
              disabled={flow.sending}
              onChange={(event) =>
                setPlatform((event.target.value || undefined) as ReportPlatform | undefined)
              }
            >
              <option value="">{t('report.platform.none')}</option>
              {REPORT_PLATFORMS.map((platform) => (
                <option key={platform} value={platform}>
                  {platformSaid(platform)}
                </option>
              ))}
            </select>
            <Chevron />
          </span>
        </>
      ) : null}
      {name ? (
        <p className="rep-as">
          {t('report.as', { name })}
          {origin ? ` ${t('report.from', { from: originSaid(origin) })}` : null}
        </p>
      ) : null}
    </div>
  );
}

function Sent({ n }: { n: number }) {
  return (
    <div className="rep-sent" role="status">
      <svg viewBox="0 0 48 48" aria-hidden="true">
        <circle cx="24" cy="24" r="21" pathLength="1" />
        <path d="M15 24.5 L21.5 31 L33.5 18" pathLength="1" />
      </svg>
      <p>{t('report.sent', { n })}</p>
    </div>
  );
}

const HEADINGS = {
  kept: 'report.kept.title',
  pictures: 'report.send',
  write: 'report.write.title',
  sent: 'report.send',
  mine: 'report.mine',
} as const;

export function ReportHost() {
  const app = useApp();
  return <ReportWindow version={app.version} phone={app.phone} />;
}

// Told what it needs, not reading the app's state: the page that failed (crash.tsx) has none.
export function ReportWindow({ version, phone }: { version: number; phone: boolean }) {
  const flow = useFlow();
  const state = useReports(version);
  const mine = useMine();
  const some = mine !== undefined && 'reports' in mine && mine.reports.length > 0;
  // The last one shown stays drawn while the window leaves.
  const last = useRef(flow);
  if (flow.open) last.current = flow;
  const shown = last.current;
  const [editing, setEditing] = useState<string | null>(null);
  const files = useRef<HTMLInputElement>(null);
  const replacing = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const pick = (replace: boolean) => {
    replacing.current = replace;
    files.current?.click();
  };

  // A step that takes the focused button away leaves the focus on the new step's heading.
  const step = shown.step;
  const was = useRef(step);
  useLayoutEffect(() => {
    if (was.current === step) return;
    was.current = step;
    const box = heading.current?.closest('[role="dialog"]');
    if (flow.open && box && !box.contains(document.activeElement)) heading.current?.focus();
  }, [step, flow.open]);

  const pasting = flow.open && flow.step === 'pictures' && editing === null;
  useEffect(() => {
    if (!pasting) return;
    const paste = (event: ClipboardEvent) => {
      const found = imageFiles(event.clipboardData?.files);
      if (found.length === 0) return;
      event.preventDefault();
      void addPictures(found);
    };
    document.addEventListener('paste', paste);
    return () => document.removeEventListener('paste', paste);
  }, [pasting]);

  const drafts = shown.pictures.flatMap((p) => (p.made ? [] : [p.draft]));
  const covers = new Map(shown.pictures.flatMap((p) => (p.made ? [] : [[p.key, p.covers]])));
  const made = shown.pictures.flatMap((p) => (p.made ? [p.made] : []));
  const ready =
    shown.ready !== undefined &&
    shown.text.trim() !== '' &&
    !(shown.kind === 'bug' && shown.attach && shown.data === 'reading') &&
    !shown.sending;
  const name = state?.available && state.invited ? state.name : undefined;

  return (
    <>
      <Dialog
        open={flow.open}
        label={t(HEADINGS[step])}
        onClose={() => void close()}
        size="md"
        className={editing ? 'rep-dialog rep-under' : 'rep-dialog'}
      >
        <div className="rep">
          <header className="rep-head">
            <h2 ref={heading} tabIndex={-1}>
              {t(HEADINGS[step])}
            </h2>
            <button
              type="button"
              className="btn quiet icon sm rep-x"
              aria-label={t('common.close')}
              onClick={() => void close()}
            >
              <Icon name="close" />
            </button>
          </header>
          <div className="rep-body" key={step}>
            {step === 'kept' ? (
              <div className="rep-kept">
                {shown.text ? <blockquote>{shown.text}</blockquote> : null}
                {shown.ready?.length ? (
                  <ul className="rep-sending" data-count={shown.ready.length}>
                    {shown.ready.map((each, i) => (
                      <li key={shown.pictures[i]?.key}>
                        <img src={pictureUrl(each)} alt={t('report.picture', { n: i + 1 })} />
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>
            ) : step === 'pictures' ? (
              <Pictures flow={shown} phone={phone} onEdit={setEditing} onPick={pick} />
            ) : step === 'write' ? (
              <Write flow={shown} name={name} origin={originOf(shown, state)} />
            ) : step === 'mine' ? (
              <Mine mine={mine} />
            ) : (
              <Sent n={shown.number ?? 0} />
            )}
          </div>
          {shown.problem ? (
            <p className="rep-problem" role="alert">
              {problemText(shown.problem)}
            </p>
          ) : null}
          <footer className="rep-foot">
            {/* On a phone the data can be below the fold: it is said beside «Enviar» that it goes. */}
            {step === 'write' && shown.kind === 'bug' && shown.attach ? (
              <button
                type="button"
                className="rep-hint"
                onClick={(event) =>
                  event.currentTarget
                    .closest('.rep')
                    ?.querySelector('.rep-internal')
                    ?.scrollIntoView({ block: 'nearest' })
                }
              >
                {t('report.data.goes')}
              </button>
            ) : null}
            {/* The quiet way in. A phone's footer has no room for it beside two more buttons. */}
            {some &&
            step !== 'write' &&
            step !== 'mine' &&
            !(phone && step === 'pictures' && shown.pictures.length > 0) ? (
              <Button variant="text" className="rep-way" onClick={showMine}>
                {t('report.mine')}
              </Button>
            ) : null}
            {step === 'mine' ? (
              <Button variant="text" onClick={leaveMine}>
                {t('report.back')}
              </Button>
            ) : step === 'kept' ? (
              <>
                <Button variant="text" disabled={shown.sending} onClick={() => void discard()}>
                  {t('report.kept.discard')}
                </Button>
                <Button variant="primary" onClick={resume}>
                  {t('report.kept.resume')}
                </Button>
              </>
            ) : step === 'pictures' ? (
              <>
                <Button variant="text" onClick={withoutPictures}>
                  {t('report.without')}
                </Button>
                {shown.pictures.length > 0 ? (
                  <Button variant="primary" disabled={!shown.ready} onClick={toWrite}>
                    {t('report.next')}
                  </Button>
                ) : null}
              </>
            ) : step === 'write' ? (
              <>
                <Button variant="text" disabled={shown.sending} onClick={toPictures}>
                  {t('report.back')}
                </Button>
                <Button variant="primary" disabled={!ready} onClick={() => void submit()}>
                  {t(shown.sending ? 'report.sending' : 'report.submit')}
                </Button>
              </>
            ) : (
              <Button variant="quiet" onClick={() => void close()}>
                {t('common.close')}
              </Button>
            )}
          </footer>
          <input
            ref={files}
            type="file"
            accept="image/*"
            multiple
            hidden
            data-report-files=""
            onChange={(event) => {
              const found = [...(event.target.files ?? [])];
              event.target.value = '';
              void addPictures(found, replacing.current);
            }}
          />
        </div>
      </Dialog>
      <MarkEditor
        drafts={drafts}
        at={editing}
        onAt={setEditing}
        onMarks={mark}
        onClose={() => setEditing(null)}
        title={t('report.markCover')}
        covering={{ of: (key) => covers.get(key) ?? [], set: cover }}
        limits={{
          marks: REPORT_LIMITS.marks,
          chars: REPORT_LIMITS.markText,
          full: t('report.marksFull'),
        }}
        base={numberedUpTo(made)}
      />
    </>
  );
}
