import type { ReasonKey } from '../../../../src/core/landing-reason.ts';

// El área landing del catálogo en español: por qué Otea no integró lo aprobado, o todavía no, un
// mensaje por cada motivo (src/core/landing-reason.ts). Cada uno lleva los mismos huecos que el inglés.
// Las palabras son las del glosario: «integrar» (la rama llega a la base), «fusionar» (la base entra
// en la rama), «conflicto», «reserva», «copia» (la carpeta de trabajo del agente).
export const landing: { readonly [K in ReasonKey as `landing.reason.${K}`]: string } = {
  'landing.reason.agent_paperwork': 'en este proyecto el papeleo lo hace el agente, no Otea',
  'landing.reason.not_at_land_step': '{id} no está esperando a ser integrado',
  'landing.reason.no_branch': '{id} no tiene {field}',
  'landing.reason.no_tip':
    'no se guardó ningún commit cuando se entregó {id}, así que nada dice qué se aprobó',
  'landing.reason.branch_changed_after': 'el campo {field} de {id} cambió después de aprobarse',
  'landing.reason.held_by': '{holder} tiene {id}',
  'landing.reason.another_landing': 'otra integración de {id} está en marcha (proceso {pid})',

  'landing.reason.many_repos':
    'este proyecto tiene {n} repositorios y {id} no dice a cuál pertenece',
  'landing.reason.no_checkout': 'Otea no encontró la carpeta del repositorio de {id}',
  'landing.reason.repo_remote_added':
    'Se agregó un remoto a {checkout} después de que Otea lo vio por primera vez. Otea no sube nada ahí hasta que digas que es el mismo repositorio que "{repo}" (una copia suya se vería igual). Si lo es, ejecuta una vez en {checkout}: otea repos add --name {repo}. Luego vuelve a intentarlo',
  'landing.reason.repo_no_identity':
    'Otea no puede saber qué repositorio es {checkout} (no tiene remoto ni ningún commit que lo distinga), así que no subió nada. Ponle nombre con: otea repos add --name <repo>. Luego vuelve a intentarlo',
  'landing.reason.repo_unknown':
    '{checkout} no es uno de los repositorios de {project}, así que Otea no subió nada. Si lo es, ejecuta una vez ahí: otea repos add --name <repo>. Luego vuelve a intentarlo',
  'landing.reason.repo_unreadable':
    'Otea no pudo saber qué repositorio es {checkout}, así que no integró nada: {said}',
  'landing.reason.lock_failed':
    'Otea no pudo tomar el candado de este repositorio ({said}), así que no integró nada',
  'landing.reason.lock_busy':
    'otra integración en este repositorio está en marcha desde {since} (proceso {pid}): esta va después',
  'landing.reason.hold_failed': 'Otea no pudo tomar {id} para integrarlo ({said})',
  'landing.reason.error':
    'Otea dejó de integrar {id} por un error ({said}). No se integró nada de lo que sabe',
  'landing.reason.git_silent': 'git no respondió ({said}), así que no se integró nada',
  'landing.reason.remote_dashed':
    'un remoto de este repositorio se llama {name}, un nombre que git leería como una opción: Otea no subió nada',
  'landing.reason.remote_untracked':
    '{base} no sigue ningún remoto y este repositorio tiene {n} ({names}): Otea no puede saber a cuál va {base}, así que no subió nada. Dile a git cuál (git branch --set-upstream-to=<remoto>/{base} {base}) y vuelve a intentarlo',
  'landing.reason.ref_empty':
    'un nombre de rama de {id} está vacío, así que no se le puede dar a git. No se integró nada',
  'landing.reason.ref_dash':
    'el nombre de rama "{name}" de {id} empieza con un guion, así que git lo leería como una opción. No se integró nada',
  'landing.reason.ref_name':
    'el nombre de rama "{name}" de {id} no es un nombre que git acepte. No se integró nada',

  'landing.reason.branch_moved':
    '{branch} ya no está en el commit que se aprobó ({tip}): está en {at}. No se integró nada: necesita que lo revises otra vez',
  'landing.reason.branch_gone':
    '{branch} ya no está en el commit que se aprobó ({tip}): ya no existe. No se integró nada: necesita que lo revises otra vez',
  'landing.reason.nochange_moved':
    '{id} se aprobó sin cambios de código, pero {branch} tiene un commit hecho después ({at}): nadie lo revisó. No se integró nada: necesita que lo revises otra vez',
  'landing.reason.copy_merge_foreign':
    'la copia de {id} tiene una fusión a medias sobre un commit que no es la punta de {branch}, así que Otea no la integró desde ahí',
  'landing.reason.copy_merge_stuck':
    'la copia de {id} tiene una fusión con {base} que no terminó y no se pudo deshacer, así que Otea no la integró desde ahí',
  'landing.reason.copy_dirty':
    'la copia de {id} tiene cambios sin commit, así que Otea no la integró desde ahí',
  'landing.reason.copy_off_branch':
    'la copia de {id} no está en {branch} según git ({at}). No se integró nada',

  'landing.reason.fetch_failed':
    'Otea no pudo comunicarse con {remote} ({said}), así que no integró {id}',
  'landing.reason.base_moved_no_copy':
    '{base} cambió después de aprobar {id} y su copia ya no existe, así que Otea no puede fusionarlo: un agente fusiona {base} en {branch} y lo entrega de nuevo',
  'landing.reason.merge_failed':
    'Otea no pudo fusionar {base} en {branch}, y no es un conflicto: {said}',
  'landing.reason.merge_unchecked_no_copy':
    '{branch} tiene una fusión que Otea no probó y su copia ya no existe, así que no puede probarla: un agente lo entrega de nuevo',
  'landing.reason.copy_changed':
    'la copia de {id} cambió mientras corrían sus pruebas, así que lo probado no es lo que se integraría. No se integró nada',
  'landing.reason.branch_push_failed':
    'Otea fusionó {base} en {branch} pero no pudo subir la rama a {remote}: {said}',
  'landing.reason.branch_push_silent':
    'Otea fusionó {base} en {branch} pero no pudo subir la rama a {remote} (sin respuesta a tiempo): {said}',
  'landing.reason.gate_refused':
    'la compuerta que guarda {base} para lo que aprobaste lo rechazó: {said}',
  'landing.reason.gate_unreadable':
    'la compuerta no pudo comprobar lo que se integra ({said}), así que no se integró nada',

  'landing.reason.local_changes':
    'Tu carpeta tiene cambios en archivos que git sigue ({files}), así que {base} no se movió. Guárdalos aparte o haz commit. Luego vuelve a intentarlo',
  'landing.reason.local_changes_more':
    'Tu carpeta tiene cambios en archivos que git sigue ({files} y {more} más), así que {base} no se movió. Guárdalos aparte o haz commit. Luego vuelve a intentarlo',
  'landing.reason.local_changes_unnamed':
    'Tu carpeta tiene cambios en archivos que git sigue, así que {base} no se movió. Guárdalos aparte o haz commit. Luego vuelve a intentarlo',
  'landing.reason.local_elsewhere':
    'Tu carpeta está en {on}, no en {base}, así que {base} no se movió. Cámbiate a {base}. Luego vuelve a intentarlo',
  'landing.reason.local_elsewhere_unnamed':
    'Tu carpeta está en otra rama, no en {base}, así que {base} no se movió. Cámbiate a {base}. Luego vuelve a intentarlo',
  'landing.reason.local_collides':
    '{paths} reemplazaría un archivo que guardas fuera de git en tu carpeta, así que {base} no se movió. Muévelo a otro lado. Luego vuelve a intentarlo',
  'landing.reason.local_collides_many':
    '{paths} reemplazaría archivos que guardas fuera de git en tu carpeta, así que {base} no se movió. Muévelos a otro lado. Luego vuelve a intentarlo',
  'landing.reason.local_diverged':
    'Tu {base} tiene commits propios que lo aprobado no incluye, así que no se movió: fusionarlos o rebasarlos es decisión tuya',
  'landing.reason.local_moved_meanwhile':
    'Tu carpeta cambió mientras se movía {base}, o git no respondió a tiempo, así que se dejó como estaba. Luego vuelve a intentarlo',

  'landing.reason.push_ok_not_held':
    'git dijo que la subida a {remote} funcionó, pero {base} en {remote} no tiene {tip}: Otea no cerró {id}. Mira {remote} antes que nada',
  'landing.reason.push_ok_unread':
    'la subida a {remote} funcionó, pero Otea no pudo leer {remote} para ver que {base} tiene {tip}, así que no cerró {id}',
  'landing.reason.push_silent_unknown':
    '{remote} no respondió en {seconds} s, y Otea no pudo leerlo: {base} puede tener {tip} o no',
  'landing.reason.push_silent':
    '{remote} no respondió en {seconds} s: {base} en {remote} todavía no tiene {tip}',
  'landing.reason.remote_moved_often':
    '{base} en {remote} cambió {n} veces mientras Otea intentaba integrar {id}: no se integró nada',
  'landing.reason.remote_protected':
    '{remote} no acepta subir a {base} ({said}). Espera al remoto: una solicitud de cambios (pull request) o sus propias reglas',
  'landing.reason.no_credentials':
    'Otea no pudo subir a {remote}: no tiene credenciales en el entorno donde corre ({said}). Dáselas, o súbelo tú',
  'landing.reason.push_refused': 'la subida de {id} a {remote} fue rechazada: {said}',
  'landing.reason.not_landed': '{id} no se integró',
  'landing.reason.remote_gave_up':
    'Otea intentó {tries} veces en {hours} h comunicarse con {remote} y se rindió: {last}. Mira {remote} y pídele a Otea que lo intente de nuevo (otea land {id})',

  'landing.reason.base_lacks':
    '{base} no tiene {tip}, así que Otea no cerró {id}: no se integró nada de lo que sabe',
  'landing.reason.close_git_silent': 'git no respondió ({said}), así que Otea no cerró {id}',
  'landing.reason.landed_not_closed':
    '{id} se integró en {base} ({tip}), pero Otea no pudo cerrarlo: {said}. Lo cierra un agente',
  'landing.reason.nothing_not_closed':
    '{id} se aprobó sin cambios de código, pero Otea no pudo cerrarlo: {said}. Lo cierra un agente',
  'landing.reason.main_holds_sent_back':
    '{base} tiene {tip} de {id}, aunque lo devolviste: Otea lo subió antes de que tu devolución le llegara. No se cambió nada más. Si no lo quieres en {base}, deshazlo tú ahí (git revert {tip}); {id} vuelve a su agente para otra ronda',
  'landing.reason.stopped_by_person':
    'lo que hiciste con {id} mientras Otea lo integraba detuvo la integración antes de subir nada',

  'landing.reason.landed_by_other':
    '{base} ya tenía {tip}, el commit que aprobaste de {id}, subido por otra persona: Otea no lo subió, solo cerró el item',
  'landing.reason.base_holds_other':
    '{base} ya tiene {at} de {id}, que no es lo que aprobaste ({tip}): alguien lo subió, y Otea no cerró nada. Te toca mirarlo',
  'landing.reason.checks_busy':
    'otro proceso está corriendo las pruebas de {id} ({said}), así que Otea no lo integró todavía: lo intenta de nuevo después',

  'landing.reason.bounce_conflict':
    '{base} cambió y tiene un conflicto con lo que entregaste ({files}). Fusiona {base} en tu rama y resuélvelo, sin cambiar nada más; luego entrégalo de nuevo',
  'landing.reason.bounce_checks_failed':
    '{base} cambió; al fusionarlo en tu rama ({tip}), las pruebas fallan. {said}',
  'landing.reason.bounce_unsent': '{last} (y Otea no pudo devolverlo: {said})',

  'landing.reason.plain': '{text}',
};
