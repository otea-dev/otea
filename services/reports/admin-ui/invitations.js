// «Invitaciones»: who may send comments. A code is shown once, and stays on the page until the
// owner says it is kept.

import { access } from './access.js';
import { api, date, h, loading, many, unread, why } from './dom.js';
import { unknownWrite } from './logic.js';

// The code just made, while it has not been put away: going to another place does not lose it.
let made;

addEventListener('beforeunload', (event) => {
  if (made) event.preventDefault();
});

function stands(invitation) {
  const comments = many(invitation.comments, 'comentario', 'comentarios');
  if (invitation.revokedAt) return `Anulada el ${date(invitation.revokedAt)} · ${comments}`;
  return invitation.lastUsedAt
    ? `La usó el ${date(invitation.lastUsedAt)} · ${comments}`
    : `Sin usar todavía · ${comments}`;
}

export async function showInvitations(view) {
  const card = h('div', { role: 'status' });
  const list = h('div', {}, loading());

  const drawCard = () => {
    if (!made) return card.replaceChildren();
    const copy = h('button', { type: 'button', class: 'button primary' }, 'Copiar código');
    const groups = made.code.split('-');
    const code = h(
      'p',
      { class: 'code' },
      groups.map((group, at) => h('span', {}, at < groups.length - 1 ? `${group}-` : group)),
    );
    copy.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(made.code);
        copy.textContent = 'Copiado';
      } catch {
        getSelection().selectAllChildren(code);
        copy.textContent = 'Cópialo a mano';
      }
    });
    card.replaceChildren(
      h(
        'div',
        { class: 'card' },
        h('p', { class: 'who' }, `Código para ${made.name}`),
        code,
        h('p', { class: 'quiet' }, 'Se muestra solo ahora. Si se pierde, anúlalo y crea otro.'),
        h(
          'div',
          { class: 'pair' },
          copy,
          h(
            'button',
            {
              type: 'button',
              class: 'button',
              onclick: () => {
                made = undefined;
                drawCard();
                name.focus();
              },
            },
            'Ya lo guardé',
          ),
        ),
      ),
    );
  };

  const row = (invitation) => {
    const item = h('li', {
      class: invitation.revokedAt ? 'revoked' : '',
      'data-id': invitation.id,
      tabindex: '-1',
    });
    const plain = () => {
      const revoke = h(
        'button',
        {
          type: 'button',
          class: 'button',
          'aria-label': `Anular la invitación de ${invitation.name}`,
          onclick: confirm,
        },
        'Anular',
      );
      item.replaceChildren(
        h('div', {}, h('h2', {}, invitation.name), h('p', { class: 'quiet' }, stands(invitation))),
        invitation.revokedAt ? '' : revoke,
      );
      return revoke;
    };
    const confirm = () => {
      const problem = h('p', { class: 'problem', role: 'alert' });
      const yes = h('button', { type: 'button', class: 'button danger' }, 'Anular invitación');
      const no = h(
        'button',
        { type: 'button', class: 'button', onclick: () => plain().focus() },
        'Cancelar',
      );
      yes.addEventListener('click', async () => {
        yes.disabled = no.disabled = true;
        try {
          await api(`invitations/${invitation.id}/revoke`, {});
          if (!view.alive) return;
          await read();
          // The button that had the focus is gone: it goes to the one just revoked.
          list.querySelector(`[data-id="${invitation.id}"]`)?.focus();
        } catch (error) {
          yes.disabled = no.disabled = false;
          if (unknownWrite(error.status, error.body)) {
            problem.textContent = 'No se sabe si se anuló: la respuesta no llegó.';
            problem.append(
              h('button', { type: 'button', class: 'button', onclick: read }, 'Ver la lista'),
            );
          } else problem.textContent = `No se anuló. ${why(error)}`;
        }
      });
      item.replaceChildren(
        h(
          'div',
          { class: 'confirm' },
          h('h2', {}, `¿Anular la de ${invitation.name}?`),
          h(
            'p',
            {},
            'Su Otea deja de poder enviar comentarios y de ver cómo van, en todos sus equipos, ' +
              'desde la próxima vez que lo intente. Lo que ya envió se queda. No se puede deshacer.',
          ),
          h('div', { class: 'pair' }, yes, no),
          problem,
        ),
      );
      no.focus();
    };
    plain();
    return item;
  };

  const read = async () => {
    try {
      const { invitations } = await api('invitations');
      if (!view.alive) return;
      list.replaceChildren(
        invitations.length
          ? h('ul', { class: 'people' }, invitations.map(row))
          : h('p', { class: 'empty' }, 'Todavía no invitaste a nadie.'),
      );
    } catch (error) {
      if (!view.alive) return;
      list.replaceChildren(
        unread(error, () => {
          list.replaceChildren(loading());
          read();
        }),
      );
    }
  };

  const problem = h('p', { class: 'problem', role: 'alert' });
  const name = h('input', {
    id: 'name',
    type: 'text',
    autocomplete: 'off',
    maxlength: '40',
    required: true,
  });
  const create = h('button', { type: 'submit', class: 'button primary' }, 'Crear invitación');
  const form = h(
    'form',
    {
      class: 'create',
      novalidate: true,
      onsubmit: async (event) => {
        event.preventDefault();
        problem.textContent = '';
        if (made) {
          problem.textContent = 'Primero guarda el código de arriba.';
          return;
        }
        create.disabled = true;
        try {
          made = await api('invitations', { name: name.value });
          name.value = '';
          if (view.alive) {
            drawCard();
            await read();
          }
        } catch (error) {
          if (error.message === 'bad_name') {
            problem.textContent =
              'El nombre lleva de 1 a 40 letras, números, espacios, puntos, _ o -.';
          } else if (unknownWrite(error.status, error.body)) {
            problem.textContent =
              'No se sabe si se creó. Mira la lista: si aparece, anúlala y crea otra, porque su ' +
              'código no se puede volver a ver.';
            if (view.alive) await read();
          } else problem.textContent = `No se creó. ${why(error)}`;
        }
        create.disabled = false;
      },
    },
    h('label', { for: 'name' }, 'Nombre de la persona'),
    h('div', {}, name, create),
    problem,
  );

  view.main.append(
    h('h1', {}, 'Invitaciones'),
    h('p', { class: 'lead' }, 'Quién puede enviarte comentarios desde Otea.'),
    h('div', { class: 'enter' }, card, form, list, access(view)),
  );
  drawCard();
  await read();
}
