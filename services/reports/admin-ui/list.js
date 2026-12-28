// «Comentarios»: what waits for an answer first, what is under way, and what is closed, folded.

import { age, api, h, KINDS, loading, many, SYSTEMS, said, unread } from './dom.js';
import { answered, waits } from './logic.js';
import { draftKept } from './report.js';

const FILTERS = [
  ['all', 'Todo'],
  ['bug', 'Problemas'],
  ['suggestion', 'Ideas'],
  ['question', 'Dudas'],
];

// Each with what it says when empty; without it the section is not there then.
const SECTIONS = [
  ['Por responder', waits, 'Nada por responder.'],
  ['Respondidos', answered],
  ['En curso', ({ state }) => state === 'in_progress', 'Nada en curso.'],
];

let filter = 'all';
let closedOpen = false;
// The last read, shown at once on the way back while it is read again.
let last;

function row(report) {
  const { standing } = report;
  const facts = [
    report.person,
    SYSTEMS[report.platform],
    report.pictures ? many(report.pictures, 'imagen', 'imágenes') : '',
  ].filter(Boolean);
  const extra = [
    standing.state !== 'received' ? said(standing) : '',
    report.duplicate ? 'Cerrado como duplicado en GitHub' : '',
  ].filter(Boolean);
  return h(
    'li',
    {},
    h(
      'a',
      { class: 'row', href: `/admin/comentarios/${report.number}`, 'data-state': standing.state },
      h('i', { class: 'dot', 'aria-hidden': 'true' }),
      h('span', { class: 'title' }, report.title),
      h('span', { class: 'age' }, age(report.createdAt)),
      h(
        'span',
        { class: 'facts' },
        h('strong', {}, KINDS[report.kind]),
        facts.map((fact) => ` · ${fact}`),
      ),
      extra.length ? h('span', { class: 'stands' }, extra.join(' · ')) : null,
      draftKept(report) ? h('span', { class: 'unsaved' }, 'Tienes cambios sin guardar') : null,
    ),
  );
}

function sections({ reports, more }) {
  const shown = reports.filter((report) => filter === 'all' || report.kind === filter);
  if (!reports.length) {
    return [h('p', { class: 'empty' }, 'Todavía no llegó ningún comentario.')];
  }
  const open = SECTIONS.map(([name, holds, empty]) => {
    const rows = shown.filter((report) => holds(report.standing));
    if (!rows.length && !empty) return null;
    return h(
      'section',
      {},
      h('h2', {}, name, h('sup', {}, String(rows.length))),
      rows.length ? h('ul', { class: 'rows' }, rows.map(row)) : h('p', { class: 'none' }, empty),
    );
  });
  const closed = shown.filter((report) => ['done', 'not_planned'].includes(report.standing.state));
  return [
    ...open,
    closed.length
      ? h(
          'details',
          {
            class: 'closed',
            open: closedOpen,
            ontoggle: (event) => {
              closedOpen = event.target.open;
            },
          },
          h('summary', {}, `Cerrados · ${closed.length}`),
          h('ul', { class: 'rows' }, closed.map(row)),
        )
      : null,
    more
      ? h('p', { class: 'none' }, 'Se muestran los 300 más nuevos; los anteriores están en GitHub.')
      : null,
  ];
}

export async function showList(view) {
  const lead = h('p', { class: 'lead', role: 'status' });
  const body = h('div', { class: 'enter' });
  const draw = () => {
    const waiting = last.reports.filter((report) => waits(report.standing)).length;
    // A list that was cut counts only what it holds.
    const among = last.more ? ' entre los 300 más nuevos' : '';
    lead.textContent =
      waiting === 0
        ? `Nada espera tu respuesta${among}.`
        : `${many(waiting, 'espera', 'esperan')} tu respuesta${among}.`;
    body.replaceChildren(...sections(last).filter(Boolean));
  };
  const filters = h(
    'div',
    { class: 'segmented filters', role: 'group', 'aria-label': 'Filtrar por tipo' },
    FILTERS.map(([id, name]) =>
      h(
        'button',
        {
          type: 'button',
          'aria-pressed': String(filter === id),
          onclick: (event) => {
            filter = id;
            for (const each of filters.children) {
              each.setAttribute('aria-pressed', String(each === event.currentTarget));
            }
            if (last) draw();
          },
        },
        name,
      ),
    ),
  );
  view.main.append(h('h1', {}, 'Comentarios'), lead, filters, body);
  if (last) draw();
  else body.append(loading());

  const read = async () => {
    try {
      const given = await api('reports');
      if (!view.alive) return;
      last = given;
      draw();
    } catch (error) {
      if (!view.alive) return;
      last = undefined;
      lead.textContent = '';
      body.replaceChildren(
        unread(error, () => {
          body.replaceChildren(loading());
          read();
        }),
      );
    }
  };
  await read();
}
