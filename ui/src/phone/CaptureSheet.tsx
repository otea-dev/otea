import {
  type ChangeEvent,
  type CSSProperties,
  type FormEvent,
  type Ref,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { flushSync } from 'react-dom';
import { createItem, Unheard } from '../api.ts';
import { useApp } from '../app/context.tsx';
import { attemptKey, dropAttempt } from '../attempts.ts';
import {
  boardOfCollection,
  boardsOf,
  publishedDefinition,
  useBoards,
} from '../board-studio/home/boards-store.ts';
import { FieldControl } from '../components/FieldControl.tsx';
import { MarkThumb } from '../components/mark/MarkThumb.tsx';
import { type Marking, sendSignature, withMarks } from '../components/mark/marks.ts';
import { NoteCapture } from '../components/NoteCapture.tsx';
import { t } from '../i18n/i18n.ts';
import type { FormValues } from '../intake.ts';
import { type FileDraft, MAX_FILE_MB, sizeLabel, tooLarge } from '../intake-files.ts';
import {
  closedFiles,
  keptKey,
  lostWords,
  openedBox,
  type Slotted,
  sentFiles,
  type Unkept,
  useKeptFiles,
} from '../kept-files.ts';
import { Icon } from '../kit/Icon.tsx';
import { toast } from '../kit/pop/toast.tsx';
import { Seg } from '../kit/Seg.tsx';
import { captureId, QUEUE_MAX_MB, type QueuedCapture } from '../offline/capture-queue.ts';
import { enqueue, queueAvailable } from '../offline/queue-store.ts';
import { fieldWord, valueWord } from '../preset-words.ts';
import { useDictation } from '../voice/Dictation.tsx';
import { insertAt } from '../voice/words.ts';
import { BottomSheet } from './BottomSheet.tsx';
import {
  type BoardPick,
  type CaptureBoard,
  type CaptureMode,
  captureBoards,
  capturePayload,
  clearDraft,
  closeCapture,
  draftStays,
  fitValues,
  keepDraft,
  landsStep,
  lastBoard,
  moreFields,
  noteField,
  type PhotoPlace,
  photoName,
  photoPlaces,
  pickBoard,
  readable,
  readDraft,
  rememberBoard,
  samePlace,
  startMode,
  useCapture,
} from './capture.ts';
import { useKeyboardInset } from './keyboard-inset.ts';

export { useKeyboardInset };

// The phone's quick capture (mock screen 3): Nuevo → the title, already focused (the keyboard comes
// up with the sheet) → Guardar. The board is a chip: the one it was opened from, else the last one
// used on this phone; a tap on it lists the boards in the same sheet. A note and a photo from the
// system camera are optional; the photo is filed as evidence. Guardar creates the item, the sheet
// goes down the way it came up, and a toast under the top bar says where it went.

export type CaptureBodyProps = {
  boards: readonly CaptureBoard[];
  board: CaptureBoard | undefined;
  why: BoardPick['why'] | 'chosen';
  skipped?: string | undefined;
  picking: boolean;
  title: string;
  note: string;
  // What the person filled under «More fields».
  values: FormValues;
  onValue: (name: string, value: string) => void;
  // The one file of the capture: a photo, or any other (`image` false).
  photo: { name: string; size: number; url: string; tooLarge: boolean; image?: boolean } | null;
  // The photo as a file to mark (components/mark), and what was marked on it.
  draft?: FileDraft | undefined;
  onMarks?: (marking: Marking) => void;
  // Why the photo would be lost with a reload, if it would.
  lost?: Unkept | undefined;
  // Where the photo can go on this board; more than one is asked: the board's parts that take it
  // (DR3-8), or a compare's Antes and Después.
  places?: readonly PhotoPlace[];
  place?: PhotoPlace | undefined;
  onPlace?: (place: PhotoPlace) => void;
  posting: boolean;
  // The PC does not answer: Guardar keeps the capture in the queue, and the line says so.
  queues?: boolean;
  error?: string | undefined;
  titleRef?: Ref<HTMLInputElement>;
  photoRef?: Ref<HTMLInputElement>;
  onPick: () => void;
  onChoose: (name: string) => void;
  onTitle: (v: string) => void;
  // The note's words, or a change of them.
  onNote: (v: string | ((was: string) => string)) => void;
  onPhoto: (file: File | null) => void;
  onSave: () => void;
};

const ROLE_WORD = {
  single: 'intake.roleSingle',
  before: 'evidence.before',
  after: 'evidence.after',
} as const;

function hintOf({ why, skipped }: Pick<CaptureBodyProps, 'why' | 'skipped'>): string | null {
  if (skipped !== undefined) return t('phone.capture.skipped', { board: skipped });
  if (why === 'here') return t('phone.capture.here');
  if (why === 'last') return t('phone.capture.last');
  return null;
}

// The parts a photo can go to, by the board's names (a compare's as «A y B · antes»), or only the
// roles when every place is one part's or none names its part.
function PlacePick({
  places,
  place,
  onPlace,
  file = false,
}: {
  places: readonly PhotoPlace[];
  place: PhotoPlace | undefined;
  onPlace: ((place: PhotoPlace) => void) | undefined;
  // The file is no photo.
  file?: boolean;
}) {
  const parts = new Set(places.map(({ module }) => module));
  const byPart = parts.size > 1 && !parts.has(undefined);
  const current = places.find((each) => place !== undefined && samePlace(each, place)) ?? places[0];
  const word = ({ role, label }: PhotoPlace) => {
    if (!byPart) return t(ROLE_WORD[role]);
    return role === 'single' ? (label ?? '') : `${label ?? ''} · ${t(ROLE_WORD[role])}`;
  };
  const single = places.some(({ role }) => role === 'single');
  const legend = byPart
    ? t(file ? 'phone.capture.placeFile' : 'phone.capture.placeWhere')
    : single
      ? t(file ? 'phone.capture.roleWhereFile' : 'phone.capture.roleWhere')
      : t(file ? 'phone.capture.roleOfFile' : 'phone.capture.roleOf');
  return (
    <fieldset className="cap-roles">
      <legend>{legend}</legend>
      {places.map((each) => (
        <button
          key={`${each.module ?? ''}:${each.role}`}
          type="button"
          aria-pressed={current !== undefined && samePlace(each, current)}
          onClick={() => onPlace?.(each)}
        >
          {word(each)}
        </button>
      ))}
    </fieldset>
  );
}

function whyNot(b: CaptureBoard): string {
  if (b.partOf !== undefined) return t('phone.capture.partOf', { board: b.partOf });
  return t('phone.capture.needs', { fields: (b.needs ?? []).join(', ') });
}

export function CaptureBody(p: CaptureBodyProps) {
  const { board, picking } = p;
  const type = board?.type;
  const hint = hintOf(p);
  const note = useRef<HTMLTextAreaElement>(null);
  const voice = useDictation({
    field: note,
    box: 'capture-note',
    // As a change of what is there then, never of what was there at the tap.
    onText: p.onNote,
  });
  const [moreOpen, setMoreOpen] = useState(false);
  const fields = type ? moreFields(type) : [];
  const noteMissing = board?.noteNeeded !== undefined && p.note.trim() === '';
  const ready =
    !!type &&
    p.title.trim() !== '' &&
    // While it listens the note's words are on their way: saving waits for them.
    (!noteMissing || voice.listening) &&
    !p.posting &&
    !p.photo?.tooLarge &&
    !picking;
  // The keyboard's done key: saves, or goes on to the note the board asks for.
  const save = voice.sends(() => {
    if (ready) p.onSave();
    else if (noteMissing && p.title.trim() !== '') note.current?.focus();
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    save();
  };
  const pickPhoto = (e: ChangeEvent<HTMLInputElement>) => {
    p.onPhoto(e.target.files?.[0] ?? null);
    e.target.value = '';
  };
  if (!board)
    return (
      <p className="cap-none" data-i="">
        {p.boards.length === 0 ? t('phone.capture.noBoards') : t('phone.capture.none')}
      </p>
    );
  return (
    <form className="capture-form" onSubmit={submit} noValidate>
      <div className="cap-row" data-i="">
        <button
          type="button"
          className="boardpick"
          aria-expanded={picking}
          aria-label={t('phone.capture.board', { board: board.name })}
          onClick={p.onPick}
        >
          <span className="bp-name">{board.name}</span>
          <Icon name="chevron" className="chev" />
        </button>
        {hint === null ? null : <span className="cap-why">{hint}</span>}
      </div>
      {picking ? (
        <nav className="nav cap-boards" aria-label={t('phone.capture.pick')}>
          {p.boards.map((b) => (
            <button
              key={b.name}
              type="button"
              className={b.name === board.name ? 'nrow on' : 'nrow'}
              aria-current={b.name === board.name ? 'true' : undefined}
              disabled={!b.type}
              onClick={() => p.onChoose(b.name)}
            >
              <span className="lb">{b.name}</span>
              {b.type ? (
                <span className="pair">
                  {landsStep(b.type, false, publishedDefinition(b.name))}
                </span>
              ) : (
                <span className="why">{whyNot(b)}</span>
              )}
            </button>
          ))}
        </nav>
      ) : null}
      <div className="cap-fields" hidden={picking}>
        <input
          ref={p.titleRef}
          className="ftitle"
          aria-label={t('phone.capture.titleField')}
          placeholder={t('phone.capture.titlePh')}
          enterKeyHint="done"
          autoComplete="off"
          value={p.title}
          onChange={(e) => p.onTitle(e.target.value)}
        />
        {type && noteField(type) !== undefined ? (
          <textarea
            ref={note}
            className="fnote"
            rows={1}
            aria-label={board.noteNeeded ?? t('phone.capture.note')}
            aria-required={board.noteNeeded !== undefined}
            placeholder={board.noteNeeded ?? t('phone.capture.note')}
            value={p.note}
            onChange={(e) => p.onNote(e.target.value)}
          />
        ) : null}
        {p.photo ? (
          <div className="cap-photo">
            {p.photo.image === false ? (
              <Icon name="attach" className="cam" />
            ) : p.draft && p.onMarks ? (
              <MarkThumb
                draft={p.draft}
                drafts={[p.draft]}
                onMarks={(_, marking) => p.onMarks?.(marking)}
                disabled={p.posting || voice.closing}
              />
            ) : (
              <img src={p.photo.url} alt="" />
            )}
            <span className="cp-name">
              {photoName(p.photo.name, p.title)}
              <small className={p.photo.tooLarge ? 'big' : undefined}>
                {p.photo.tooLarge
                  ? t('phone.capture.tooLarge', { mb: MAX_FILE_MB })
                  : sizeLabel(p.photo.size)}
                {p.draft?.marking?.marks.length
                  ? ` · ${t('markup.count', { count: p.draft.marking.marks.length })}`
                  : null}
                {p.lost ? ` · ${lostWords(p.lost)}` : null}
              </small>
            </span>
            <button
              type="button"
              className="ibtn"
              aria-label={t(
                p.photo.image === false ? 'phone.capture.removeFile' : 'phone.capture.removePhoto',
              )}
              onClick={() => p.onPhoto(null)}
            >
              <Icon name="x" />
            </button>
          </div>
        ) : null}
        {p.photo && p.places && p.places.length > 1 ? (
          <PlacePick
            places={p.places}
            place={p.place}
            onPlace={p.onPlace}
            file={p.photo.image === false}
          />
        ) : null}
        {/* The rest of the board's form, folded, and a file of any kind: what the desk's form takes. */}
        <div className="cap-more">
          {fields.length > 0 ? (
            <button
              type="button"
              className="ghost-btn"
              aria-expanded={moreOpen}
              onClick={() => setMoreOpen((o) => !o)}
            >
              {moreOpen ? t('intake.fewer') : t('intake.more', { count: fields.length })}
            </button>
          ) : null}
          <label className="ghost-btn cap-file">
            <input
              type="file"
              aria-label={p.photo ? t('phone.capture.fileAgain') : t('phone.capture.file')}
              onChange={pickPhoto}
            />
            <Icon name="attach" />
            {t('phone.capture.file')}
          </label>
        </div>
        {type && moreOpen
          ? fields.map((field) => (
              <div key={`${board.name}:${field.name}`} className="fwrap">
                <FieldControl
                  id={`capture-${field.name}`}
                  field={field}
                  value={p.values[field.name] ?? field.default ?? ''}
                  disabled={p.posting}
                  onChange={(value) => p.onValue(field.name, value)}
                  label={fieldWord(type, field.name)}
                  word={(v) => valueWord(type, field.name, v)}
                  hinted={false}
                />
              </div>
            ))
          : null}
        <div className="cap-acts">
          {/* Two ways in: the camera (`capture` opens it alone) and the phone's photos, for a
              screenshot or an older picture (DR2-8). Without `capture`, Chrome on Android 14 and
              later opens the system photo picker, which has no camera (DR3-7). */}
          <label className="photo">
            <input
              ref={p.photoRef}
              type="file"
              accept="image/*"
              capture="environment"
              aria-label={p.photo ? t('phone.capture.photoAgain') : t('phone.capture.photo')}
              onChange={pickPhoto}
            />
            <Icon name="camera" className="cam" />
          </label>
          <label className="photo">
            <input
              type="file"
              accept="image/*"
              aria-label={p.photo ? t('phone.capture.galleryAgain') : t('phone.capture.gallery')}
              onChange={pickPhoto}
            />
            <Icon name="image" className="cam" />
          </label>
          <span className="lands">
            {type && p.queues
              ? t('offline.lands', { board: board.name })
              : type
                ? t('phone.capture.lands', {
                    board: board.name,
                    step: landsStep(
                      type,
                      p.note.trim() !== '',
                      publishedDefinition(board.name),
                      p.values,
                    ),
                  })
                : null}
          </span>
          {type && noteField(type) !== undefined ? voice.button : null}
          <button
            type="submit"
            className="btn primary"
            disabled={!ready || voice.closing}
            aria-busy={p.posting}
          >
            {voice.closing ? t('voice.sending') : t('phone.capture.save')}
          </button>
        </div>
        {voice.box}
        {p.error ? (
          <p className="cap-err" role="alert">
            {p.error}
          </p>
        ) : null}
      </div>
    </form>
  );
}

type Photo = CaptureBodyProps['photo'];

export function CaptureSheet() {
  const app = useApp();
  const cap = useCapture();
  const summaries = boardsOf(useBoards(app.version));
  const project = app.project?.id;
  const titleRef = useRef<HTMLInputElement>(null);

  // Studio boards that are always part of another never stand alone.
  const boards = useMemo(
    () =>
      captureBoards(app.collections, (name) => {
        const here = boardOfCollection(summaries, name);
        if (!here) return undefined;
        const parent = summaries.find(
          (b) => b.id !== here.id && b.definition.split?.board === here.id,
        );
        return parent?.definition.split?.always && parent.collection ? parent.name : undefined;
      }),
    [app.collections, summaries],
  );

  const [seq, setSeq] = useState(-1);
  const [mode, setMode] = useState<CaptureMode>('note');
  // The note has been shown since the sheet opened: from then on it is kept, hidden or not.
  const [noteSeen, setNoteSeen] = useState(false);
  const [chosen, setChosen] = useState<string>();
  const [picking, setPicking] = useState(false);
  const [title, setTitle] = useState('');
  const [note, setNote] = useState('');
  const [values, setValues] = useState<FormValues>({});
  // The person typed or picked something in the board's form since the sheet opened.
  const [edited, setEdited] = useState(false);
  const [photo, setPhoto] = useState<Photo>(null);
  const [photoPlace, setPhotoPlace] = useState<PhotoPlace>();
  const file = useRef<File | null>(null);
  const [posting, setPosting] = useState(false);
  const [error, setError] = useState<string>();
  const saved = useRef<{ board: string; id: string } | null>(null);
  // Kept for the PC (it did not answer): the toast says so instead of where it went.
  const queued = useRef<{ board: string } | null>(null);
  // The capture's own id, sent as its Idempotency-Key: Guardar pressed again, or the queue sending
  // it later, never makes a second item.
  const key = useRef('');

  // Whether this opening showed the board's form, and the address it opened at: only the person
  // closing a form they saw lets go of what it holds.
  const sawForm = useRef(false);
  const openedAt = useRef('');

  // Each opening starts blank.
  if (cap.open && cap.seq !== seq) {
    sawForm.current = false;
    openedAt.current = window.location.href;
    openedBox('capture');
    setSeq(cap.seq);
    setMode(startMode(cap.o));
    setNoteSeen(startMode(cap.o) === 'note');
    setChosen(undefined);
    setPicking(false);
    setTitle('');
    setNote('');
    setValues({});
    setEdited(false);
    setPhoto(null);
    setPhotoPlace(undefined);
    file.current = null;
    setPosting(false);
    setError(undefined);
    key.current = captureId();
  } else if (cap.open && mode === 'note' && !noteSeen) setNoteSeen(true);

  // The words and the board left unsaved come back as the sheet opens (a reload too), once the
  // project is known, never over what was typed since.
  const restoredAt = useRef(-1);
  // biome-ignore lint/correctness/useExhaustiveDependencies: once an opening
  useEffect(() => {
    if (!cap.open || project === undefined || restoredAt.current === cap.seq) return;
    restoredAt.current = cap.seq;
    const left = readDraft(project);
    if (!left) return;
    setTitle((now) => (now.trim() === '' ? left.title : now));
    // Words dictated as the sheet closed may be in the note already (its own effect ran first):
    // the saved ones go before them.
    setNote((heard) =>
      heard.startsWith(left.note)
        ? heard
        : insertAt(left.note, left.note.length, left.note.length, heard).value,
    );
    const kept = left.values;
    if (kept) setValues((now) => (Object.keys(now).length === 0 ? kept : now));
    // A board asked for is the one the sheet opens on.
    if (left.board !== undefined && cap.o.board === undefined)
      setChosen((picked) => picked ?? left.board);
  }, [cap.open, cap.seq, project]);

  // What the person types or picks is kept as it is, beside the photo.
  useEffect(() => {
    if (!cap.open || !edited || project === undefined) return;
    const filled = Object.keys(values).length > 0;
    if (title.trim() === '' && note.trim() === '' && chosen === undefined && !filled)
      clearDraft(project);
    else
      keepDraft(
        project,
        {
          title,
          note,
          ...(chosen === undefined ? {} : { board: chosen }),
          ...(filled ? { values } : {}),
        },
        'typed',
      );
  }, [cap.open, edited, project, title, note, chosen, values]);

  const pick = pickBoard(boards, { here: cap.o.board, last: lastBoard(project) });
  // A board kept that is gone, or that takes no title alone any more, is left for the usual one.
  const picked = chosen === undefined ? undefined : boards.find((b) => b.name === chosen && b.type);
  const board = picked ?? pick.board;
  const fitted = board?.type ? fitValues(board.type, values) : values;
  const inset = useKeyboardInset(cap.open);

  // The title takes the focus as the sheet opens, in the same press that opened it, so the
  // keyboard rises with the sheet. This runs after the sheet has focused itself.
  // biome-ignore lint/correctness/useExhaustiveDependencies: on each opening only
  useLayoutEffect(() => {
    if (cap.open) titleRef.current?.focus({ preventScroll: true });
  }, [cap.open, cap.seq]);

  // The same for a note: the box takes the focus when the sheet shows it or the person asks for it.
  const noteBox = useRef<HTMLDivElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: on each opening and each change of way
  useLayoutEffect(() => {
    if (cap.open && mode === 'note')
      noteBox.current?.querySelector('textarea')?.focus({ preventScroll: true });
  }, [cap.open, cap.seq, mode]);

  // Off the phone, or going somewhere else, it is put away: the sheet belongs to the route.
  const place = `${app.route.view}:${'board' in app.route ? app.route.board : ''}:${app.route.item ?? ''}`;
  const placeAt = useRef(place);
  useEffect(() => {
    if (placeAt.current !== place) closeCapture();
    placeAt.current = place;
  }, [place]);
  useEffect(() => {
    if (!app.phone) closeCapture();
  }, [app.phone]);

  // The photo's thumbnail lives as long as the photo.
  useEffect(() => {
    const url = photo?.url;
    return () => {
      if (url) URL.revokeObjectURL(url);
    };
  }, [photo]);

  const [marking, setMarking] = useState<Marking>();
  const photoKey = useRef('');
  const draft: Slotted | undefined =
    photo && file.current
      ? {
          key: photoKey.current,
          file: file.current,
          role: photoPlace?.role ?? 'single',
          module: photoPlace?.module,
          ...(marking ? { marking } : {}),
        }
      : undefined;
  const onPhoto = (f: File | null) => {
    file.current = f;
    photoKey.current = keptKey();
    setMarking(undefined);
    setPhoto(
      f
        ? {
            name: f.name,
            size: f.size,
            url: URL.createObjectURL(f),
            tooLarge: tooLarge(f),
            image: f.type.startsWith('image/'),
          }
        : null,
    );
  };
  // The photo is kept on the device while the sheet is open, and after a save that failed, as the
  // words are then.
  const lost = useKeptFiles({
    project,
    surface: 'capture',
    boxes: { '': draft ? [draft] : [] },
    opening: seq,
    max: 1,
    shows: cap.open,
    change: (_, to) => {
      // What was picked meanwhile stands over what comes back.
      const next = to(draft ? [draft] : []).at(-1);
      if (next === draft) return;
      onPhoto(next?.file ?? null);
      if (!next) return;
      photoKey.current = next.key;
      setMarking(next.marking);
      if (next.module !== undefined || next.role !== 'single')
        setPhotoPlace({
          role: next.role,
          ...(next.module === undefined ? {} : { module: next.module }),
        });
    },
  });
  if (cap.open && mode === 'board') sawForm.current = true;
  // The sheet put away by the person (a press outside, a drag, Escape, Back), not by the page going
  // elsewhere: the words and the photo go, unless a save that failed keeps them.
  const putAway = () => {
    const moved = window.location.href !== openedAt.current;
    if (!moved && sawForm.current && !posting && !draftStays(project)) {
      clearDraft(project);
      closedFiles('capture');
      dropAttempt(project, 'capture');
    }
    closeCapture();
  };
  // What the person changes is another send; the board's form is then kept as it is.
  const edit = () => {
    setEdited(true);
    dropAttempt(project, 'capture');
  };

  const onSave = async () => {
    const type = board?.type;
    if (!board || !type || posting) return;
    setPosting(true);
    setError(undefined);
    // Whatever goes wrong from here is said in the sheet, with the words kept: never a button
    // left busy with no word.
    const fail = (message: string) => {
      keepDraft(project, {
        title,
        note,
        ...(chosen === undefined ? {} : { board: chosen }),
        ...(Object.keys(values).length > 0 ? { values } : {}),
      });
      setPosting(false);
      setError(message);
    };
    if (file.current && !(await readable(file.current))) return fail(t('phone.capture.unreadable'));
    // A marked photo goes drawn over, with its notes; the note's words as typed.
    let marked: Awaited<ReturnType<typeof withMarks>> | undefined;
    try {
      marked = draft ? await withMarks([draft]) : undefined;
    } catch (e) {
      return fail(e instanceof Error ? e.message : String(e));
    }
    const { fields, files } = capturePayload(type, {
      title,
      note,
      // Only the fields of this board: what was filled for another one is not sent.
      values: Object.fromEntries(
        moreFields(type).flatMap(({ name }) =>
          fitted[name] === undefined ? [] : [[name, fitted[name]]],
        ),
      ),
      photo: marked?.files[0] ?? file.current,
      place: photoPlace,
      marks: marked?.marks[0],
    });
    // This opening's id, or the one the same capture was sent with before a reload (attempts.ts).
    const id = attemptKey(
      project,
      'capture',
      JSON.stringify([
        board.name,
        type.name,
        fields,
        files.map(({ role, module }) => [role, module ?? null]),
        sendSignature(draft ? [draft] : []),
      ]),
      () => key.current,
    );
    // The PC does not answer: the capture waits on the phone and goes when it does.
    const keep = async () => {
      const [photo] = files;
      const capture: QueuedCapture = {
        id,
        at: Date.now(),
        ...(project ? { project } : {}),
        board: board.name,
        type: type.name,
        fields,
        ...(photo
          ? {
              photo: {
                name: photo.file.name,
                type: photo.file.type,
                bytes: await photo.file.arrayBuffer(),
                role: photo.role,
                ...(photo.module === undefined ? {} : { module: photo.module }),
                ...(photo.marks ? { marks: photo.marks } : {}),
              },
            }
          : {}),
      };
      const kept = await enqueue(capture);
      if (!kept.ok) {
        return fail(
          kept.reason === 'full' ? t('offline.full', { mb: QUEUE_MAX_MB }) : t('offline.storage'),
        );
      }
      rememberBoard(project, board.name);
      clearDraft(project);
      dropAttempt(project, 'capture');
      sentFiles(draft ? [draft.key] : []);
      queued.current = { board: board.name };
      closeCapture();
    };
    try {
      if (app.sync.offline && queueAvailable()) return await keep();
      const item = await createItem(board.name, type.name, fields, undefined, files, id);
      rememberBoard(project, board.name);
      clearDraft(project);
      dropAttempt(project, 'capture');
      sentFiles(draft ? [draft.key] : []);
      saved.current = { board: board.name, id: item.id };
      closeCapture();
    } catch (e) {
      try {
        if (e instanceof Unheard && queueAvailable()) return await keep();
      } catch {
        return fail(t('phone.capture.unreadable'));
      }
      fail(e instanceof Error ? e.message : String(e));
    }
  };

  if (!app.phone) return null;
  return (
    <BottomSheet
      open={cap.open}
      label={t('phone.newItem')}
      className="capture"
      style={{ '--kb': `${inset}px` } as CSSProperties}
      from={cap.o.from}
      onClose={putAway}
      onClosed={() => {
        const s = saved.current;
        const q = queued.current;
        saved.current = null;
        queued.current = null;
        if (s) toast({ msg: t('phone.capture.saved', s) });
        if (q) toast({ msg: t('offline.queuedToast', q) });
      }}
    >
      <Seg
        className="bn-mode"
        label={t('bandeja.mode')}
        value={mode}
        onChange={setMode}
        options={[
          { value: 'note', label: t('bandeja.mode.note') },
          { value: 'board', label: t('bandeja.mode.board') },
        ]}
      />
      {/* Once shown, the note stays mounted while the board's form is looked at: what was typed, and
          the files picked, are still there when the person comes back. */}
      {noteSeen ? (
        <div ref={noteBox} hidden={mode !== 'note'}>
          <NoteCapture
            key={cap.seq}
            onSent={(how, ref) => {
              toast({
                msg: t(how === 'queued' ? 'bandeja.queued' : 'bandeja.saved'),
                // Where it went: its row in Hablar's «Lo que salió».
                ...(ref
                  ? {
                      action: {
                        label: t('bandeja.see'),
                        run: () => app.go({ view: 'hablar', bandeja: ref }),
                      },
                    }
                  : {}),
              });
              closeCapture();
            }}
          />
        </div>
      ) : null}
      {mode === 'note' ? null : (
        <CaptureBody
          boards={boards}
          board={board}
          why={picked ? 'chosen' : pick.why}
          skipped={picked ? undefined : pick.skipped}
          picking={picking}
          title={title}
          note={note}
          photo={photo}
          draft={draft}
          lost={draft ? lost(draft.key) : undefined}
          onMarks={(marked) => {
            dropAttempt(project, 'capture');
            setMarking(marked);
          }}
          places={board?.type && photo ? photoPlaces(board.type, photo.name) : []}
          place={photoPlace}
          onPlace={(at) => {
            dropAttempt(project, 'capture');
            setPhotoPlace(at);
          }}
          posting={posting}
          queues={app.sync.offline && queueAvailable()}
          error={error}
          titleRef={titleRef}
          onPick={() => setPicking((v) => !v)}
          onChoose={(name) => {
            // Back to the title in the same press, so the keyboard stays.
            flushSync(() => {
              edit();
              setChosen(name);
              setPicking(false);
            });
            titleRef.current?.focus({ preventScroll: true });
          }}
          onTitle={(words) => {
            edit();
            setTitle(words);
          }}
          onNote={(words) => {
            edit();
            setNote(words);
          }}
          values={fitted}
          onValue={(name, value) => {
            edit();
            setValues((now) => ({ ...now, [name]: value }));
          }}
          onPhoto={(picked) => {
            dropAttempt(project, 'capture');
            onPhoto(picked);
          }}
          onSave={() => void onSave()}
        />
      )}
    </BottomSheet>
  );
}
