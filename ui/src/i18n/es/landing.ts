import type { ReasonKey } from '../../../../src/core/landing-reason.ts';

// El área landing del catálogo en español: por qué lo aprobado todavía no está en el proyecto, un mensaje
// por cada motivo (src/core/landing-reason.ts), dicho para una persona: primero qué pasó y qué significa
// para ella, luego qué puede hacer, en palabras llanas. «Tu repositorio en línea» es el remoto; no lleva
// hashes, segundos ni dos puntos encadenados, y las palabras de git quedan en los «Detalles técnicos»
// (lo que lee un agente conserva todos los datos: el inglés del núcleo). Las frases terminan en punto:
// la oración de arriba («Aprobado, pero todavía no está en tu proyecto.») las antecede.
// Las palabras son las del glosario: «integrar» (la rama llega a la base), «fusionar» (la base entra
// en la rama), «conflicto», «reserva», «copia» (la carpeta de trabajo del agente).
export const landing: { readonly [K in ReasonKey as `landing.reason.${K}`]: string } = {
  'landing.reason.agent_paperwork':
    'En este proyecto la copia, las pruebas y el agregar cambios los hace el agente, no Otea.',
  'landing.reason.not_at_land_step': '{id} no está esperando a agregarse al proyecto.',
  'landing.reason.no_branch': '{id} no tiene {field}, así que no hay nada que agregar.',
  'landing.reason.no_tip':
    'Otea no tiene registro de qué commit aprobaste de {id}, así que no agregó nada. Lo integra un agente, y nada puede comprobar que sea lo que viste.',
  'landing.reason.branch_changed_after':
    'El campo {field} de {id} cambió después de que lo aprobaste, así que Otea no agregó nada. Un agente tiene que entregarlo de nuevo para que lo revises.',
  'landing.reason.held_by': '{holder} está trabajando en {id} ahora.',
  'landing.reason.another_landing':
    'Otra integración de {id} está en marcha; esta espera a que termine.',

  'landing.reason.many_repos':
    'Este proyecto tiene {n} repositorios y {id} no dice a cuál pertenece. Dilo en el ítem y vuelve a intentar.',
  'landing.reason.no_checkout': 'Otea no encontró la carpeta del repositorio de {id}.',
  'landing.reason.repo_remote_added':
    'Conectaste un repositorio en línea después de que Otea vio este proyecto por primera vez, así que no enviará nada ahí hasta que digas que es el mismo proyecto ({repo}). Confírmalo en Configuración y vuelve a intentar.',
  'landing.reason.repo_no_identity':
    'Otea no sabe qué repositorio es esta carpeta (no tiene repositorio en línea ni commits), así que no envió nada. Ponle nombre en tu terminal con otea repos add --name <repo> y vuelve a intentar.',
  'landing.reason.repo_unknown':
    'Esta carpeta no es uno de los repositorios de {project}, así que Otea no envió nada. Si lo es, agrégala en tu terminal con otea repos add --name <repo> y vuelve a intentar.',
  'landing.reason.repo_unreadable':
    'Otea no pudo saber qué repositorio es este, así que no agregó nada.',
  'landing.reason.lock_failed':
    'Otea no pudo reservar el repositorio para agregar esto, así que no agregó nada.',
  'landing.reason.lock_busy':
    'Otra integración en este repositorio está en marcha; esta va justo después.',
  'landing.reason.hold_failed': 'Otea no pudo tomar {id} para agregarlo.',
  'landing.reason.error': 'Otea se detuvo por un error inesperado y no agregó nada que sepa.',
  'landing.reason.git_silent': 'Git no respondió, así que no se agregó nada.',
  'landing.reason.remote_dashed':
    'El nombre de un repositorio en línea de este proyecto empieza con un guion, que git leería como una opción, así que Otea no envió nada.',
  'landing.reason.remote_untracked':
    '{base} no está atada a un solo repositorio en línea y este proyecto tiene {n} ({names}), así que Otea no sabe a cuál enviarla y no envió nada. Dile a git a cuál va {base} y vuelve a intentar.',
  'landing.reason.ref_empty': 'Un nombre de rama de {id} está vacío, así que no se agregó nada.',
  'landing.reason.ref_dash':
    'El nombre de rama «{name}» de {id} empieza con un guion, que git leería como una opción. No se agregó nada.',
  'landing.reason.ref_name':
    'El nombre de rama «{name}» de {id} no es uno que git acepte. No se agregó nada.',

  'landing.reason.branch_moved':
    'La rama {branch} cambió después de que la aprobaste, así que Otea no agregó nada. Un agente tiene que entregarla de nuevo para que la revises.',
  'landing.reason.branch_gone':
    'La rama {branch} ya no existe, así que Otea no agregó nada. Un agente tiene que recuperarla y entregarla de nuevo para que la revises.',
  'landing.reason.nochange_moved':
    'Aprobaste {id} sin cambios de código, pero la rama recibió después un commit que nadie revisó. No se agregó nada; un agente tiene que entregarla de nuevo para que la revises.',
  'landing.reason.copy_merge_foreign':
    'La copia de {id} tiene una fusión a medias que no es de Otea, así que no lo agregó desde ahí.',
  'landing.reason.copy_merge_stuck':
    'La copia de {id} tiene una fusión de {base} que no terminó y no se pudo deshacer, así que Otea no lo agregó desde ahí.',
  'landing.reason.copy_dirty':
    'La copia de {id} tiene cambios que nadie guardó, así que Otea no lo agregó desde ahí.',
  'landing.reason.copy_off_branch':
    'La copia de {id} ya no está en su rama, así que Otea no agregó nada.',

  'landing.reason.fetch_failed':
    'Tu repositorio en línea no respondió, así que Otea no pudo agregar {id}. Revisa tu conexión y vuelve a intentar.',
  'landing.reason.base_moved_no_copy':
    '{base} cambió después de que aprobaste {id} y su copia ya no está, así que Otea no puede fusionarla: un agente fusiona {base} en la rama y la entrega de nuevo.',
  'landing.reason.merge_failed':
    'Otea no pudo fusionar {base} en {branch}, y no es un conflicto. Mira los detalles técnicos.',
  'landing.reason.merge_unchecked_no_copy':
    'La rama tiene una fusión que Otea no ha probado y su copia ya no está, así que no puede probarla: un agente la entrega de nuevo.',
  'landing.reason.copy_changed':
    'La copia de {id} cambió mientras corrían sus pruebas, así que lo probado no es lo que se agregaría. No se agregó nada.',
  'landing.reason.branch_push_failed':
    'Otea fusionó {base} en la rama, pero no pudo enviarla a tu repositorio en línea.',
  'landing.reason.branch_push_silent':
    'Otea fusionó {base} en la rama, pero tu repositorio en línea no respondió a tiempo.',
  'landing.reason.gate_refused': 'La regla que mantiene {base} en lo que aprobaste lo rechazó.',
  'landing.reason.gate_unreadable':
    'Otea no pudo comprobar qué se agregaría, así que no agregó nada.',

  'landing.reason.local_changes':
    'Tu carpeta tiene cambios en archivos que git sigue ({files}), así que no se movió {base}. Ponlos aparte o guárdalos y vuelve a intentar.',
  'landing.reason.local_changes_more':
    'Tu carpeta tiene cambios en archivos que git sigue ({files} y {more} más), así que no se movió {base}. Ponlos aparte o guárdalos y vuelve a intentar.',
  'landing.reason.local_changes_unnamed':
    'Tu carpeta tiene cambios en archivos que git sigue, así que no se movió {base}. Ponlos aparte o guárdalos y vuelve a intentar.',
  'landing.reason.local_elsewhere':
    'Tu carpeta está en {on}, no en {base}, así que no se movió {base}. Cambia a {base} y vuelve a intentar.',
  'landing.reason.local_elsewhere_unnamed':
    'Tu carpeta está en otra rama, no en {base}, así que no se movió {base}. Cambia a {base} y vuelve a intentar.',
  'landing.reason.local_collides':
    '{paths} reemplazaría un archivo que mantienes fuera de git en tu carpeta, así que no se movió {base}. Muévelo aparte y vuelve a intentar.',
  'landing.reason.local_collides_many':
    '{paths} reemplazaría archivos que mantienes fuera de git en tu carpeta, así que no se movió {base}. Muévelos aparte y vuelve a intentar.',
  'landing.reason.local_diverged':
    'Tu {base} tiene commits propios que lo que aprobaste no incluye, así que no se movió: una fusión o un rebase ahí lo eliges tú.',
  'landing.reason.local_moved_meanwhile':
    'Tu carpeta cambió mientras se movía {base}, o git no respondió a tiempo, así que se dejó como estaba. Vuelve a intentar.',

  'landing.reason.push_ok_not_held':
    'Git dijo que el envío funcionó, pero tu repositorio en línea todavía no tiene el cambio, así que Otea no cerró {id}. Mira primero tu repositorio en línea.',
  'landing.reason.push_ok_unread':
    'El envío funcionó, pero Otea no pudo leer tu repositorio en línea para confirmarlo, así que no cerró {id}.',
  'landing.reason.push_silent_unknown':
    'Tu repositorio en línea no respondió y Otea no pudo leerlo: puede que haya recibido el cambio o puede que no.',
  'landing.reason.push_silent':
    'Tu repositorio en línea no respondió: todavía no ha recibido el cambio.',
  'landing.reason.remote_moved_often':
    'Tu repositorio en línea cambió {n} veces mientras Otea intentaba agregar {id}, así que no se agregó nada.',
  'landing.reason.remote_protected':
    'Tu repositorio en línea no acepta un envío directo a {base}: espera un pull request o sus propias reglas.',
  'landing.reason.no_credentials':
    'Otea no tiene credenciales para tu repositorio en línea donde corre. Dáselas, o envíalo tú.',
  'landing.reason.push_refused': 'Tu repositorio en línea rechazó el envío de {id}.',
  'landing.reason.not_landed': '{id} no se agregó.',
  'landing.reason.remote_gave_up': 'Otea lo intentó {tries} veces durante {hours} h y se rindió.',

  'landing.reason.base_lacks': '{base} todavía no tiene el cambio, así que Otea no cerró {id}.',
  'landing.reason.close_git_silent': 'Git no respondió, así que Otea no cerró {id}.',
  'landing.reason.landed_not_closed':
    '{id} se agregó a {base}, pero Otea no pudo cerrarlo. Lo cierra un agente.',
  'landing.reason.nothing_not_closed':
    'Aprobaste {id} sin cambios de código, pero Otea no pudo cerrarlo. Lo cierra un agente.',
  'landing.reason.main_holds_sent_back':
    '{base} ya tiene un cambio de {id}, aunque lo devolviste: Otea lo envió antes de que tu devolución le llegara. No se cambió nada más. Si no lo quieres en {base}, deshazlo tú ahí (el commit está en el Historial); {id} vuelve a su agente para otra ronda.',
  'landing.reason.stopped_by_person':
    'Lo que hiciste con {id} mientras Otea lo agregaba lo detuvo antes de enviar nada.',
  'landing.reason.landed_by_other':
    '{base} ya tenía lo que aprobaste de {id}, enviado por otra persona: Otea no envió nada, solo cerró el ítem.',
  'landing.reason.base_holds_other':
    '{base} ya tiene un cambio de {id} que no es lo que aprobaste: alguien lo envió, y Otea no cerró nada. Te toca mirarlo.',
  'landing.reason.merge_unchecked_manual':
    'Otea fusionó {base} en la rama de {id} y no corrió ninguna prueba sobre esa fusión: todas las pruebas de este proyecto necesitan una pantalla o un servicio que Otea no puede iniciar.',
  'landing.reason.signing_required':
    'Tu repositorio exige commits firmados, y la fusión de {base} en la rama de {id} no se puede firmar sin abrir un aviso. Fusiónala tú (o pídele a un agente que lo haga) y vuelve a intentar.',
  'landing.reason.checks_busy':
    'Otro proceso está corriendo las pruebas de {id}, así que Otea no lo agregó todavía: lo intenta de nuevo después.',

  'landing.reason.bounce_conflict':
    '{base} cambió y tiene un conflicto con lo que entregaste ({files}). Fusiona {base} en tu rama y resuélvelo, sin cambiar nada más; luego entrégalo de nuevo',
  'landing.reason.bounce_checks_failed':
    '{base} cambió; al fusionarlo en tu rama ({tip}), las pruebas fallan. {said}',
  'landing.reason.bounce_unsent': '{last} (y Otea no pudo devolverlo: {said})',

  'landing.reason.plain': '{text}',
};
