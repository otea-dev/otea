import { NO_WORKER, NO_WORKER_CAP } from '../../../../src/core/no-worker.ts';
import type { Catalog } from '../i18n.ts';

// El área shell del catálogo en español: la barra de arriba, sus menús, el riel, Preferencias y la
// nota de idioma de la primera vez. Las palabras son las del mock.
export const shell = {
  // Las primeras paradas de la página: saltan el riel hasta donde está el trabajo
  'skip.label': 'Saltar a',
  'skip.content': 'Ir al contenido',
  'skip.compose': 'Ir al cuadro de mensaje',
  'skip.answer': 'Ir a la pregunta',
  'skip.review': 'Ir a la siguiente revisión',
  // La barra: el proyecto, la marca y los agentes conectados a este proyecto
  'shell.projects': 'proyectos',
  'shell.projectsTitle': 'Proyectos',
  'shell.projectSwitch': '{project}, cambiar de proyecto',
  'shell.projectOpen': 'abierto ahora',
  'shell.newProject': 'proyecto nuevo: {command} en un repo',
  'shell.allProjectsLine': 'lo que te toca, en todas partes',
  'shell.unavailable': 'no se puede leer ahora',
  'shell.waitingThere': { one: '{count} te espera', other: '{count} te esperan' },
  'shell.nothingThere': 'nada te espera',
  'shell.pathMissing': 'falta la carpeta',
  'shell.settingsOf': 'configuración de {project}',
  'shell.otherProjects': { one: '{count} proyecto', other: '{count} proyectos' },
  'shell.elsewhere': {
    one: '{count} más te espera en {where}',
    other: '{count} más te esperan en {where}',
  },
  'shell.agentsTitle': 'Agentes',
  'shell.offline': 'Sin conexión',
  'shell.agentsIn': 'agentes en {project}',
  'shell.pill.none': 'Sin agentes',
  // Con el asistente presente, sin agentes de trabajo no es una sala vacía (D-596db5).
  'shell.pill.noWorkers': NO_WORKER_CAP.es,
  // The phone's header has room for about 22 characters beside the project and the magnifier.
  'shell.pill.noWorkersShort': 'Sin agente de trabajo',
  'shell.pill.assistant.listening': 'asistente escuchando',
  'shell.pill.assistant.connected': 'asistente conectado',
  'shell.pill.working': { one: '{count} trabajando', other: '{count} trabajando' },
  'shell.pill.waiting': { one: '{count} escuchando', other: '{count} escuchando' },
  'shell.pill.connected': { one: '{count} conectado', other: '{count} conectados' },
  'shell.pill.silent': { one: '{count} sin noticias', other: '{count} sin noticias' },
  'shell.pill.away': { one: '{count} ausente', other: '{count} ausentes' },
  'shell.pill.noProfile': { one: '{count} sin perfil', other: '{count} sin perfil' },
  'shell.pill.of': 'de {count}',
  'shell.row.open': '{agent}: abrir su ficha',
  'shell.row.work': 'trabaja en',
  'shell.row.quiet': 'ausente desde {time} ·',
  'shell.row.noNews': 'sin noticias desde las {time} ·',
  // Conectado, y la reserva de un ítem suyo venció: puede seguir en ello (se dice con el estado)
  'shell.row.lapsed': 'se acabó su tiempo en {id}',
  'shell.row.wait': 'espera tu respuesta ·',
  'shell.row.idle': 'escuchando · libre desde {time}',
  'shell.row.connected': 'conectado · libre; verá lo nuevo cuando vuelva a esperar',
  'shell.row.silent': 'sin novedades en',
  'shell.row.hushed': '· sin novedades hace {minutes} min',
  'shell.row.noProfile': 'no toma pasos hasta declarar modelo y esfuerzo',
  'shell.flag.noProfile': 'sin perfil',
  'shell.flag.unconfirmed': 'sin confirmar',
  'shell.flag.unconfirmedTip': 'Lo declaró en una sesión anterior y no lo confirmó en esta',
  'shell.flag.changed': 'cambió {time}',
  'shell.flag.noMcp': 'trabaja por comandos',
  'shell.flag.noMcpTip':
    'Pidió conectarse por MCP (otea connect), pero su harness nunca cargó el servidor de Otea: lo rechazó al pedir aprobarlo, o nunca se agregó. Trabaja con el comando otea, que es una vía válida: no hace falta arreglar nada si cumple.',
  'shell.flag.mcpUnused': 'trabaja por comandos',
  'shell.flag.mcpUnusedTip':
    'Su harness cargó el servidor MCP de Otea, pero este agente trabaja con el comando otea. Funciona igual: no hace falta arreglar nada.',
  'shell.noAgents': 'Todavía no hay agentes conectados.',
  'shell.noWorkers': `Todavía no hay ${NO_WORKER.es}; tu asistente está {assistant}.`,
  'shell.refiner': 'Refinador de Notas: {name}, {status}',
  'shell.cli': 'CLI',
  'shell.activity': 'Ver actividad',
  'shell.activityLine': 'reservas en curso, los últimos eventos',
  'shell.connect': 'Conectar un agente',
  'shell.connectLine': 'una instrucción para pegar en su chat',
  'shell.performance': 'Ver rendimiento',
  'shell.performanceLine': 'cuántas entregas se devuelven, por modelo',
  'shell.connectedRule':
    'conectado: tiene Otea abierto o lo usó en los últimos dos minutos y medio; tener un ítem en mano no basta. Escucha solo mientras espera trabajo nuevo',
  'shell.selfDeclared':
    'cada agente dice su modelo y su esfuerzo: Otea los anota, no los comprueba.',

  // Preferencias: lo que es de este navegador
  'prefs.title': 'Preferencias',
  'prefs.scope': 'este navegador',
  'prefs.scopePhone': 'este teléfono',
  'prefs.scopeComputer': 'este equipo',
  'prefs.theme': 'tema',
  'prefs.system': 'Sistema',
  'prefs.light': 'Claro',
  'prefs.dark': 'Oscuro',
  'prefs.motion': 'movimiento',
  'prefs.motionFull': 'Completo',
  'prefs.motionReduced': 'Reducido',
  'prefs.motionNoteSystem': 'Sigue al sistema: ahora {state}.',
  'prefs.nowFull': 'completo',
  'prefs.nowReduced': 'reducido',
  'prefs.fullLabel': 'Completo:',
  'prefs.fullNote': '{label} líneas, carriles y paneles se mueven.',
  'prefs.reducedLabel': 'Reducido:',
  'prefs.reducedNote': '{label} todo pasa a fundidos breves en su sitio.',
  'prefs.language': 'idioma',
  'prefs.auto': 'Auto · {code}',
  'prefs.english': 'English',
  'prefs.spanish': 'Español',
  'prefs.onlyInterface': 'Solo se traduce la interfaz.',
  'prefs.translated':
    '{only} Cada tablero conserva el idioma en que se hizo, igual que los ítems y lo que escriben los agentes.',
  'prefs.projectLang':
    'Tu asistente y lo que Otea escribe para este proyecto hablan en {lang}, diga lo que diga la pantalla.',
  'prefs.projectLangChange': 'Cambiar a {lang}',
  'prefs.projectLangFailed': 'No se cambió el idioma del proyecto: {message}',
  'prefs.langEn': 'inglés',
  'prefs.langEs': 'español',
  'prefs.phone': 'Teléfono, en Configuración…',
  'prefs.server': 'servidor',
  'prefs.all': 'Todas las preferencias…',
  // La página Preferencias: lo tuyo, frente a la Configuración del proyecto
  'prefs.kicker': 'Tú',
  'prefs.dek':
    'Lo tuyo, no del proyecto: cómo se ve y habla Otea para ti, qué te avisa y tu sesión. Lo del proyecto está en Configuración.',
  'prefs.sec.appearance': 'Apariencia',
  'prefs.sec.review': 'Revisiones',
  'prefs.review.full': 'Todo',
  'prefs.review.plain': 'En palabras sencillas',
  'prefs.review.note':
    'En palabras sencillas, una revisión empieza por lo que cambió y las imágenes; la rama, el diff, la salida de las pruebas y los archivos que comparten dos cambios esperan tras «Detalles técnicos». El teléfono siempre se lee así.',
  'prefs.sec.notify': 'Avisos',
  'prefs.sec.window': 'Ventana',
  'prefs.sec.app': 'Aplicación',
  'prefs.sec.session': 'Sesión',
  'prefs.sec.about': 'Acerca de',
  'prefs.sec.keys': 'Teclado',
  'prefs.key.ask': 'Pedirle algo a tu asistente desde cualquier vista (⌘J en Mac)',
  'prefs.key.slash': 'Ir a la caja de mensajes en Asistente',
  'prefs.key.send': 'Enviar un mensaje o una nota',
  'prefs.key.undo': 'Deshacer lo que ofrece el aviso',
  'prefs.key.close': 'Cerrar el panel, el menú o el diálogo',
  // La línea de la versión (Configuración y Preferencias › Acerca de)
  'version.copy': 'Copiar la versión y el sistema, para un reporte de error',
  'version.copied': 'copiado',
  'version.stale':
    'Esta página es de Otea {page}, pero el servidor ejecuta la {server}. Recárgala para ponerla al día; si sigue igual, cierra y vuelve a abrir la aplicación.',

  // Una versión nueva de la aplicación de escritorio: la cápsula, la fila del riel, Configuración y la ventana
  'update.capsule': 'Otea {version} está lista',
  'update.capsuleLink': 'Otea {version} ya salió',
  'update.see': 'Ver qué cambió',
  'update.row.title': 'Versión nueva',
  'update.row.ready': '{version} · lista',
  'update.row.link': '{version} · para descargar',
  'update.row.npm': '{version} · ya salió',
  'update.row.label': 'Ver qué cambió en la versión {version}',
  'update.cfg.new': 'Hay una versión nueva: {version}',
  'update.cfg.ready': 'ya se descargó y está lista',
  'update.cfg.link': 'esta app no puede instalarla sola: descárgala',
  'update.cfg.npm': 'ya salió en npm',
  'update.cfg.fetching': 'viene en camino una versión nueva',
  'update.cfg.latest': 'es la última versión',
  'update.cfg.failed': 'no se pudo buscar una versión nueva ahora',
  'update.cfg.what': 'Qué trajo esta versión',
  'update.restart': 'Reiniciar y actualizar',
  'update.finishing': 'Terminando de actualizar tu terminal…',
  'update.download': 'Descargar',
  'update.later': 'Más tarde',
  'update.title': 'Qué hay de nuevo',
  'update.titleDone': 'Otea se actualizó',
  'update.meta': 'versión {version} · {date}',
  'update.metaBare': 'versión {version}',
  'update.fixes': { one: '{count} arreglo', other: '{count} arreglos' },
  'update.agents': {
    one: '{count} agente está trabajando. Conviene esperar a que termine: su terminal usa todavía la versión anterior.',
    other:
      '{count} agentes están trabajando. Conviene esperar a que terminen: sus terminales usan todavía la versión anterior.',
  },
  'update.reading': 'Leyendo lo nuevo…',
  'update.missing': 'No se pudo leer el texto de lo nuevo.',
  'update.release': 'Ver la versión en GitHub',
  'update.close': 'Cerrar',
  'update.all': 'Lista completa',
  'update.ok': 'Entendido',
  'update.done': 'Otea se actualizó a la {version}',
  'update.doneSee': 'Qué trajo',
  'update.terminal.old':
    'Falta tu terminal, que sigue en la {terminal}. Pega esto y abre sesiones nuevas de tus agentes:',
  'update.terminal.newer':
    'Tu terminal usa la {terminal}, más nueva que esta app ({current}). Actualiza la app para que se entiendan y abre sesiones nuevas de tus agentes.',
  'update.terminal.updating': 'Actualizando el otea de tu terminal a la {version}…',
  'update.terminal.done':
    'El otea de tu terminal también se actualizó: ahora usa la {version}. Abre sesiones nuevas de tus agentes para que lo usen.',
  'update.terminal.unpublished':
    'La {version} de Otea aún no está en npm, así que tu terminal sigue en la {terminal}. Otea volverá a mirar a las {time}.',
  'update.terminal.unpublishedLater':
    'La {version} de Otea aún no está en npm, así que tu terminal sigue en la {terminal}. Otea volverá a mirar la próxima vez que se abra.',
  'update.terminal.why.permission':
    'No se pudo actualizar tu terminal: su carpeta pide permisos de administrador, y Otea nunca los pide.',
  'update.terminal.why.no-npm':
    'No se pudo actualizar tu terminal: Otea no encontró npm junto a ella.',
  'update.terminal.why.network': 'No se pudo actualizar tu terminal: no se pudo llegar a npm.',
  'update.terminal.why.timeout': 'No se pudo actualizar tu terminal: npm tardó demasiado.',
  'update.terminal.why.npm': 'No se pudo actualizar tu terminal: npm no terminó la instalación.',
  'update.terminal.why.broken': 'La instalación dejó inservible el otea de tu terminal.',
  'update.terminal.why.unverified':
    'La actualización se ejecutó, pero el otea de tu terminal no respondió, así que Otea no puede decir que funcionó. Prueba otea --version.',
  'update.terminal.why.held':
    'No se pudo actualizar tu terminal: npm no encontró esa versión, aunque el registro público la tiene. Un ajuste tuyo (una edad mínima de publicación, un proxy) podría estar reteniéndola.',
  'update.terminal.why.auth': 'No se pudo actualizar tu terminal: el registro de npm la rechazó.',
  'update.terminal.busy':
    'Algo está usando el otea de tu terminal (un comando de un agente o un antivirus), así que no se pudo reemplazar. Otea volverá a mirar a las {time}.',
  'update.terminal.elsewhere':
    'Otra copia de Otea está actualizando ahora el otea de tu terminal. Otea volverá a mirar a las {time}.',
  'update.terminal.elsewhereLater':
    'Otra copia de Otea está actualizando ahora el otea de tu terminal. Otea volverá a mirar la próxima vez que se abra.',
  'update.terminal.why.lock':
    'Otea no pudo asegurarse de que ninguna otra copia estuviera actualizando tu terminal, así que no hizo nada.',
  'update.terminal.busyLater':
    'Algo está usando el otea de tu terminal (un comando de un agente o un antivirus), así que no se pudo reemplazar. Otea volverá a mirar la próxima vez que se abra.',
  'update.terminal.back': 'Otea volvió a poner la versión anterior.',
  'update.terminal.notBack': 'Otea no pudo volver a poner la versión anterior.',
  'update.terminal.paste': 'Pega esto en una terminal y abre sesiones nuevas de tus agentes:',
  'update.terminal.auto': 'Actualizar el otea de la terminal junto con la app',
  'update.npm.advice':
    'Ejecuta esto en una terminal. Después, cierra Otea y ábrelo de nuevo, y vuelve a abrir las sesiones de tus agentes.',
  'update.copy': 'Copiar',
  'update.copied': 'Copiado',

  // La nota de la primera vez, cuando el navegador eligió un idioma que no es el inglés
  'languageNote.label': 'Idioma',
  'languageNote.heading': 'Otea está en español, como pide tu navegador ({tag}).',
  'languageNote.body':
    'Solo se traduce la interfaz. Cada tablero conserva el idioma en que se hizo (sus pasos, campos y opciones), igual que los ítems y lo que escriben los agentes.',
  'languageNote.where': 'Puedes cambiarlo cuando quieras en Preferencias, aquí abajo.',
  'languageNote.wherePanel': 'Puedes cambiarlo cuando quieras en Preferencias, al pie del panel.',
  'languageNote.ok': 'Entendido',

  // Palabras que otras áreas todavía leen
  'rail.all': 'Todo el trabajo',
  'rail.waiting': 'te toca',
  'rail.official': 'oficial',
  'rail.projects': 'Todos los proyectos',

  // El riel
  'nav.toca': 'Te toca',
  'nav.atasco': 'Atasco',
  'nav.pending': { one: '{count} pendiente', other: '{count} pendientes' },
  'nav.stuckCount': { one: '{count} atascado', other: '{count} atascados' },
  'nav.views': 'vistas',
  'nav.boards': 'tableros',
  'nav.boardPair': 'Te toca: {yours} · Abiertos: {open}',
  'nav.newBoard': 'Nuevo tablero',
  'nav.newItem': 'Nuevo ítem',
  'nav.jot': 'Anotar idea',
  'nav.newItemIn': 'Nuevo ítem en {board}',
  'nav.project': 'proyecto',
  'nav.studio': 'Studio',
  'nav.settings': 'Configuración',
  'nav.performance': 'Rendimiento',
  'nav.prefs': 'Preferencias',
  'nav.hide': 'Ocultar el panel',
  'nav.show': 'Mostrar el panel',
  'nav.working': { one: '{count} trabajando', other: '{count} trabajando' },
  'nav.home': 'otea, Te toca',
} satisfies Partial<Catalog>;
