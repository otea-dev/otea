import { NO_WORKER, NO_WORKER_CAP } from '../../../../src/core/no-worker.ts';
import type { Catalog } from '../i18n.ts';

// El área common del catálogo en español.
export const common = {
  // Común
  'common.loading': 'Cargando…',
  'common.cancel': 'Cancelar',
  'common.confirm': 'Confirmar',
  'common.close': 'Cerrar',
  'common.failed': 'Falló',
  'common.noFields': 'Sin campos.',
  'common.items': 'Ítems',
  'common.more': '{count} más',
  'common.files': { one: '{count} archivo', other: '{count} archivos' },
  'common.dragToResize': 'Arrastra para cambiar el tamaño · doble clic lo restablece',
  'crash.title': 'Algo falló y Otea no puede mostrar esta página.',
  'crash.body':
    'Recarga la página. Lo que escribiste y Otea ya había guardado en este dispositivo sigue ahí.',
  'crash.reload': 'Recargar',
  'common.reasonFor': 'Motivo para mover a {state}',
  'common.moveTo': 'Mover a {state}',
  'common.closeAs': 'cerrar como',

  // Errores
  'error.unreachable': 'No se puede conectar con Otea. ¿Está funcionando `otea serve`?',
  'error.signIn':
    'Este navegador no tiene sesión iniciada. Ejecuta `otea open` para actuar desde él.',
  'error.readSignIn':
    'Este navegador no tiene sesión iniciada. Ejecuta `otea open` para abrir el escritorio desde él.',
  'error.requestFailed': 'La solicitud falló con {status}',
  'error.refusedInEnglish': 'Otea no lo aceptó. Su motivo, en inglés: «{why}»',
  'refusal.answer.withdrawn': 'El asistente retiró esa pregunta: ya no espera respuesta.',
  'refusal.answer.answered': 'Ya respondiste esa pregunta.',
  'refusal.answer.needsWords': 'Esa opción necesita tus palabras: escríbelas en el cuadro.',
  'refusal.answer.empty': 'Escribe primero tu respuesta.',
  'refusal.answer.tooLong': 'Tu respuesta es demasiado larga. Acórtala o adjúntala como archivo.',
  'error.getFailed': 'GET {path} falló con {status}',

  // Barra superior
  'app.brand': 'otea, todos los ítems',
  'app.modules': 'Módulos',
  'app.studio': 'Studio',
  'app.newItem': 'Nuevo ítem',
  'app.noModule': 'No hay ningún módulo llamado {name}.',
  'connection.connecting': 'Conectando…',
  'connection.live': 'En vivo',
  'connection.reconnecting': 'Reconectando…',

  // De quién es el turno
  'turn.you': 'tú',
  'turn.yours': 'tu turno',
  'turn.agent': 'turno de {agent}',
  'turn.anAgent': 'turno de un agente',
  'turn.agentGeneric': 'turno del agente',
  'turn.closed': 'cerrado',
  'node.you': 'Tu turno',
  'node.working': 'Agente trabajando',
  'node.queued': 'En cola para un agente',
  'node.incomplete': 'Agente: incompleto',
  'node.done': 'Hecho',
  'node.discarded': 'Descartado',
  'state.inReview': '{step} · en tu revisión',
  'actor.human': 'humano',
  'actor.agent': 'agente',

  // Tiempo
  'time.minutes': '{count} min',
  'time.hours': '{count} h',
  'time.days': '{count} d',
  'age.now': 'ahora',
  'age.yesterday': 'ayer',
  'ago.now': 'ahora mismo',
  'ago.time': 'hace {time}',
  'lease.left': 'quedan {time}',
  'lease.expired': 'sin noticias',
  'lease.heldBy': 'en manos de {holder}',
  'lease.heldUntil': 'en manos de {holder} hasta {time}',
  'lease.heldExpired': 'en manos de {holder}, que dejó de dar noticias ({time})',
  'listen.none': 'nadie está escuchando',
  'listen.setAside': 'apartado por {agent}',
  'listen.lead': 'Nadie está escuchando.',
  // Un agente conectado que no espera en otea wait (acaba de entregar): se dice con calma.
  'listen.connectedQueue': {
    one: 'en cola: {agent} está conectado',
    other: 'en cola: {count} agentes conectados',
  },
  'listen.connected': {
    one: '{agent} está conectado; lo verá cuando vuelva a esperar.',
    other: '{count} agentes están conectados; lo verán cuando vuelvan a esperar.',
  },
  // Las palabras de un agente: las del servidor (src/core/agent-status.ts), y ninguna otra.
  'agent.status.working': 'trabajando',
  'agent.status.listening': 'escuchando',
  'agent.status.connected': 'conectado',
  'agent.status.silent': 'sin novedades',
  'agent.status.away': 'ausente',
  'listen.noAgents': 'ningún agente conectado',
  'listen.noAgentsLead': 'Ningún agente conectado.',
  'listen.noAgentsNotice':
    'Ningún agente conectado: el ítem espera aquí hasta que uno se conecte y tome el siguiente paso.',
  // Sin asistente que lance a nadie, la persona abre el agente: se dice dónde (el tablero).
  'listen.noAgentsOpen': 'abre un agente en el tablero {board}',
  'listen.noAgentsLeadOpen': 'Ningún agente conectado: abre uno en el tablero {board}.',
  'listen.noAgentsOpenNotice':
    'Ningún agente conectado. Abre un agente en el tablero {board}: el ítem espera aquí hasta que tome el siguiente paso.',
  // Lo mismo, con el asistente presente (D-596db5): no toma ítems, así que nunca es «un agente
  // conectado», y la frase nunca dice que no hay nadie.
  'listen.assistant.listening': 'escuchando',
  'listen.assistant.connected': 'conectado',
  'listen.noWorkers': NO_WORKER.es,
  'listen.noWorkersLead': `${NO_WORKER_CAP.es}; tu asistente está {assistant}.`,
  'listen.noWorkersNotice': `${NO_WORKER_CAP.es}; tu asistente está {assistant}. El ítem espera aquí hasta que uno se conecte y tome el siguiente paso.`,
  'listen.busy': {
    one: 'en cola: {agent} está trabajando',
    other: 'en cola: {count} agentes trabajando',
  },
  'listen.busyLead': {
    one: '{agent} está trabajando en otro ítem; lo verá cuando vuelva a esperar.',
    other: '{count} agentes están trabajando en otros ítems; lo verán cuando vuelvan a esperar.',
  },
  'listen.activeLead': {
    one: '{agent} está trabajando y lo verá cuando vuelva a esperar.',
    other: '{count} agentes están trabajando y lo verán cuando vuelvan a esperar.',
  },
  'listen.notice':
    '{lead} Ningún agente está atento ahora: esto queda aquí hasta que uno vuelva. {next}',
  'listen.unheardNext.assistant': 'Tu asistente lanza otro si hace falta.',
  'listen.unheardNext.asks': 'Tu asistente te pregunta antes de lanzar otro.',
  'listen.unheardNext.you': 'Pídele a tu agente que siga atento.',
  // Quién abre los agentes de trabajo, con tu asistente presente.
  'listen.starts.assistant': 'Tu asistente los lanza cuando hay tareas.',
  'listen.starts.asks': 'Tu asistente te pregunta antes de lanzarlos.',
  // Se llegó al máximo de agentes a la vez: nadie lanza otro todavía.
  'listen.starts.full': 'Ya trabaja el máximo de agentes que permites: espera un lugar libre.',
  'listen.unheardNext.full': 'Ya trabaja el máximo de agentes que permites: espera un lugar libre.',
  'listen.starts.off': 'Tu asistente no lanza ninguno: abre uno tú.',
  'listen.starts.idle':
    'Tu asistente no está escuchando ahora, así que no lanza ninguno: abre uno tú.',
  'listen.working': {
    one: '{agent} está trabajando; lo verá cuando vuelva a esperar.',
    other: '{count} agentes están trabajando; lo verán cuando vuelvan a esperar.',
  },
  // El agente para quien es la respuesta no está (otros sí).
  'listen.left':
    '{agent} no está atento ahora. Tu respuesta queda en el ítem: la lee quien lo tome.',
  // No se sabe quién la tiene: no se nombra a nadie.
  'listen.anyone': 'Tu respuesta queda en el ítem: la lee quien lo tome.',
  // Quien tiene la respuesta tiene el ítem y lleva un rato sin dar señales: no se fue.
  'listen.holds': '{agent} tiene este ítem; lo verá cuando vuelva.',
  // Lo mismo, cuando Otea puede liberar el ítem si no vuelve: no se promete que lo verá.
  'listen.mayFree':
    '{agent} tiene este ítem. Si no vuelve, Otea lo libera y tu respuesta la lee quien lo tome.',
  'severity.bars': 'Gravedad {level} de 4',
  'severity.named': 'Gravedad {value}, {level} de 4',

  // Acciones
  'move.aria': 'Acciones',
  'move.none': 'No hay acciones desde este estado.',
  'move.more': { one: '{count} más', other: '{count} más' },
  'move.moreTitle': 'Más acciones',
  'move.waits': {
    one: 'espera a {count} subítem abierto',
    other: 'espera a {count} subítems abiertos',
  },
  'move.waitsBlockers': {
    one: 'espera a {count} bloqueante abierto',
    other: 'espera a {count} bloqueantes abiertos',
  },
  'move.andBlockers': {
    one: 'y {count} bloqueante abierto',
    other: 'y {count} bloqueantes abiertos',
  },
  'move.closesAs': 'cierra el ítem como {as}',
  'move.closes': 'cierra el ítem',
  'move.leaves': 'sale de Te toca',
  'move.comes': 'pasa a Te toca',
  'move.asksReason': 'pide un motivo antes',

  // Cuándo, como lo dice una fila: hace cuánto lo tiene el agente. La reserva queda para el globo y
  // los detalles, dicha como la reserva que es, nunca como un cálculo de cuándo estará hecho
  // (rc16 D-9b31c6, D-7cb02e)
  'when.since': 'desde hace {time}',
  'when.left': 'reserva: quedan {time}',
  'when.hoursMinutes': '{hours} h {minutes} min',
  'when.hours': '{hours} h',
  'when.minutes': '{minutes} min',
  'when.expired': 'sin noticias',
  // Lo que el agente dijo de un paso largo (otea heartbeat --doing): sus palabras, tal cual.
  'notice.line': '{doing}, desde las {time} · dijo que tardaría {span}',
  'notice.short': '{doing} · desde las {time}',
  // Quien tiene el ítem solo se conoce por su sesión y no dio señales hace unos minutos: cuánto, nada más.
  'quiet.line': 'sin novedades hace {span} · {session}',
  'quiet.short': 'sin novedades hace {span}',
  // Lo único que Otea sabe de la sesión de un agente callado: no dice si ese agente trabaja
  // (varios comparten una).
  'session.open': 'sesión abierta',
  'session.closed': 'sesión cerrada',
  'session.unknown': 'no se sabe si sigue conectado',
  'when.gone': 'se fue a las {time}',
  'when.lapsed': 'se le acabó el tiempo · vuelve a la cola',
  'when.now': 'ahora',
  'when.yesterday': 'ayer',
  'when.days': { one: '{count} día', other: '{count} días' },
  // Los nombres de los carriles
  'lanes.agents': 'IA',
  'lanes.you': 'tú',
  'lanes.assistant': 'as',
  // Marcas y avisos (kit)
  'mark.you': 'tú',
  'toast.undo': 'Deshacer',
  'toast.close': 'Cerrar el aviso',
  'toast.more': 'ver más',
  'toast.less': 'ver menos',
  // Se dice una vez a un lector de pantalla con un aviso que ofrece un paso: la tecla que lo alcanza.
  'toast.reach': 'Presiona Alt+Mayús+Z para ir a «{move}».',
  // Un rechazo del servidor, dicho desde su código y sus datos (ui/src/refusals.ts); el mensaje en
  // inglés del servidor es para los agentes y la CLI.
  'refusal.itemMissing': 'No existe el ítem {item}.',
  'refusal.handoff': 'No se entregó {item}: {why}.',
  'refusal.approval': 'No se aprobó {item}: {why}.',
  'refusal.why.missing': { one: 'falta {list}', other: 'faltan {list}' },
  'refusal.why.fresh': 'nuevo en esta ronda',
  'refusal.why.unchecked': 'con todas las casillas marcadas',
  'refusal.why.unproved': 'con prueba en {list}',
  'refusal.why.group': {
    one: 'al menos {min} de {list}{fresh}; {count} adjuntado',
    other: 'al menos {min} de {list}{fresh}; {count} adjuntados',
  },
  'evidence.fresh.all': ', todos de esta ronda',
  'evidence.fresh.some': ', de esta ronda: {names}',
  'refusal.why.note': 'una nota',
  'refusal.why.part': 'su parte {list} sigue sin terminar',
  'refusal.why.partsUnmerged': {
    one: 'su parte {list} aún no se integró',
    other: 'sus partes {list} aún no se integraron',
  },
  'refusal.why.allParts': {
    one: 'su {count} parte sigue sin terminar: {list}',
    other: 'sus {count} partes siguen sin terminar: {list}',
  },
  'refusal.why.someParts': {
    one: '{count} de sus {total} partes sigue sin terminar: {list}',
    other: '{count} de sus {total} partes siguen sin terminar: {list}',
  },
  'refusal.why.blockers': {
    one: '{list} lo frena y sigue sin terminar',
    other: '{list} lo frenan y siguen sin terminar',
  },
  'refusal.why.blockersUnmerged': {
    one: '{list} lo frena y aún no se integró',
    other: '{list} lo frenan y aún no se integraron',
  },
  'link.unmerged': 'Hecho, falta integrar',
  'refusal.drop': 'No se descartó {item}: {why}.',
  'refusal.drop.notOpen': 'ya terminó',
  'refusal.drop.reason': 'di por qué',
  'refusal.drop.motive': 'elige un motivo ({motives})',
  'refusal.drop.notDroppable': 'aquí solo la persona descarta ítems',
  'refusal.drop.notRelayable': 'en {board} la persona descarta desde la página del ítem',
  'refusal.sendBackReason': 'No se devolvió {item}: di qué hay que cambiar.',
  'refusal.wayBackReason': '{item} no volvió atrás: di por qué.',
  'refusal.noWay': '{item} no puede tomar ese camino desde aquí.',
  'refusal.noWayNamed': '{item} no tiene el camino «{way}» desde {step}.',
  'refusal.handedAgain':
    'No se movió {item}: llegó una entrega nueva desde que lo leíste. Míralo otra vez.',
  'refusal.movedSince':
    'No se movió {item}: pasó a otro paso desde que lo leíste. Míralo otra vez.',
  'refusal.changedFile':
    'No se aprobó {item}: {files} no es el archivo que se entregó. Vuelve a cargar la página: junto a Aprobar se nombra, y ahí puedes aprobarlo igual o devolverlo.',
  'refusal.cardMoved':
    '{item} ya cambió de paso desde que se preguntó: no se hizo nada. Pídeselo de nuevo al asistente o hazlo desde el ítem.',
  'refusal.notDoing': 'Nadie está haciendo {item}: espera una revisión o ya terminó.',
  'refusal.notReview': '{item} no espera una revisión.',
  'refusal.unknownStep': '{item} está en un paso que el tablero ya no tiene.',
  'refusal.notYourTurn': 'No te toca: {who} hace {step} en {item}.',
  'refusal.ownStep':
    '{who} no puede transmitir la decisión sobre {item}: hizo {step} en esta ronda. La decides tú.',
  'refusal.ownReview':
    '{who} no puede revisar {step} en {item}: lo hizo en esta ronda. Lo revisa otro agente.',
  'refusal.notYourReview': 'No te toca: {who} revisa {step} en {item}.',
  'refusal.thePerson': 'la persona',
  'refusal.thisStep': 'este paso',
  'refusal.frozen':
    'No se actualizó {item}: su {part} está congelado aquí; solo cambia mientras se hace {steps}.',
  'refusal.laterField':
    'No se actualizó {item}: {part} se completa en {step}, un paso posterior, así que no cambia mientras {review} está en revisión; complétalo cuando el ítem llegue ahí.',
  'refusal.closed': '{item} ya terminó: no admite cambios.',
  'refusal.noPick': 'No se aprobó {item}: es una decisión, elige una de sus opciones en su página.',
  'refusal.draftNotPublished':
    '{item} se cierra al publicar el tablero {board}: pruébalo y publícalo en Studio.',
  'refusal.undo': 'No se deshizo {item}: {why}.',
  'refusal.undo.notMoved': 'no se ha movido',
  'refusal.undo.alreadyUndone': 'su último movimiento ya se deshizo',
  'refusal.undo.notYours': 'su último movimiento no es tuyo',
  'refusal.undo.notFrom': 'su último movimiento fue otro',
  'refusal.undo.tooOld': 'el movimiento ya es demasiado antiguo',
  'refusal.undo.notRelease': 'lo último no fue retomarlo ni reasignarlo',
  'refusal.undo.notYourRelease': 'no lo retomaste tú',
  'refusal.undo.releaseTooOld': 'ya pasó demasiado tiempo',
  'refusal.undo.leaseLost': 'su reserva ya no se puede devolver',
  'refusal.notStuck': '{item} no está atascado: {holder} lo tiene reservado.',
  'refusal.notStuckFree': '{item} no está atascado: ningún agente dejó de dar señales.',
  'refusal.notSetAside': '{item} ya no está apartado.',
  'refusal.agentName':
    '«{name}» no sirve como nombre de agente: usa hasta 40 minúsculas, cifras y guiones sueltos, empezando por una letra (no «you» ni «human»).',
  'refusal.move.none': 'Ese movimiento no existe desde aquí.',
  'refusal.move.reason': 'Este movimiento necesita un motivo.',
  'refusal.move.notAllowed': 'No puedes hacer este movimiento.',
  'refusal.fieldsMissing': { one: 'Antes, rellena {list}.', other: 'Antes, rellena {list}.' },
  'refusal.childrenOpen': {
    one: '{item} no puede avanzar: {count} de sus {total} subítems sigue abierto: {list}.',
    other: '{item} no puede avanzar: {count} de sus {total} subítems siguen abiertos: {list}.',
  },
  'refusal.blockersOpen': {
    one: '{item} no puede avanzar: {list} lo frena y sigue abierto.',
    other: '{item} no puede avanzar: {list} lo frenan y siguen abiertos.',
  },
  'refusal.selfLink': 'No se enlazó: {item} no puede enlazarse consigo mismo.',
  'refusal.alreadyLinked': 'Ya están enlazados así.',
  'refusal.parentExists': 'No se enlazó: {item} ya es parte de {parent}; quita ese enlace primero.',
  'refusal.linkCycle': 'No se enlazó: cerraría un círculo.',
  'refusal.parentClosed': 'No se enlazó: {parent} ya terminó y no admite partes abiertas.',
  'refusal.parentBoard': 'No se enlazó: las partes de {parent} van en {board}.',
  'refusal.parentElsewhere': 'No se enlazó: {item} y {parent} están en tableros distintos.',
  'refusal.noLink': 'Ese enlace ya no existe.',
  'refusal.parentRequired': 'No se creó: cada {item} siempre es parte de otro ítem ({parent}).',
  'refusal.parentRequiredAny': 'No se creó: tiene que ser parte de otro ítem.',
  'refusal.draftChanged':
    'El borrador cambió desde que lo abriste (un agente entregó su tablero u otra ventana lo guardó): recarga para verlo.',
  'refusal.boardChanged':
    'El tablero cambió desde que empezó este borrador: ahora va por la versión {version}.',
  'refusal.boardUnpublished':
    'El tablero cambió desde que empezó este borrador: ahora no está publicado.',
  'refusal.draftInvalid': 'No se pudo leer el borrador como tablero: recarga el editor.',
  'refusal.draftBadId':
    '«{part}» tiene un id que Otea no puede usar. Pídele al agente que le dé uno con solo minúsculas, números y _ (como docs_si, no docs-si) y que vuelva a entregar el esbozo.',
  'refusal.draftUncompilable':
    'Este tablero no se puede publicar tal como está: pídele al agente que lo revise y vuelva a entregar el esbozo.',
  'refusal.boardNameTaken': 'Ya hay un tablero llamado {name}.',
  'refusal.boardNameEmpty': 'El tablero necesita un nombre.',
  'refusal.draftErrors': 'El borrador tiene errores: corrígelos antes de publicar.',
  'refusal.restoreUsed': 'No se deshizo: se crearon ítems en el tablero desde que se publicó.',
  'refusal.restoreStepLost':
    'No se deshizo: {item} está en {step}, que la versión {version} no tiene.',
  'refusal.restoreNameTaken':
    'No se deshizo: otro tablero se llama {name} ahora; cámbiale el nombre antes.',
  'refusal.boardArchived.item':
    '{item} está en {board}, un tablero archivado: es solo de lectura. Restaura el tablero para trabajar en él.',
  'refusal.boardArchived': '{board} está archivado: restáuralo para cambiarlo.',
  'refusal.boardBuiltin':
    '{board} es el tablero de pedidos del proyecto: no se archiva ni se elimina.',
  'refusal.boardSplitChild':
    '{parent} se divide en {board}: archiva, restaura o elimina {parent} y {board} va con él.',
  'refusal.boardHasItems': {
    one: '{board} tiene 1 ítem: archívalo primero y después elimínalo.',
    other: '{board} tiene {count} ítems: archívalo primero y después elimínalo.',
  },
  'refusal.boardDeleteConfirm': {
    one: 'Eliminar {board} elimina 1 ítem: escribe el nombre del tablero para confirmar.',
    other: 'Eliminar {board} elimina {count} ítems: escribe el nombre del tablero para confirmar.',
  },
  'refusal.boardNotArchived': '{board} no está archivado.',
  'refusal.questionChanged': 'Esta pregunta ya cambió. Mira la nueva y respóndela.',
  'refusal.deskOnly':
    'Solo el navegador de este equipo, con la sesión de `otea open`, cambia la configuración del proyecto.',
  'refusal.note.notPerson': 'No se dejó la nota en {item}: solo tú dejas notas.',
  'refusal.note.notAgent': 'Sin respuesta: las notas de {item} las contesta el agente.',
  'refusal.note.empty': 'No se dejó la nota en {item}: no tiene texto.',
  'refusal.note.notWorking':
    'No se dejó la nota en {item}: ningún agente está haciendo un paso en él ahora.',
  'refusal.note.notReviewing':
    'No se propuso nada en {item}: ya no está en tu revisión (quizá un agente ya trabaja en él). Proponlo cuando lo entregue.',
  'refusal.note.went':
    'No se cambió la nota en {item}: ya se envió con la revisión en la que la dejaste.',
  'refusal.note.moved': 'No se dejó la nota en {item}: se escribió sobre una entrega anterior.',
  'refusal.note.anchor': 'No se dejó la nota en {item}: esa pieza ya no es de esta ronda.',
  'refusal.unexpected': 'Algo falló en el servidor. Vuelve a intentarlo.',
  'refusal.badRequest': 'Otea no entendió la petición. Recarga la página y vuelve a intentarlo.',
  'refusal.otherOrigin': 'Otea solo acepta cambios desde su propia página.',
  'refusal.tooLarge': 'Un archivo supera el límite de tamaño de las evidencias.',

  'markup.open': 'Marcar {name}',
  'markup.openMarked': {
    one: 'Marcar {name} (1 marca)',
    other: 'Marcar {name} ({count} marcas)',
  },
  'markup.count': { one: '1 marca', other: '{count} marcas' },
  'markup.title': 'Marcar {name}',
  'markup.done': 'Listo',
  'markup.undo': 'Deshacer',
  'markup.undone': 'Deshecho.',
  'markup.tool': 'Marcar',
  'markup.add': 'Agregar zona',
  'markup.hint': 'Haz clic en un punto o arrastra una zona.',
  'markup.hintTouch': 'Toca o arrastra para marcar. Con dos dedos mueves y acercas.',
  'markup.hintOff': 'Arrastra para mover la imagen.',
  'markup.zoom': 'Acercar y alejar',
  'markup.zoomIn': 'Acercar',
  'markup.zoomOut': 'Alejar',
  'markup.fit': 'Ajustar',
  'markup.note': 'Marca {n}',
  'markup.placeholder': '¿Qué pasa en este lugar?',
  'markup.save': 'Guardar',
  'markup.remove': 'Borrar marca',
  'markup.delete': 'Borrar la marca {n}',
  'markup.removed': 'Marca {n} borrada.',
  'markup.list': 'Marcas',
  'markup.none': 'Todavía no hay marcas.',
  'markup.cover': 'Tapar una parte',
  'markup.coverHint':
    'Arrastra sobre lo que no quieres que se vea. Toca un recuadro para quitarlo.',
  'markup.covers': 'Partes tapadas',
  'markup.covered': 'Parte tapada {n}',
  'markup.uncover': 'Quitar la parte tapada {n}',
  'markup.uncovered': 'Parte tapada {n} quitada.',
  'markup.pictures': 'Imágenes adjuntas',
  'markup.prev': 'Imagen anterior',
  'markup.next': 'Imagen siguiente',
  'markup.of': '{n} de {total}',
  'markup.keys':
    'Las flechas mueven la marca, Alt y las flechas cambian su tamaño, Suprimir la borra, Enter edita su nota. Escape cierra la nota y conserva lo escrito.',
  'markup.cannotDraw': 'No se pudo abrir esta imagen: {name}',
  'markup.notes.label': 'Notas marcadas en {name}',
  'markup.from.message': 'Marcado en tu mensaje',
  'markup.from.note': 'Marcado en tu nota {ref}',
  'markup.from.item': 'Marcado en {ref}',
  'markup.part': 'Parte',
  'markup.partOf': 'Se ve una parte de una imagen más larga.',
  'markup.goMark': 'Ver la marca {n} en la imagen',
  'markup.saved': 'Marcas guardadas en {name}',
  'markup.saveFailed': 'No se guardaron las marcas: {why}',
  'markup.seen.given': '{agent} recibió tus marcas.',
  'markup.seen.next': '{agent} recibe tus marcas con su próximo comando.',
  'markup.seen.done':
    '{agent} ya entregó: recibe tus marcas si ejecuta otro comando, igual que quien tome el ítem después.',
  'markup.seen.waits': 'Quien tome el ítem lee tus marcas.',
  'markup.seen.unread': 'Ningún agente leyó tus marcas.',
  'markup.elsewhere':
    'Estas marcas cambiaron en otro dispositivo. Están las dos versiones: revísalas y confirma con Listo.',
  'markup.moved':
    'Las marcas en {name} cambiaron en otro dispositivo. Las tuyas se conservan: abre esa imagen para ver las dos versiones.',
  'markup.closedNotice':
    'El ítem se cerró antes de guardar tus marcas en {name}. Tus notas quedan en esa imagen.',
  'markup.notSaved': 'Sin guardar',
  'markup.retry': 'Reintentar',
  'markup.seeNotes': 'Ver las notas',
  'markup.resend': 'Marcas en {name} sin guardar: enviarlas otra vez',
  'markup.closed.title': 'Marcas sin guardar',
  'markup.closed.why': 'El ítem se cerró, así que tus marcas en {name} no se guardaron.',
  'markup.closed.words': 'Tus notas',
  'markup.closed.copy': 'Copiar las notas',
  'markup.closed.copied': 'Copiadas',
  'markup.closed.copyFailed': 'No se pudo copiar. Selecciona las notas de arriba y cópialas.',
  'markup.closed.discard': 'Descartar',
  'markup.unsaved': 'Marcas sin guardar en {name}',
} satisfies Partial<Catalog>;
