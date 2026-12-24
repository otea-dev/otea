import { useEffect, useRef, useState } from 'react';
import { isClosed, positionOf } from '../../../src/core/board/engine.ts';
import { createItem } from '../api.ts';
import { useApp } from '../app/context.tsx';
import { attemptKey, dropAttempt } from '../attempts.ts';
import { boardOfCollection, boardsOf, useBoards } from '../board-studio/home/boards-store.ts';
import { t, tx } from '../i18n/i18n.ts';
import {
  canSubmit,
  createBlocked,
  type FormValues,
  fieldLabel,
  initialValues,
  intakeParts,
  landingOf,
  ledeOf,
  missingToCreate,
  nextId,
  payloadOf,
  startCollection,
  startMessage,
  startOf,
} from '../intake.ts';
import { type FileDraft, firstRole, rolesFor, tooLarge, withFiles } from '../intake-files.ts';
import { intakeSlots, intakeTypes, slotData, typeOf } from '../item-types.ts';
import { keptKey, sentFiles, useKeptFiles } from '../kept-files.ts';
import { Button, ChipButton, GhostButton, Icon, Seg, Swap, toast } from '../kit/index.ts';
import {
  keepNewWords,
  keptValues,
  newWordsKey,
  readNewWords,
  sentNewWords,
  showedNewWords,
} from '../new-words.ts';
import { OrbBand } from '../orb/OrbBand.tsx';
import { fieldWord, stateWord, typeWord, valueWord } from '../preset-words.ts';
import type { CollectionView, EvidenceRole, TypeView } from '../types.ts';
import { useStudioBoard } from '../views/board/studio-board.tsx';
import { FieldControl } from './FieldControl.tsx';
import { IntakeFiles } from './IntakeFiles.tsx';
import { landNewRow } from './intake-flight.ts';
import { LandsAs } from './LandsAs.tsx';
import { sendSignature, withMarks } from './mark/marks.ts';
import { NoteCapture } from './NoteCapture.tsx';

// Nuevo ítem (SPEC §10.5, mock:672-688, 3899-3993): the board as chips, the type when there are
// several, the title and what is going on, each intake field (a few values as chips), files; under
// "llega como" the row it will be, drawn on its lane as you type. Crear flies that row to its place
// in the list, with a breath on its lane, and the item opens.

// The item the new one is created under, as its child.
export type IntakeParent = { id: string; title: string; type: string; collection: string };

type IntakeFormProps = {
  collections: CollectionView[];
  first: CollectionView;
  // Every item's id, for the id the new one will likely get.
  ids: readonly string[];
  parent: IntakeParent | undefined;
  // The board was asked for (a rail «+», «+ hijo»): the words kept do not take the form elsewhere.
  asked?: boolean;
  onCancel: () => void;
  // from: where the preview row was, so the new row can fly from it.
  onCreated: (id: string, from: DOMRect | null) => void;
};

// The type of the parent a "+ child" opened the form for, which limits the types offered.
function parentType(
  collections: CollectionView[],
  parent: IntakeParent | undefined,
): TypeView | undefined {
  if (!parent) return undefined;
  return typeOf(
    collections.find(({ name }) => name === parent.collection),
    parent.type,
  );
}

// The words the mock gives the two fields every type starts with.
const OWN_WORDS: Record<
  string,
  { label: 'intake.titleField' | 'intake.descField'; ph: 'intake.titlePh' | 'intake.descPh' }
> = {
  title: { label: 'intake.titleField', ph: 'intake.titlePh' },
  description: { label: 'intake.descField', ph: 'intake.descPh' },
};

