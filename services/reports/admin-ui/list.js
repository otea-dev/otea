// «Comentarios»: what waits for an answer first, what is under way, and what is closed, folded.

import { age, api, h, KINDS, loading, many, SYSTEMS, said, unread } from './dom.js';
import { draftKept } from './report.js';

const FILTERS = [
  ['all', 'Todo'],
  ['bug', 'Problemas'],
  ['suggestion', 'Ideas'],
  ['question', 'Dudas'],
];

const SECTIONS = [
  ['Por responder', (state) => state === 'received'],
  ['En curso', (state) => state === 'in_progress'],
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
  const stands = standing.state !== 'received' ? said(standing) : '';
  const extra = [
    stands,
    report.duplicate ? 'Cerrado como duplicado en GitHub' : '',
    !stands && standing.reply ? 'Ya tiene respuesta' : '',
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
      draftKept(report.number)
        ? h('span', { class: 'unsaved' }, 'Tienes cambios sin guardar')
        : null,
    ),
  );
}

function sections({ reports, more }) {
  const shown = reports.filter((report) => filter === 'all' || report.kind === filter);
  if (!reports.length) {
    return [h('p', { class: 'empty' }, 'Todavía no llegó ningún comentario.')];
  }
  const open = SECTIONS.map(([name, holds]) => {
    const rows = shown.filter((report) => holds(report.standing.state));
    return h(
      'section',
      {},
      h('h2', {}, name, h('sup', {}, String(rows.length))),
      rows.length
        ? h('ul', { class: 'rows' }, rows.map(row))
        : h(
            'p',
            { class: 'none' },
            name === 'Por responder' ? 'Nada por responder.' : 'Nada en curso.',
          ),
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
    const waiting = last.reports.filter((report) => report.standing.state === 'received').length;
    lead.textContent =
      waiting === 0
        ? 'Nada espera tu respuesta.'
        : `${many(waiting, 'espera', 'esperan')} tu respuesta.`;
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
