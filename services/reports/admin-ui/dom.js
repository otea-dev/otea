// What the three views share. Text from anyone goes in as text nodes: nothing here reads HTML.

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

export class Failed extends Error {
  constructor(status, body) {
    super(body?.error ?? 'network');
    this.status = status;
    this.body = body ?? {};
  }
}

export async function api(path, body) {
  let response;
  try {
    response = await fetch(`/admin/api/${path}`, {
      redirect: 'manual',
      ...(body === undefined
        ? {}
        : {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(body),
          }),
    });
  } catch {
    throw new Failed(0);
  }
  // Access answers a session that ran out by sending the request to its login.
  if (response.type === 'opaqueredirect') throw new Failed(401);
  const given = await response.json().catch(() => undefined);
  if (!response.ok || given === undefined) throw new Failed(response.status, given);
  return given;
}

export function why(error) {
  if (error.status === 0) return 'No hay conexión con el servicio.';
  if (error.status === 401 || error.status === 403) {
    return 'Tu sesión caducó. Recarga la página para volver a entrar.';
  }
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