export function IntakeForm({
  collections,
  first,
  ids,
  parent: initialParent,
  asked = false,
  onCancel,
  onCreated,
}: IntakeFormProps) {
  const [collection, setCollection] = useState(first);
  const [parent, setParent] = useState(initialParent);
  const offered = (into: CollectionView, under = parent) =>
    intakeTypes(into, parentType(collections, under));
  const [type, setType] = useState(() => offered(first)[0]);
  const types = offered(collection);
  const [values, setValues] = useState(() => (type ? initialValues(type) : {}));
  const [files, setFiles] = useState<FileDraft[]>([]);
  const [moreOpen, setMoreOpen] = useState(false);
  const [posting, setPosting] = useState(false);
  const [created, setCreated] = useState<string>();
  const [error, setError] = useState<string>();
  const preview = useRef<HTMLDivElement>(null);
  const alive = useRef(true);
  useEffect(
    () => () => {
      alive.current = false;
    },
    [],
  );
  const start = type ? startOf(type, values) : undefined;

  const rolesOf = (name: string) => (type ? rolesFor(type, name) : []);
  // On a Studio board that is part of another ("Cada Cambio se divide en Tareas de repo"): the
  // parent is "Parte de", and a split that says always needs one before Crear.
  const app = useApp();
  // The files are kept on the device while the page is open; closing it lets go of them.
  const place = initialParent?.id ?? '';
  // The key of a create with no answer is kept too: the same item sent again, a reload later, is
  // made once (attempts.ts). Anything the person changes is another send.
  const sendBox = place === '' ? 'new' : `new.${place}`;
  const otherSend = () => dropAttempt(app.project?.id, sendBox);
  const edited = () => {
    setTouched(true);
    otherSend();
  };
  const lost = useKeptFiles({
    project: app.project?.id,
    surface: 'new',
    boxes: { [place]: files },
    place,
    // Once the item is made the form is on its way out: nothing more comes into it.
    shows: created === undefined,
    change: (_, to) =>
      setFiles((current) =>
        to(current).map((draft) => {
          const roles = rolesOf(draft.file.name);
          return roles.includes(draft.role) ? draft : { ...draft, role: firstRole(roles) };
        }),
      ),
  });
  // What was typed and chosen is kept as the files are, and comes back once the project is known,
  // only where the person has put nothing since.
  const wordsAt =
    app.project === undefined ? undefined : newWordsKey(app.project.id, initialParent?.id);
  const [restored, setRestored] = useState<string>();
  // The person changed something: from then on what the form holds is what is kept.
  const [touched, setTouched] = useState(false);
  const picked = useRef(false);
  // The item it was part of, until it is among the choices again.
  const awaited = useRef<string | undefined>(undefined);
  // One that came back into a folded field is shown, or it would go unseen with the item.
  const unfold = (kind: TypeView | undefined, next: FormValues) => {
    const blank: FormValues = kind ? initialValues(kind) : {};
    const folded = kind ? intakeParts(intakeSlots(kind)).more : [];
    if (folded.some(({ field }) => next[field.name] !== blank[field.name])) setMoreOpen(true);
  };
  if (wordsAt !== undefined && restored !== wordsAt) {
    setRestored(wordsAt);
    const left = readNewWords(wordsAt);
    if (left) {
      const board =
        asked || picked.current ? undefined : collections.find(({ name }) => name === left.board);
      const into = board ?? collection;
      const there = left.boards[into.name];
      const kind =
        offered(into).find(({ name }) => name === there?.type) ?? (board ? offered(into)[0] : type);
      const kept = keptValues(left, into.name, kind);
      const next: FormValues = kind ? initialValues(kind) : {};
      for (const { name } of kind?.fields ?? []) {
        const typed = values[name] ?? '';
        const was = type ? (initialValues(type)[name] ?? '') : '';
        const word = typed !== was ? typed : kept[name];
        if (word !== undefined) next[name] = word;
      }
      setCollection(into);
      setType(kind);
      setValues(next);
      unfold(kind, next);
      if (initialParent === undefined) awaited.current = there?.partOf;
    }
  }
  const summaries = boardsOf(useBoards(app.version));
  const here = boardOfCollection(summaries, collection.name);
  const parentBoard = here
    ? summaries.find((b) => b.id !== here.id && b.definition.split?.board === here.id)
    : undefined;
  const needsParent = !!parentBoard?.definition.split?.always && !!parentBoard.collection;
  const parentChoices = needsParent
    ? app.all.filter((x) => x.collection === parentBoard?.collection && !x.closes).slice(0, 12)
    : [];
  const back = parent ? undefined : parentChoices.find(({ id }) => id === awaited.current);
  useEffect(() => {
    if (!back) return;
    awaited.current = undefined;
    const { id, title, type, collection } = back;
    setParent({ id, title, type, collection });
  }, [back]);
  // What the page has on screen is what closing it takes.
  useEffect(() => {
    if (wordsAt === undefined || restored !== wordsAt) return;
    showedNewWords(app.project?.id, initialParent?.id, collection.name, type);
  }, [wordsAt, restored, collection, type, app.project?.id, initialParent]);
  useEffect(() => {
    if (!touched || wordsAt === undefined || restored !== wordsAt || created !== undefined) return;
    keepNewWords(wordsAt, {
      board: collection.name,
      type: type?.name,
      values,
      partOf: initialParent ? undefined : (parent?.id ?? awaited.current),
    });
  }, [touched, wordsAt, restored, created, collection, type, values, parent, initialParent]);
  const live = useStudioBoard(collection.name)?.live;
  const landing = type ? landingOf(type, values, live) : undefined;
  const blocked =
    type === undefined
      ? undefined
      : createBlocked({
          missing: missingToCreate(type, values).map(
            (field) => fieldWord(type, field) ?? fieldLabel(field),
          ),
          parent:
            needsParent && !parent
              ? {
                  item: parentBoard?.item ?? '',
                  board: parentBoard?.name ?? '',
                  open: parentChoices.length,
                }
              : undefined,
        });
  const ready =
    type !== undefined &&
    canSubmit(type, values) &&
    !files.some(({ file }) => tooLarge(file)) &&
    !(needsParent && !parent);

  // Another type keeps the files, in a role it takes.
  const reset = (next: TypeView | undefined, board = collection.name) => {
    // What was typed for it on this board comes back with it.
    const fresh: FormValues = {
      ...(next ? initialValues(next) : {}),
      ...(wordsAt === undefined ? {} : keptValues(readNewWords(wordsAt), board, next)),
    };
    unfold(next, fresh);
    setType(next);
    setValues((was) => {
      const values = { ...fresh };
      // What you typed as the title and description stays.
      for (const k of ['title', 'description']) {
        const typed = was[k];
        if (k in values && typed) values[k] = typed;
      }
      return values;
    });
    setError(undefined);
    setFiles((current) =>
      current.map((draft) => {
        const roles = next ? rolesFor(next, draft.file.name) : [];
        return roles.includes(draft.role) ? draft : { ...draft, role: firstRole(roles) };
      }),
    );
  };

  const addFiles = (picked: File[]) => {
    otherSend();
    setFiles((current) =>
      withFiles(current, picked, (file) => firstRole(rolesOf(file.name)), keptKey),
    );
  };
  const setRole = (key: string, role: EvidenceRole) => {
    otherSend();
    setFiles((current) => current.map((draft) => (draft.key === key ? { ...draft, role } : draft)));
  };
  const removeFile = (key: string) => {
    otherSend();
    setFiles((current) => current.filter((draft) => draft.key !== key));
  };

  const choose = (name: string) => {
    const next = collections.find((candidate) => candidate.name === name) ?? first;
    picked.current = true;
    edited();
    setCollection(next);
    const there = wordsAt === undefined ? undefined : readNewWords(wordsAt)?.boards[next.name];
    if (!initialParent) awaited.current = there?.partOf;
    reset(offered(next).find((each) => each.name === there?.type) ?? offered(next)[0], next.name);
  };

  // Without the parent, the form offers only the types that stand alone.
  const unparent = () => {
    edited();
    setParent(undefined);
    const alone = offered(collection, undefined);
    if (!alone.some(({ name }) => name === type?.name)) reset(alone[0]);
  };

  const change = (name: string, value: string) => {
    edited();
    setValues((current: FormValues) => ({ ...current, [name]: value }));
  };

  const submit = () => {
    if (!ready || posting) return;
    setPosting(true);
    setError(undefined);
    const row = preview.current?.querySelector('.row');
    // What was marked on the pictures goes drawn on them, with its notes; the fields as typed.
    const key = attemptKey(
      app.project?.id,
      sendBox,
      JSON.stringify([
        collection.name,
        type.name,
        payloadOf(values),
        parent?.id ?? null,
        sendSignature(files),
        files.map(({ role }) => role),
      ]),
    );
    const create = async () => {
      const marked = await withMarks(files);
      return createItem(
        collection.name,
        type.name,
        payloadOf(values),
        parent?.id,
        files.map((draft, i) => ({
          ...draft,
          file: marked.files[i] as File,
          marks: marked.marks[i] ?? null,
        })),
        key,
      );
    };
    create().then(
      async (item) => {
        sentFiles(files.map((draft) => draft.key));
        dropAttempt(app.project?.id, sendBox);
        if (wordsAt !== undefined) sentNewWords(wordsAt, collection.name);
        setCreated(item.id);
        // A first step nobody reviews that it already had everything for: it starts at the next.
        const [first, second] = live?.steps ?? [];
        const at = positionOf(item.state);
        if (first?.skipWhenReady && second && !isClosed(at) && at.step === second.id)
          toast({ msg: t('bi.create.skipped', { step: second.name, first: first.name }) });
        const from = row?.getBoundingClientRect() ?? null;
        await landNewRow(item.id, from);
        if (alive.current) onCreated(item.id, from);
      },
      (failure: unknown) => {
        setPosting(false);
        setError(failure instanceof Error ? failure.message : t('common.failed'));
      },
    );
  };

  const slots = type ? intakeSlots(type) : [];
  const parts = intakeParts(slots);
  // Said once, under the fields, instead of under each one.
  const agentFills = slots.some(({ field }) => field.required === 'complete');
  const control = ({ field, at }: (typeof slots)[number]) => {
    const own = OWN_WORDS[field.name];
    return (
      <div key={`${collection.name}:${type?.name}:${field.name}`} data-c="" className="fwrap">
        <FieldControl
          slot={slotData(at)}
          id={`intake-${field.name}`}
          field={field}
          value={values[field.name] ?? ''}
          disabled={posting}
          onChange={(value) => change(field.name, value)}
          label={own ? t(own.label) : fieldWord(type, field.name)}
          placeholder={own ? t(own.ph) : undefined}
          word={(v) => valueWord(type, field.name, v)}
          hinted={false}
        />
      </div>
    );
  };
  const step = type && landing ? stateWord(type, landing.state) : '';
  const lede =
    type && landing
      ? ledeOf({ board: collection.name, parent: parent?.id, part: !!here, landing, step })
      : '';
  // The row shows the first one-line choice made (a category) and the severity.
  const sevField = slots.find(({ field }) => field.module === 'severity')?.field;
  const level = sevField ? (sevField.values ?? []).indexOf(values[sevField.name] ?? '') + 1 : 0;
  const tagField = slots.find(
    ({ field }) =>
      field.module === 'enum' && values[field.name] && values[field.name] !== field.default,
  )?.field;

  return (
    <form
      className="intake"
      aria-label={t('app.newItem')}
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
      onPaste={(event) => {
        const pasted = [...event.clipboardData.files];
        if (pasted.length === 0 || posting) return;
        event.preventDefault();
        addFiles(pasted);
      }}
    >
      <Swap k={lede} as="p" className="lede" dy={3}>
        <span data-c="">{lede}</span>
      </Swap>
      {parent ? (
        <div className="ffield" data-c="">
          <span className="flab">{here ? t('bi.partOf') : t('intake.childOf')}</span>
          <div className="chips">
            <ChipButton
              on
              disabled={posting}
              onClick={unparent}
              aria-label={t('intake.unparent', { id: parent.id })}
            >
              <span className="id">{parent.id}</span> {parent.title}
              <Icon name="x" />
            </ChipButton>
          </div>
        </div>
      ) : null}
      {needsParent && !parent ? (
        <div className="ffield" data-c="">
          <span className="flab" id="intake-partof">
            {t('bi.partOf')}
          </span>
          {parentChoices.length ? (
            <fieldset className="chips" aria-labelledby="intake-partof">
              {parentChoices.map((x) => (
                <ChipButton
                  key={x.id}
                  disabled={posting}
                  onClick={() => {
                    edited();
                    setParent({ id: x.id, title: x.title, type: x.type, collection: x.collection });
                  }}
                >
                  <span className="id">{x.id}</span> {x.title}
                </ChipButton>
              ))}
            </fieldset>
          ) : null}
          <p className="fnote">
            {parentChoices.length
              ? t('bi.create.pickParent', { item: parentBoard?.item ?? '' })
              : t('bi.create.noParent', { board: parentBoard?.name ?? '' })}
          </p>
        </div>
      ) : null}
      <div className="ffield" data-c="">
        <span className="flab" id="intake-board">
          {t('intake.board')}
        </span>
        <fieldset className="chips" aria-labelledby="intake-board">
          {collections.map(({ name }) => (
            <ChipButton
              key={name}
              on={name === collection.name}
              disabled={posting}
              onClick={() => choose(name)}
            >
              {name}
            </ChipButton>
          ))}
        </fieldset>
      </div>
      {parent && types.length === 0 ? (
        <p className="fnote">{t('intake.noTypes', { id: parent.id })}</p>
      ) : null}
      {types.length > 1 ? (
        <div className="ffield" data-c="">
          <span className="flab" id="intake-type">
            {t('intake.type')}
          </span>
          <fieldset className="chips" aria-labelledby="intake-type">
            {types.map((each) => (
              <ChipButton
                key={each.name}
                on={each.name === type?.name}
                disabled={posting}
                onClick={() => {
                  edited();
                  reset(each);
                }}
              >
                {typeWord(each, each.name)}
              </ChipButton>
            ))}
          </fieldset>
        </div>
      ) : null}
      {parts.shown.map(control)}
      {parts.more.length > 0 ? (
        <div className="ffield fmore" data-c="">
          <span className="flab" />
          <div className="fctl">
            <button
              type="button"
              className="ghost-btn"
              aria-expanded={moreOpen}
              onClick={() => setMoreOpen((o) => !o)}
            >
              {moreOpen ? t('intake.fewer') : t('intake.more', { count: parts.more.length })}
            </button>
          </div>
        </div>
      ) : null}
      {moreOpen ? parts.more.map(control) : null}
      {agentFills ? (
        <p className="fnote" data-c="">
          {t('intake.agentFills')}
        </p>
      ) : null}
      {type && landing ? (
        <LandsAs
          list={preview}
          id={created ?? nextId(collection.prefix, ids)}
          title={(values.title ?? '').trim()}
          state={step}
          landing={landing}
          field={tagField ? valueWord(type, tagField.name, values[tagField.name] ?? '') : undefined}
          level={level > 0 ? level : undefined}
        />
      ) : null}
      {type ? (
        <div data-c="" className="fwrap">
          <IntakeFiles
            drafts={files}
            lost={lost}
            roles={rolesOf}
            disabled={posting}
            onAdd={addFiles}
            onRole={setRole}
            onRemove={removeFile}
            onMarks={(key, marking) => {
              otherSend();
              setFiles((current) =>
                current.map((draft) => (draft.key === key ? { ...draft, marking } : draft)),
              );
            }}
          />
        </div>
      ) : null}
      {start?.incomplete ? <p className="fnote">{startMessage(start, type)}</p> : null}
      <OrbBand className="fbtns" data-c="">
        <Button
          type="submit"
          variant="primary"
          disabled={!ready || posting}
          aria-describedby="intake-why"
        >
          {t(posting ? 'intake.creating' : 'intake.create')}
        </Button>
        <Button variant="quiet" disabled={posting} onClick={onCancel}>
          {t('common.cancel')}
        </Button>
        <span className="hint" id="intake-why" aria-live="polite">
          {(!posting && blocked) || t('intake.hint', { board: collection.name })}
        </span>
      </OrbBand>
      {error ? (
        <p className="action-error" role="alert">
          {error}
        </p>
      ) : null}
    </form>
  );
}

