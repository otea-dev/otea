// One comment: what the person sent, and what they will be told. What is typed and not saved is
// kept for this tab, through the back button and a reload.

import { age, api, h, KINDS, loading, SYSTEMS, said, unread, why } from './dom.js';
import { halfSaid, merge, restore, same, savedOf, takesVersion, unknownWrite } from './logic.js';
import { call } from './passkey.js';

const STATES = [
  ['received', 'Recibido'],
  ['in_progress', 'En curso'],
  ['done', 'Listo'],
  ['not_planned', 'No se hará'],
];

const PLACES = {
  app: 'desde la app de escritorio',
  browser: 'desde el navegador',
  phone: 'desde el teléfono',
};

const PROBLEMS = {
  bad_version: 'Escribe la versión con tres números, por ejemplo 0.38.0.',
  reason_needed: '«No se hará» necesita un motivo: escríbelo en la respuesta.',
  reply_too_long: 'La respuesta pasa de 500 caracteres.',
};

const STEPS = {
  reply: () => 'publicar la respuesta',
  add_label: (name) => `poner la etiqueta «${name}»`,
  remove_label: (name) => `quitar la etiqueta «${name}»`,
  patch: () => 'cambiar el estado del issue',
};

const REPLY_LENGTH = 500;
const KEY = 'otea-panel-draft-';
// For a browser that keeps nothing.
const memory = new Map();

const stored = {
  get(number) {
    try {
      const value = JSON.parse(sessionStorage.getItem(KEY + number));
      // Also after a reload: closing the tab still warns of it.
      if (value) memory.set(number, value);
    } catch {
      // Kept in memory.
    }
    return memory.get(number);
  },
  set(number, value) {
    if (value) memory.set(number, value);
    else memory.delete(number);
    try {
      if (value) sessionStorage.setItem(KEY + number, JSON.stringify(value));
      else sessionStorage.removeItem(KEY + number);
    } catch {
      // Kept in memory.
    }
  },
};

// Whether something typed about it is still not saved, over how it stands now.
export const draftKept = ({ number, standing }) =>
  restore(stored.get(number), savedOf(standing)) !== undefined;

addEventListener('beforeunload', (event) => {
  if (memory.size) event.preventDefault();
});

export async function showReport(view, number) {
  const back = h('a', { class: 'back', href: '/admin' }, '← Comentarios');
  const holder = h('div', {}, loading());
  view.main.append(back, holder);
  try {
    const { report, versions } = await api(`reports/${number}`);
    if (view.alive) holder.replaceWith(page(view, report, versions));
  } catch (error) {
    if (!view.alive) return;
    holder.replaceChildren(
      unread(error, () => {
        view.main.replaceChildren();
        showReport(view, number);
      }),
    );
  }
}

function sent(report) {
  const where = [SYSTEMS[report.platform], PLACES[report.from]].filter(Boolean).join(', ');
  const facts = [
    report.person,
    where,
    report.otea ? `Otea ${report.otea}` : '',
    age(report.createdAt, true),
  ].filter(Boolean);
  const data = [
    ['Sistema', report.system],
    ['Ventana', report.window],
    ['Página', report.page],
  ].filter(([, value]) => value);
  // The title is the text's first line: it is not said twice. A title cut short leaves it whole.
  const [first, ...rest] = report.text.split('\n');
  const words =
    first.replace(/\s+/g, ' ').trim() === report.title ? rest.join('\n').trim() : report.text;
  return h(
    'article',
    { class: 'sent' },
    h('h1', {}, report.title),
    h(
      'p',
      { class: 'facts' },
      h('strong', {}, KINDS[report.kind]),
      facts.map((fact) => ` · ${fact}`),
    ),
    words ? h('p', { class: 'words' }, words) : null,
    data.length
      ? h(
          'dl',
          {},
          data.map(([name, value]) => h('div', {}, h('dt', {}, name), h('dd', {}, value))),
        )
      : null,
    report.errors
      ? h('details', {}, h('summary', {}, 'Últimos errores'), h('pre', {}, report.errors))
      : null,
    report.pictures.length
      ? h(
          'ul',
          { class: 'pictures' },
          report.pictures.map(({ path, marks }, at) => {
            const address = `/admin/api/${path}`;
            const label = `Imagen ${at + 1} de ${report.pictures.length}`;
            return h(
              'li',
              {},
              h(
                'a',
                { href: address, target: '_blank', rel: 'noopener' },
                h('img', { src: address, alt: `${label}. Abrir en grande`, loading: 'lazy' }),
              ),
              marks ? h('p', { class: 'marks' }, marks) : null,
            );
          }),
        )
      : null,
    h(
      'a',
      { class: 'github', href: report.url, target: '_blank', rel: 'noopener noreferrer' },
      `Ver en GitHub, #${report.number}`,
    ),
  );
}

