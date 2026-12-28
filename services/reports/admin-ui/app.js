// The panel's addresses: the list, one comment, the invitations. A real address each, so the back
// button and a reload work.

import { h } from './dom.js';
import { showInvitations } from './invitations.js';
import { showList } from './list.js';
import { showReport } from './report.js';

const main = document.getElementById('main');
// Set by each view; a later view replaces what an earlier one was waiting for.
let current = { alive: false };

function viewOf(path) {
  const report = /^\/admin\/comentarios\/([1-9]\d*)$/.exec(path)?.[1];
  if (report) return { place: 'reports', title: `Comentario #${report}`, number: Number(report) };
  if (path === '/admin/invitaciones') return { place: 'invitations', title: 'Invitaciones' };
  return { place: 'reports', title: 'Comentarios' };
}

function render(focus) {
  current.alive = false;
  const view = { alive: true, main: h('div', { class: 'view' }) };
  current = view;
  const { place, title, number } = viewOf(location.pathname);
  document.title = `${title} · Otea`;
  for (const link of document.querySelectorAll('[data-place]')) {
    if (link.dataset.place === place) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  main.replaceChildren(view.main);
  if (number) showReport(view, number);
  else if (place === 'invitations') showInvitations(view);
  else showList(view);
  if (focus) main.focus({ preventScroll: true });
}

document.addEventListener('click', (event) => {
  const link = event.target.closest?.('a[href]');
  if (!link || link.target || event.defaultPrevented || event.button !== 0) return;
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  const url = new URL(link.href);
  if (
    url.origin !== location.origin ||
    !/^\/admin(\/invitaciones|\/comentarios\/\d+)?$/.test(url.pathname)
  ) {
    return;
  }
  event.preventDefault();
  if (url.pathname !== location.pathname) {
    history.pushState({ inside: true }, '', url.pathname);
    scrollTo(0, 0);
  }
  render(true);
});

addEventListener('popstate', () => render(true));
render(false);