type NewItemFormProps = {
  // The board it starts in (an empty board's "Nuevo ítem en…", a rail "+"); else the first one.
  board?: string | undefined;
  // Set by "+ hijo": the form starts in the parent's board.
  parent?: IntakeParent | undefined;
  onCancel: () => void;
  // The quick note went, which closes the page too, when that is not the person closing it.
  onNoteSent?: () => void;
  onCreated: (id: string, from: DOMRect | null) => void;
};

export function NewItemForm({ board, parent, onCancel, onNoteSent, onCreated }: NewItemFormProps) {
  const app = useApp();
  const collections = app.collections;
  const summaries = boardsOf(useBoards(app.version));
  // A part's Crear names the board it lands on (Tareas de repo), not its parent's; else the board on
  // screen, else the person's own first board before the built-in Pedidos.
  const first = startCollection(collections, {
    asked: board ?? parent?.collection,
    onScreen: app.route.view === 'board' ? app.route.board : undefined,
    builtins: new Set(summaries.flatMap((b) => (b.builtin && b.collection ? [b.collection] : []))),
  });
  // Two ways in: a note in your own words that lands in the Bandeja (the first, on the phone and the
  // desk, D-37e7ce), or the board's form. A child of an item, or a board asked for, is the form's.
  const [mode, setMode] = useState<'note' | 'board'>(
    parent === undefined && board === undefined ? 'note' : 'board',
  );
  const canNote = parent === undefined;
  // Once the note has been shown it is kept while the board's form is looked at, so what was typed
  // is still there on the way back.
  const [noteSeen, setNoteSeen] = useState(mode === 'note');
  return (
    <div className="nform">
      <div className="sheet-bar" data-c="">
        <div className="crumb">
          <Icon name="plus" />
          <span>{t('app.newItem')}</span>
        </div>
        <div className="bar-r">
          <GhostButton onClick={onCancel}>{t('common.close')}</GhostButton>
        </div>
      </div>
      {/* «Anotar idea» opens it on the note: the title says what the person asked for (D-073f7f) */}
      <h1 data-c="">{canNote && mode === 'note' ? t('bandeja.mode.note') : t('app.newItem')}</h1>
      {canNote ? (
        <Seg
          className="bn-mode"
          label={t('bandeja.mode')}
          value={mode}
          onChange={(next) => {
            setMode(next);
            if (next === 'note') setNoteSeen(true);
          }}
          options={[
            { value: 'note', label: t('bandeja.mode.note') },
            { value: 'board', label: t('bandeja.mode.board') },
          ]}
        />
      ) : null}
      {canNote && noteSeen ? (
        <div hidden={mode !== 'note'}>
          <NoteCapture
            autoFocus
            onSent={(how, ref) => {
              toast({
                msg: t(how === 'queued' ? 'bandeja.queued' : 'bandeja.saved'),
                ...(ref
                  ? {
                      action: {
                        label: t('bandeja.see'),
                        run: () => app.go({ view: 'hablar', bandeja: ref }),
                      },
                    }
                  : {}),
              });
              (onNoteSent ?? onCancel)();
            }}
          />
        </div>
      ) : null}
      {canNote && mode === 'note' ? null : first ? (
        <IntakeForm
          collections={collections}
          first={first}
          ids={app.all.map((each) => each.id)}
          parent={parent}
          asked={board !== undefined || parent !== undefined}
          onCancel={onCancel}
          onCreated={onCreated}
        />
      ) : app.items.status === 'loading' ? (
        <p className="lede">{t('common.loading')}</p>
      ) : (
        <p className="lede">
          {tx('intake.noCollections', { command: <code>otea board add &lt;name&gt;</code> })}
        </p>
      )}
    </div>
  );
}