function page(view, first, versions) {
  let report = first;
  let saved = savedOf(report.standing);
  const kept = stored.get(report.number);
  const restored = restore(kept, saved);
  // Nothing of it is left to save: it is put away, with no word of it.
  if (kept && !restored) stored.set(report.number, undefined);
  let draft = restored ?? { ...saved };
  let saving = false;
  // A save whose outcome is not known: nothing here is said to be how it stands.
  let unsure = false;
  let asked = 0;
  let timer;

  const name = report.person;
  const radios = STATES.map(([value, label]) =>
    h(
      'label',
      {},
      h('input', { type: 'radio', name: 'state', value, onchange: () => change({ state: value }) }),
      h('span', {}, label),
    ),
  );
  const version = h('input', {
    id: 'version',
    type: 'text',
    inputmode: 'decimal',
    autocomplete: 'off',
    maxlength: '20',
    placeholder: '0.0.0',
    oninput: () => change({ version: version.value }),
  });
  const versionLabel = h('label', { for: 'version' });
  const chips = h(
    'div',
    { class: 'chips', role: 'group', 'aria-label': 'Versiones ya usadas' },
    versions.slice(0, 6).map((each) =>
      h(
        'button',
        {
          type: 'button',
          onclick: () => {
            version.value = each;
            change({ version: each });
          },
        },
        each,
      ),
    ),
  );
  const versionRow = h('div', { class: 'version' }, versionLabel, version, chips);
  const reply = h('textarea', {
    id: 'reply',
    rows: '4',
    maxlength: String(REPLY_LENGTH),
    oninput: () => change({ reply: reply.value }),
  });
  const replyLabel = h('label', { for: 'reply' });
  const count = h('p', { class: 'count' });
  const seenState = h('strong', {});
  const seenReply = h('p', {});
  const problem = h('p', { class: 'problem', role: 'status' });
  const preview = h(
    'div',
    { class: 'preview', 'aria-live': 'polite' },
    h('span', {}, `Así lo verá ${name} en Otea`),
    seenState,
    seenReply,
  );
  const save = h('button', { type: 'submit', class: 'button primary' }, 'Guardar');
  const note = h('div', { class: 'note', role: 'status' });
  const outcome = h('div', { class: 'outcome', role: 'status' });

  const show = (standing) => {
    seenState.textContent = said(standing);
    seenReply.textContent = standing.reply ?? '';
  };

  const look = () => {
    clearTimeout(timer);
    const mine = ++asked;
    if (same(draft, saved)) {
      show(report.standing);
      problem.textContent = '';
      preview.removeAttribute('aria-busy');
      return;
    }
    preview.setAttribute('aria-busy', 'true');
    timer = setTimeout(async () => {
      try {
        // Nobody asked for this one: a session that ended is said here, and Guardar asks to get in.
        const given = await call('/admin/api/preview', { facts: report.facts, draft });
        if (mine !== asked || !view.alive) return;
        if (given.standing) show(given.standing);
        else {
          seenState.textContent = 'Falta corregir lo de abajo';
          seenReply.textContent = '';
        }
        problem.textContent = PROBLEMS[given.problem] ?? '';
      } catch (error) {
        if (mine !== asked || !view.alive) return;
        seenState.textContent = 'No se pudo calcular';
        seenReply.textContent = '';
        problem.textContent = why(error);
      }
      preview.removeAttribute('aria-busy');
    }, 180);
  };

  const keep = () => {
    stored.set(report.number, same(draft, saved) ? undefined : { draft, saved, seen: report.seen });
  };

  // Puts the draft on the page.
  const fill = () => {
    for (const radio of radios) {
      const input = radio.firstChild;
      input.checked = input.value === draft.state;
    }
    if (version.value !== draft.version) version.value = draft.version;
    if (reply.value !== draft.reply) reply.value = draft.reply;
    versionRow.hidden = !takesVersion(draft.state);
    versionLabel.textContent = draft.state === 'done' ? 'Sale en' : 'Previsto para';
    for (const chip of chips.children) {
      chip.setAttribute('aria-pressed', String(chip.textContent === draft.version));
    }
    replyLabel.textContent = `Respuesta para ${name} (${
      draft.state === 'not_planned' ? 'obligatoria, di por qué' : 'opcional'
    })`;
    count.textContent = `${[...draft.reply].length} de ${REPLY_LENGTH}`;
    save.disabled = saving || unsure || same(draft, saved);
    save.textContent = saving ? 'Guardando' : 'Guardar';
    preview.hidden = unsure;
  };

  const change = (part) => {
    draft = { ...draft, ...part };
    if (!unsure) outcome.replaceChildren();
    fill();
    keep();
    look();
  };

  const discard = () => {
    draft = { ...saved };
    note.replaceChildren();
    change({});
  };

  if (restored) {
    note.append(
      h(
        'p',
        {},
        kept.seen === report.seen
          ? 'Tienes cambios sin guardar.'
          : 'El comentario cambió desde que escribiste esto. Revisa antes de guardar.',
      ),
      h('button', { type: 'button', class: 'button', onclick: discard }, 'Descartar'),
    );
  }

  // Takes what was just read as what is saved. What the owner had not touched follows it.
  const take = (next) => {
    const before = saved;
    report = next;
    saved = savedOf(next.standing);
    draft = merge(before, draft, saved);
  };

  const tell = (kind, ...lines) =>
    outcome.replaceChildren(
      h(
        'div',
        { class: kind, ...(kind === 'bad' ? { role: 'alert' } : {}) },
        lines.filter(Boolean).map((line) => h('p', {}, line)),
      ),
    );

  // Says that it is not known how it stands, and offers to read it again. Guardar waits for that;
  // what was typed is kept, and comes back over what is read.
  const doubt = (...lines) => {
    unsure = true;
    tell('bad', ...lines);
    outcome.firstChild.append(
      h(
        'button',
        {
          type: 'button',
          class: 'button',
          onclick: () => {
            view.main.replaceChildren();
            showReport(view, report.number);
          },
        },
        'Recargar este comentario',
      ),
    );
  };

  const submit = async (event) => {
    event.preventDefault();
    if (saving || same(draft, saved)) return;
    saving = true;
    note.replaceChildren();
    outcome.replaceChildren();
    fill();
    const wanted = { ...draft };
    try {
      const given = await api(`reports/${report.number}`, { ...wanted, seen: report.seen });
      // What was typed while it was on its way stays, as not saved. A view left meanwhile may
      // have had it typed in a later one.
      const later = view.alive ? draft : (stored.get(report.number)?.draft ?? wanted);
      report = given.report;
      saved = savedOf(report.standing);
      draft = merge(wanted, later, saved);
      keep();
      tell(
        'good',
        `Guardado. ${name} lo ve como «${said(report.standing)}».`,
        same(draft, saved) ? '' : 'Lo que escribiste mientras se guardaba sigue sin guardar.',
      );
    } catch (error) {
      const { body = {} } = error;
      if (body.report) take(body.report);
      if (body.error === 'stale') {
        tell(
          'bad',
          'No se guardó nada: cambió en GitHub desde que lo abriste.',
          `Ahora ${name} lo ve como «${said(report.standing)}». Revisa y guarda otra vez.`,
        );
      } else if (body.error === 'partial') {
        partial(body);
      } else if (unknownWrite(error.status, body)) {
        doubt('No se sabe si se guardó: la respuesta no llegó.');
      } else {
        tell('bad', PROBLEMS[body.error] ?? `No se guardó. ${why(error)}`);
      }
      // A view that was left keeps what was typed already.
      if (view.alive) keep();
    }
    saving = false;
    if (!view.alive) return;
    // The facts may be new: drawn again with the draft that is left.
    const next = sent(report);
    head.replaceWith(next);
    head = next;
    fill();
    look();
  };

  const partial = ({ done, failed, uncertain, report: read }) => {
    const words = (step) => STEPS[step.do](step.name);
    const did = done.length ? `Sí se hizo: ${done.map(words).join(', ')}.` : '';
    // Every step worked and only the reading back failed.
    if (!failed) {
      doubt('Se guardó, pero no se pudo leer cómo quedó.', did);
      return;
    }
    const lines = [
      halfSaid({ done, uncertain }),
      did,
      uncertain
        ? `No se sabe si se llegó a ${words(failed)}: GitHub no respondió.`
        : `Falló al ${words(failed)}.`,
    ];
    if (!read) doubt(...lines, 'Tampoco se pudo leer cómo está ahora.');
    else tell('bad', ...lines, `Ahora ${name} lo ve como «${said(report.standing)}».`);
  };

  let head = sent(report);
  const form = h(
    'form',
    { novalidate: true, onsubmit: submit },
    note,
    h('fieldset', { class: 'segmented states' }, h('legend', { class: 'sr' }, 'Estado'), radios),
    versionRow,
    h('div', { class: 'reply' }, replyLabel, reply, count),
    preview,
    problem,
    outcome,
    save,
  );
  fill();
  show(report.standing);
  if (!same(draft, saved)) look();
  return h('div', { class: 'detail enter' }, head, form);
}
