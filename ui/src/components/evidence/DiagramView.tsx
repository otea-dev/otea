import { lazy, Suspense, useMemo, useRef, useState } from 'react';
import { compareDiagrams, type DiagramDoc, readDiagramDoc } from '../../../../src/core/diagram.ts';
import { addedLines, parseDiagram } from '../../diagram.ts';
import type { CanvasHandle } from '../../diagram-live/DiagramCanvas.tsx';
import type { Pictures } from '../../diagram-live/model.ts';
import { momentLabel } from '../../format.ts';
import { t } from '../../i18n/i18n.ts';
import { Dialog } from '../../kit/pop/Dialog.tsx';
import type { Evidence } from '../../types.ts';
import { TextState, useEvidenceText } from './TextViews.tsx';

// The reader's canvas, loaded only where there is a diagram to draw.
const Still = lazy(() => import('../../diagram-live/Still.tsx'));

type View = 'diagram' | 'source';

function Segment({
  on,
  onClick,
  className,
  label,
  autofocus,
  children,
}: {
  // Where the focus starts when its dialog opens.
  autofocus?: boolean | undefined;
  on?: boolean;
  onClick: () => void;
  className?: string;
  label?: string;
  children: string;
}) {
  return (
    <button
      type="button"
      className={className ? `dg-seg ${className}` : 'dg-seg'}
      aria-pressed={on}
      aria-label={label}
      data-autofocus={autofocus || undefined}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

function Source({ text, added, failed }: { text: string; added: Set<number>; failed?: number }) {
  return (
    <pre className="dg-source">
      {text.split(/\r?\n/).map((line, index) => (
        <span
          // biome-ignore lint/suspicious/noArrayIndexKey: lines are their positions
          key={index}
          className="dg-line"
          data-added={added.has(index) || undefined}
          data-failed={failed === index + 1 || undefined}
        >
          {line || ' '}
        </span>
      ))}
    </pre>
  );
}

type Drawing = {
  // None for a drawing of the conversation, which is no item's file.
  item?: string;
  file: string;
  doc: DiagramDoc;
  before: DiagramDoc | undefined;
  // Each box's picture by name, where the drawing keeps no files of its own.
  from?: Pictures;
};

const ZOOM_STEP = 1.25;

// Finds a box by its name and brings it to the middle of the picture.
function Find({ doc, onPick }: { doc: DiagramDoc; onPick: (node: string) => void }) {
  const [said, setSaid] = useState('');
  const needle = said.trim().toLowerCase();
  const matches = needle
    ? doc.nodes.filter((n) => n.label.toLowerCase().includes(needle)).slice(0, 6)
    : [];
  const pick = (node: string) => {
    onPick(node);
    setSaid('');
  };
  return (
    <div className="dl-search dg-find">
      <input
        type="search"
        aria-label={t('live.search')}
        placeholder={t('live.search')}
        value={said}
        onChange={(e) => setSaid(e.target.value)}
        onKeyDown={(e) => {
          const first = matches[0];
          if (e.key === 'Enter' && first) pick(first.id);
          if (e.key === 'Escape' && said) {
            e.preventDefault();
            setSaid('');
          }
          // What is typed here is no key of the story's player.
          if (e.key !== 'Escape' && e.key !== 'Tab') e.stopPropagation();
        }}
      />
      {needle ? (
        <ul>
          {matches.map((n) => (
            <li key={n.id}>
              <button type="button" onClick={() => pick(n.id)}>
                {n.label}
                <i>{doc.zones.find((z) => z.id === n.zone)?.label}</i>
              </button>
            </li>
          ))}
          {matches.length ? null : <li className="dl-none">{t('live.searchNone')}</li>}
        </ul>
      ) : null}
    </div>
  );
}

// The diagram on the whole screen: it opens whole; zoom in and out, and drag to move round it.
export function Enlarged({
  open,
  onClose,
  drawing,
  telling,
  find,
}: {
  open: boolean;
  onClose: () => void;
  drawing: Drawing;
  // Opened from «this has a story».
  telling: boolean;
  // A box can be looked for by its name.
  find?: boolean;
}) {
  const canvas = useRef<CanvasHandle>(null);
  const [percent, setPercent] = useState(100);
  const [sought, setSought] = useState<string>();
  return (
    <Dialog
      open={open}
      label={drawing.file}
      onClose={onClose}
      size="lg"
      className={drawing.item === undefined ? 'dg-dialog dg-said' : 'dg-dialog'}
    >
      <div className="dg-bar" data-i>
        <span className="dg-file">{drawing.file}</span>
        {find ? (
          <Find
            doc={drawing.doc}
            onPick={(node) => {
              setSought(node);
              canvas.current?.focus({ node });
            }}
          />
        ) : null}
        <span className="dg-switch">
          <Segment
            label={t('diagram.zoomOut')}
            onClick={() => canvas.current?.zoom(1 / ZOOM_STEP)}
            className="dg-zoom"
          >
            −
          </Segment>
          <span className="dg-seg dg-level" aria-live="polite">
            {`${percent}%`}
          </span>
          <Segment
            label={t('diagram.zoomIn')}
            onClick={() => canvas.current?.zoom(ZOOM_STEP)}
            className="dg-zoom"
          >
            +
          </Segment>
        </span>
        <span className="dg-switch">
          <Segment onClick={onClose} autofocus={find}>
            {t('diagram.close')}
          </Segment>
        </span>
      </div>
      <div className="dg-stage-big well" data-i>
        <Suspense fallback={null}>
          <Still
            {...drawing}
            big
            canvas={canvas}
            onZoom={setPercent}
            telling={telling}
            found={sought}
          />
        </Suspense>
      </div>
    </Dialog>
  );
}

// One version's text, read once it is shown, with the version before for what changed.
function Version({
  shown,
  before,
  view,
  number,
  enlarged,
  picking,
  onOpen,
  onClose,
}: {
  shown: Evidence;
  before: Evidence | undefined;
  view: View;
  number: number;
  enlarged: boolean;
  picking: boolean | undefined;
  onOpen: () => void;
  onClose: () => void;
}) {
  const text = useEvidenceText(shown);
  const prior = useEvidenceText(before ?? shown);
  // Read once per text: a note typed beside the drawing renders this again, and a new document
  // would lay the whole diagram out again.
  const [telling, setTelling] = useState(false);
  const source = text.status === 'ready' ? text.text : undefined;
  const previousText = before && prior.status === 'ready' ? prior.text : undefined;
  const read = useMemo(
    () => (source === undefined ? undefined : readDiagramDoc(source, shown.filename)),
    [source, shown.filename],
  );
  const prev = useMemo(() => {
    if (previousText === undefined) return undefined;
    const earlier = readDiagramDoc(previousText, shown.filename);
    return earlier.ok ? earlier.doc : undefined;
  }, [previousText, shown.filename]);
  if (text.status !== 'ready') return <TextState state={text} evidence={shown} />;
  if (!read) return null;
  const lines = addedLines(text.text, previousText);
  if (!read.ok) {
    const parsed = parseDiagram(text.text);
    const json = shown.filename.toLowerCase().endsWith('.json');
    return (
      <div className="dg-body">
        <p className="dg-error t-small">
          {json || parsed.ok
            ? t('diagram.unreadableWhy', { message: read.why })
            : t('diagram.unreadable', {
                line: parsed.line,
                message:
                  parsed.why === 'unread' || parsed.why === 'edge'
                    ? t(`diagram.why.${parsed.why}`, { at: parsed.at ?? '' })
                    : t(`diagram.why.${parsed.why}`),
              })}
        </p>
        <Source text={text.text} added={lines} {...(parsed.ok ? {} : { failed: parsed.line })} />
      </div>
    );
  }
  const added = (prev ? compareDiagrams(prev, read.doc) : []).flatMap((c) =>
    c.change === 'added' ? [c] : [],
  );
  const names = added.flatMap((c) => (c.what === 'box' ? [c.name] : []));
  const connections = added.filter((c) => c.what === 'connection').length;
  const drawing = { item: shown.itemId, file: shown.filename, doc: read.doc, before: prev };
  return (
    <div className="dg-body">
      {view === 'source' ? (
        <Source text={text.text} added={lines} />
      ) : (
        <div className="dg-still well">
          {/* biome-ignore lint/a11y/useAriaPropsSupportedByRole: a group with the picture's name */}
          <div
            role={picking ? undefined : 'img'}
            aria-label={t('diagram.aria', { count: read.doc.nodes.length })}
          >
            <Suspense fallback={<div className="dl-still" />}>
              <Still {...drawing} picking={picking} onMore={onOpen} />
            </Suspense>
          </div>
          {picking ? null : (
            <button
              type="button"
              className="dg-open"
              aria-label={t('diagram.enlarge')}
              onClick={onOpen}
            />
          )}
        </div>
      )}
      {names.length > 0 || connections > 0 ? (
        <p className="dg-changed t-cap">
          <i className="dg-key" aria-hidden="true" />
          {names.length > 0
            ? t('diagram.newNodes', { version: number, names: names.join(', ') })
            : t('diagram.newEdges', { version: number, count: connections })}
        </p>
      ) : null}
      {view === 'diagram' && read.doc.story && !picking ? (
        <button
          type="button"
          className="dg-story t-cap"
          onClick={() => {
            setTelling(true);
            onOpen();
          }}
        >
          {t('live.story.has', { count: read.doc.story.length })}
        </button>
      ) : null}
      {enlarged ? (
        <Enlarged
          open
          onClose={() => {
            setTelling(false);
            onClose();
          }}
          drawing={drawing}
          telling={telling}
        />
      ) : null}
    </div>
  );
}

// One file's diagram, newest version first: each attach of the same file is a version, and what the
// shown version adds to the one before is drawn dashed and named under it. Its source is a toggle
// away; Enlarge draws it on the whole screen.
function DiagramFile({
  versions,
  picking,
}: {
  versions: readonly Evidence[];
  picking: boolean | undefined;
}) {
  const [picked, setPicked] = useState<number>();
  const [view, setView] = useState<View>('diagram');
  const [enlarged, setEnlarged] = useState(false);
  const index = Math.max(
    0,
    picked === undefined ? versions.length - 1 : versions.findIndex(({ id }) => id === picked),
  );
  const shown = versions[index];
  if (!shown) return null;
  const before = index > 0 ? versions[index - 1] : undefined;
  return (
    <div className="dg-module">
      <div className="dg-bar">
        <span className="dg-file">{shown.filename}</span>
        {/* A number only where there is more than one version here to tell apart. */}
        <span className="t-cap">
          {versions.length > 1 ? `${t('diagram.version', { version: index + 1 })} · ` : ''}
          {momentLabel(shown.createdAt, Date.now())}
        </span>
        <span className="dg-switch">
          <Segment on={view === 'diagram'} onClick={() => setView('diagram')}>
            {t('diagram.diagram')}
          </Segment>
          <Segment on={view === 'source'} onClick={() => setView('source')}>
            {t('diagram.source')}
          </Segment>
        </span>
        {versions.length > 1 ? (
          <span className="dg-switch dg-versions">
            {versions.map((version, at) => (
              <Segment key={version.id} on={at === index} onClick={() => setPicked(version.id)}>
                {t('diagram.v', { version: at + 1 })}
              </Segment>
            ))}
          </span>
        ) : null}
        <span className="dg-switch">
          <Segment className="dg-enlarge" onClick={() => setEnlarged(true)}>
            {t('diagram.enlarge')}
          </Segment>
        </span>
      </div>
      <Version
        key={shown.id}
        shown={shown}
        before={before}
        view={view}
        number={index + 1}
        enlarged={enlarged}
        picking={picking}
        onOpen={() => setEnlarged(true)}
        onClose={() => setEnlarged(false)}
      />
    </div>
  );
}

// The quiet way into a diagram's story where only its file's row stands (the phone's item page):
// nothing for a file with no story.
export function DiagramStory({ evidence }: { evidence: Evidence }) {
  const text = useEvidenceText(evidence);
  const source = text.status === 'ready' ? text.text : undefined;
  const read = useMemo(
    () => (source === undefined ? undefined : readDiagramDoc(source, evidence.filename)),
    [source, evidence.filename],
  );
  const [open, setOpen] = useState(false);
  if (!read?.ok || !read.doc.story) return null;
  const { doc } = read;
  return (
    <>
      <button type="button" className="dg-story t-cap" onClick={() => setOpen(true)}>
        {t('live.story.has', { count: doc.story?.length ?? 0 })}
      </button>
      {open ? (
        <Enlarged
          open
          onClose={() => setOpen(false)}
          drawing={{ item: evidence.itemId, file: evidence.filename, doc, before: undefined }}
          telling
        />
      ) : null}
    </>
  );
}

// The diagrams an agent attached: each file is drawn on its own, in the order first attached; only
// the same file attached again counts as its next version.
export function DiagramView({
  evidence,
  picking,
}: {
  evidence: readonly Evidence[];
  // A note is being left on the file in the reader: a click picks a box.
  picking?: boolean | undefined;
}) {
  const files = new Map<string, Evidence[]>();
  for (const entry of [...evidence].sort((a, b) => a.id - b.id)) {
    files.set(entry.filename, [...(files.get(entry.filename) ?? []), entry]);
  }
  return (
    <>
      {[...files].map(([filename, versions]) => (
        <DiagramFile key={filename} versions={versions} picking={picking} />
      ))}
    </>
  );
}
