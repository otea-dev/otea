// «Accesos», folded under the invitations: the passkeys that get into the panel, one more for this
// device, and the way out.

import { date, enterAgain, h, loading, unread, withSession } from './dom.js';
import { call, checkAgain, register, supported, UNSUPPORTED, whyNot } from './passkey.js';

// Adding is left for a new tap after getting in or checking again: a browser may refuse a second
// passkey prompt in one tap. True when that was done.
async function readyToAdd(error) {
  if (error.message === 'signed_out') return enterAgain();
  if (error.message !== 'check_required') return false;
  try {
    await checkAgain();
  } catch (second) {
    if (second.message !== 'signed_out') throw second;
    return enterAgain();
  }
  return true;
}

// Removing asks for a passkey check of the last five minutes, and then has no prompt of its own.
async function checked(change) {
  try {
    return await withSession(change);
  } catch (error) {
    if (error.message !== 'check_required') throw error;
    await withSession(checkAgain);
    return withSession(change);
  }
}

const used = ({ createdAt, lastUsedAt }) =>
  `Agregado el ${date(createdAt)} · ` +
  (lastUsedAt ? `usado el ${date(lastUsedAt)}` : 'sin usar todavía');

export function access(view) {
  const list = h('div', {}, loading());
  const problem = h('p', { class: 'problem', role: 'alert' });

  const row = (passkey, only) => {
    const item = h('li', { tabindex: '-1' });
    const plain = () => {
      const remove = h(
        'button',
        {
          type: 'button',
          class: 'button',
          'aria-label': `Quitar el acceso de ${passkey.name}`,
          onclick: confirm,
        },
        'Quitar',
      );
      item.replaceChildren(
        h(
          'div',
          {},
          h('h2', {}, passkey.name),
          h('p', { class: 'quiet' }, used(passkey)),
          passkey.current ? h('p', { class: 'quiet' }, 'Con este entraste') : '',
          only ? h('p', { class: 'quiet' }, 'Es tu único acceso') : '',
        ),
        only ? '' : remove,
      );
      return remove;
    };
    const confirm = () => {
      const failed = h('p', { class: 'problem', role: 'alert' });
      const yes = h('button', { type: 'button', class: 'button danger' }, 'Quitar acceso');
      const no = h(
        'button',
        { type: 'button', class: 'button', onclick: () => plain().focus() },
        'Cancelar',
      );
      yes.addEventListener('click', async () => {
        yes.disabled = no.disabled = true;
        try {
          await checked(() => call('/admin/auth/remove', { id: passkey.id }));
          // Its sessions ended with it, and this one is one of them.
          if (passkey.current) return location.assign('/admin');
          await read();
        } catch (error) {
          yes.disabled = no.disabled = false;
          failed.textContent = `No se quitó. ${whyNot(error)}`;
        }
      });
      item.replaceChildren(
        h(
          'div',
          { class: 'confirm' },
          h('h2', {}, `¿Quitar ${passkey.name}?`),
          h(
            'p',
            {},
            'Ese acceso deja de entrar y las sesiones que abrió se cierran.' +
              (passkey.current ? ' Vas a salir del panel.' : ''),
          ),
          h('div', { class: 'pair' }, yes, no),
          failed,
        ),
      );
      no.focus();
    };
    plain();
    return item;
  };

  const read = async () => {
    try {
      const { passkeys } = await withSession(() => call('/admin/auth/passkeys'));
      if (!view.alive) return;
      list.replaceChildren(
        h(
          'ul',
          { class: 'people' },
          passkeys.map((each) => row(each, passkeys.length === 1)),
        ),
      );
    } catch (error) {
      if (!view.alive) return;
      list.replaceChildren(unread(error, read));
    }
  };

  const add = h('button', { type: 'button', class: 'button' }, 'Agregar este dispositivo');
  const done = h('p', { class: 'quiet', role: 'status' });
  add.addEventListener('click', async () => {
    problem.textContent = done.textContent = '';
    if (!supported()) {
      problem.textContent = UNSUPPORTED;
      return;
    }
    add.disabled = true;
    try {
      await register('add');
      await read();
    } catch (error) {
      try {
        if (await readyToAdd(error)) done.textContent = 'Confirmado. Toca Agregar otra vez.';
        else problem.textContent = `No se agregó. ${whyNot(error)}`;
      } catch (second) {
        problem.textContent = `No se agregó. ${whyNot(second)}`;
      }
    }
    add.disabled = false;
  });

  const leave = h('button', { type: 'button', class: 'button' }, 'Salir');
  leave.addEventListener('click', async () => {
    problem.textContent = '';
    try {
      await call('/admin/auth/sign-out', {});
      location.assign('/admin');
    } catch (error) {
      problem.textContent = `No se cerró la sesión. ${whyNot(error)}`;
    }
  });

  const fold = h(
    'details',
    { class: 'closed access' },
    h('summary', {}, 'Accesos'),
    h('p', { class: 'quiet' }, 'Las passkeys que entran a este panel.'),
    list,
    h('div', { class: 'pair' }, add, leave),
    done,
    problem,
  );
  fold.addEventListener('toggle', () => fold.open && read());
  return fold;
}
