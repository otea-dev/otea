// What the three views share. Text from anyone goes in as text nodes: nothing here reads HTML.

import { call, signIn, whyNot } from './passkey.js';

export function h(tag, props = {}, ...children) {
  const element = document.createElement(tag);
  for (const [name, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (name.startsWith('on')) element.addEventListener(name.slice(2), value);
    else if (name === 'value' || name === 'checked' || name === 'open') element[name] = value;
    else element.setAttribute(name, value === true ? '' : value);
  }
  element.append(...children.flat().filter((child) => child || child === 0));
  return element;
}

let entering;

// A session that ended while the page is open: asked to get in again over what is on screen, so
// nothing typed is lost. Resolves to whether it was done.
export function enterAgain() {
  entering ??= new Promise((done) => {
    const problem = h('p', { class: 'problem', role: 'alert' });
    const enter = h('button', { type: 'button', class: 'button primary' }, 'Entrar con passkey');
    const dialog = h(
      'dialog',
      { class: 'again', 'aria-labelledby': 'again' },
      h('h2', { id: 'again' }, 'Tu sesión terminó'),
      h('p', {}, 'Vuelve a entrar para seguir. Lo que escribiste sigue aquí.'),
      problem,
      h(
        'div',
        { class: 'pair' },
        enter,
        h('button', { type: 'button', class: 'button', onclick: () => dialog.close() }, 'Ahora no'),
      ),
    );
    enter.addEventListener('click', async () => {
      enter.disabled = true;
      problem.textContent = '';
      try {
        await signIn();
        dialog.close('in');
      } catch (error) {
        problem.textContent = whyNot(error);
        enter.disabled = false;
      }
    });
    dialog.addEventListener('close', () => {
      dialog.remove();
      entering = undefined;
      done(dialog.returnValue === 'in');
    });
    document.body.append(dialog);
    dialog.showModal();
  });
  return entering;
}

// What is asked again once the owner is back in: refused for lack of a session, it did nothing.
export async function withSession(ask) {
  try {
    return await ask();
  } catch (error) {
    if (error.message !== 'signed_out' || !(await enterAgain())) throw error;
    return ask();
  }
}

export const api = (path, body) => withSession(() => call(`/admin/api/${path}`, body));

export function why(error) {
  if (error.status === 0) return 'No hay conexión con el servicio.';
  if (error.status === 401) return 'Tu sesión terminó. Vuelve a entrar para seguir.';
  if (error.status === 404) return 'Eso no existe o ya no está.';
  if (error.message === 'unavailable') return 'GitHub no respondió. Prueba de nuevo en un momento.';
  return 'Algo falló en el servicio. Prueba de nuevo.';
}

export const KINDS = {
  bug: 'Problema',
  suggestion: 'Idea',
  question: 'Duda',
  comment: 'Comentario',
};
export const SYSTEMS = {
  windows: 'Windows',
  mac: 'Mac',
  linux: 'Linux',
  android: 'Android',
  ios: 'iPhone',
};

export const many = (count, one, more) => `${count} ${count === 1 ? one : more}`;

export function age(at, long = false) {
  const minutes = Math.floor((Date.now() - at) / 60_000);
  if (minutes < 1) return long ? 'hace un momento' : 'ahora';
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);
  if (days >= 30) return long ? `el ${date(at)}` : date(at);
  const said = hours < 1 ? `${minutes} min` : days < 1 ? `${hours} h` : many(days, 'día', 'días');
  return long ? `hace ${said}` : said;
}

export function date(at) {
  const sameYear = new Date(at).getFullYear() === new Date().getFullYear();
  return new Date(at).toLocaleDateString('es', {
    day: 'numeric',
    month: 'long',
    ...(sameYear ? {} : { year: 'numeric' }),
  });
}

// The words Otea itself shows for a state (ui/src/report/Mine.tsx).
export function said({ state, version }) {
  if (state === 'done') return version ? `Listo en ${version}` : 'Listo';
  if (state === 'in_progress') return version ? `En curso, para la ${version}` : 'En curso';
  return state === 'not_planned' ? 'No se hará' : 'Recibido';
}

export const loading = () =>
  h(
    'div',
    { class: 'loading', role: 'status' },
    h('span', { class: 'sr' }, 'Cargando'),
    [1, 2, 3].map(() => h('i', { 'aria-hidden': 'true' })),
  );

export const unread = (error, again) =>
  h(
    'div',
    { class: 'empty', role: 'alert' },
    h('p', {}, why(error)),
    h('button', { type: 'button', class: 'button', onclick: again }, 'Reintentar'),
  );
