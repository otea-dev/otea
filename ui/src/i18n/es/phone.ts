import { NO_WORKER } from '../../../../src/core/no-worker.ts';
import type { Catalog } from '../i18n.ts';

// El área phone del catálogo en español: la barra de abajo, el panel, las páginas que quedan para
// el equipo y las hojas que suben desde abajo.
export const phone = {
  'phone.tabs': 'Navegación',
  'phone.nav': 'Panel',
  'phone.toca': 'Te toca',
  'phone.assistant': 'Asistente',
  'phone.new': 'Nuevo',
  'phone.boards': 'tableros · se editan en el equipo',
  'phone.prefs': 'Preferencias',
  'phone.desk': 'Studio y Configuración están en el equipo.',
  'phone.newItem': 'Nuevo ítem',
  'phone.close': 'Cerrar',
  // Buscar ítems: la lupa de la barra de arriba
  'phone.search': 'Buscar',
  'phone.search.field': 'Buscar ítems',
  'phone.search.placeholder': 'Un título, un id o una palabra',
  'phone.search.hint':
    'Busca en los títulos, los ids y lo que dicen los campos de cada ítem, y en lo que se dijo en Asistente.',
  'phone.search.talk': 'En Asistente',
  'phone.search.none': 'Ningún ítem dice «{search}».',
  'phone.search.count': { one: '{count} ítem', other: '{count} ítems' },
  'phone.search.countTalk': '{count} en Asistente',
  // Captura rápida (mock, pantalla 3)
  'phone.capture.board': 'Tablero: {board}. Cambiarlo',
  'phone.capture.here': 'este tablero',
  'phone.capture.last': 'el último que usaste',
  'phone.capture.skipped': '{board} pide más para crear',
  'phone.capture.pick': 'Adónde va',
  'phone.capture.titleField': 'Título',
  'phone.capture.titlePh': 'Qué hay que hacer',
  'phone.capture.note': 'Nota (opcional)',
  'phone.attach.sending': 'Subiendo {file}…',
  'phone.attach.done': {
    one: '{file} quedó en Tus adjuntos.',
    other: '{file} quedaron en Tus adjuntos.',
  },
  'phone.attach.failed': '{file} no se adjuntó: {why}',
  'phone.attach.files': '{count} archivos',
  'phone.attach.show': 'Verlo',
  'phone.attach.again': 'Reintentar',
  'phone.capture.photo': 'Hacer una foto',
  'phone.capture.photoAgain': 'Hacer otra foto',
  'phone.capture.gallery': 'Elegir una foto',
  'phone.capture.galleryAgain': 'Elegir otra foto',
  'phone.capture.removePhoto': 'Quitar la foto',
  'phone.capture.file': 'Adjuntar un archivo',
  'phone.capture.fileAgain': 'Cambiar el archivo',
  'phone.capture.removeFile': 'Quitar el archivo',
  'phone.capture.placeFile': '¿Dónde va el archivo?',
  'phone.capture.roleOf': '¿La foto es el antes o el después?',
  'phone.capture.placeWhere': '¿Dónde va la foto?',
  'phone.capture.roleWhere': 'La foto va como',
  'phone.capture.roleOfFile': '¿El archivo es el antes o el después?',
  'phone.capture.roleWhereFile': 'El archivo va como',
  'phone.capture.tooLarge': 'Pasa de {mb} MB: no se subirá',
  'phone.capture.unreadable':
    'La foto ya no se puede leer. Quítala o elígela otra vez; lo que escribiste se conserva.',
  'phone.capture.lands': 'llega a {board} › {step}',
  'phone.capture.save': 'Guardar',
  'phone.capture.saved': 'Guardado en {board} · {id}',
  'phone.capture.needs': 'pide {fields} para crear · en el equipo',
  'phone.capture.partOf': 'siempre es parte de {board} · en el equipo',
  'phone.capture.none': 'Ningún tablero acepta solo un título. Créalo en el equipo.',
  'phone.capture.noBoards':
    'Este proyecto todavía no tiene tableros. Se crean en Studio, en el equipo; después puedes anotar aquí.',
  'phone.deskOnly.studio': 'Studio está en el equipo.',
  'phone.deskOnly.studioWhy':
    'Un tablero que te entrega un agente se lee y se publica desde su pedido en Te toca. Dibujar o cambiar uno, publicar un borrador que nadie entregó, descartar, archivar y borrar se hacen en tu equipo: abre Otea allí.',
  'phone.deskOnly.settings': 'Configuración está en el equipo.',
  'phone.deskOnly.modules': 'El catálogo de módulos está en el equipo.',
  'phone.deskOnly.performance': 'Rendimiento está en el equipo.',
  'phone.deskOnly.text': 'En el teléfono revisas, anotas y lees los tableros.',
  'phone.steps': 'Paso',
  'phone.allSteps': 'Todos',
  'phone.readOnly':
    'En el teléfono los tableros se leen. Pasos, campos y vistas se editan en el equipo.',
  // Te toca en el teléfono (mock móvil 1)
  'phone.ev.images': { one: '{count} imagen', other: '{count} imágenes' },
  'phone.quiet': 'Sin {list}.',
  'phone.quiet.and': 'ni',
  'phone.quiet.atasco': 'atascos',
  'phone.quiet.preguntas': 'preguntas para ti',
  'phone.quiet.revisiones': 'revisiones',
  'phone.quiet.propios': 'pasos tuyos',
  'phone.fold.more': '{title} y {n} más',
  // Revisar un ítem en el teléfono (mock móvil 2, 2b)
  'phone.r.compare': 'Comparar',
  'phone.r.yours': 'tu veredicto',
  'phone.r.sentBack': 'devuelta',
  'phone.r.approved': 'aprobada',
  'phone.r.relayed': 'transmitida por un agente',
  'phone.r.closed': 'cerrada',
  'phone.r.newIn': 'nuevo en la ronda {n}',
  'phone.r.noNote': 'No dejó nota.',
  'phone.r.noEvidence': 'Sin archivos en esta ronda.',
  'phone.r.pictures': 'Imágenes',
  'phone.r.noPicture': 'sin imagen',
  'phone.r.diffFiles': { one: '{count} archivo cambiado', other: '{count} archivos cambiados' },
  'phone.r.diffOpen': 'Ver los cambios de {file}',
  'phone.r.asked': 'Lo que pediste en la ronda {n}',
  'phone.r.yourNote': 'Tu nota al devolverla',
  'phone.r.changed': 'de la ronda {a} a la {b}',
  'phone.r.new': 'nuevo',
  'phone.r.gone': 'ya no está',
  'phone.r.same': 'igual',
  'phone.r.changedFile': 'cambió',
  'phone.r.read': 'Ver {file}',
  'phone.r.reader': 'Lector',
  'phone.r.dock': 'Tu veredicto',
  'phone.sb.title': 'Devolver a {agent}',
  'phone.sb.titleAny': 'Devolver',
  'phone.sb.to': 'vuelve a {step} · la ronda {n} empieza con tu nota',
  'phone.sb.note': 'Tu nota',
  'phone.sb.placeholder': 'Qué falta, qué cambiarías…',
  'phone.sb.cancel': 'Cancelar',
  'phone.sb.send': 'Enviar',
  'phone.transport.section': 'Teléfono',
  'phone.transport.sub': 'cómo llega el teléfono a Otea',
  'phone.transport.lan': 'Red local',
  'phone.transport.tailscale': 'Tailscale',
  'phone.transport.inUse': 'en uso',
  'phone.transport.changing': 'Cambiando…',
  'phone.transport.running': 'Ejecutando el comando…',
  'phone.transport.none': 'ninguno: Otea está solo en este equipo',
  'phone.transport.inUseForNow': 'en uso por ahora',
  'phone.transport.toSetUp': 'por configurar',
  'phone.transport.lanAlso': 'También está abierta: un teléfono emparejado entra por las dos.',
  'phone.transport.again': 'Comprobar de nuevo',
  'phone.transport.signIn':
    'Inicia sesión en este navegador con {command} para elegir cómo llega el teléfono a Otea.',
  'phone.transport.tokens':
    'Sea cual sea la conexión, el teléfono se empareja una vez con un código de este equipo y solo entran tus dispositivos emparejados.',
  'phone.transport.pair': 'Emparejar un teléfono',
  // Cómo llegas a Otea: las tres opciones lado a lado, y luego los pasos guiados de Tailscale
  'phone.reach.choose': 'Cómo llegas a Otea',
  'phone.reach.needs': 'Necesita',
  'phone.reach.gives': 'Te da',
  'phone.reach.loses': 'Pierdes',
  'phone.reach.local': 'Solo en este equipo',
  'phone.reach.localWhat': 'Lo más rápido: Otea se abre en el navegador de este equipo.',
  'phone.reach.localNeeds': 'Nada que instalar.',
  'phone.reach.localGives': 'Otea al momento, sin nada abierto a la red.',
  'phone.reach.localLoses': 'El teléfono, los avisos y el uso lejos de este equipo.',
  'phone.reach.lan': 'Desde el teléfono, en tu casa',
  'phone.reach.lanWhat': 'Rápido y básico: el teléfono abre Otea por tu wifi, sin cifrar.',
  'phone.reach.lanNeeds': 'El teléfono en la misma wifi. Nada más que instalar.',
  'phone.reach.lanGives': 'Otea en el teléfono en casa, emparejado con un código.',
  'phone.reach.lanLoses':
    'El uso fuera de casa, y los avisos: la red local no es una conexión segura, y los navegadores solo permiten avisos por una conexión segura.',
  'phone.reach.tailscale': 'Desde cualquier lugar, con Tailscale',
  'phone.reach.tailscaleWhat':
    'Lo más robusto: Otea por una conexión segura, dentro de tu red privada de Tailscale. Tailscale es gratis para uso personal.',
  'phone.reach.tailscaleNeeds': 'Tailscale en el teléfono y en este equipo, y seguir los pasos.',
  'phone.reach.tailscaleGives': 'Otea fuera de casa, con conexión segura y avisos.',
  'phone.reach.tailscaleLoses': 'Unos minutos para configurarlo, y una cuenta de Tailscale.',
  'phone.guide.title': 'Configura Tailscale, paso a paso',
  'phone.guide.lead':
    'Otea lee cada paso en este equipo y lo marca como hecho. Nunca cambia Tailscale por su cuenta.',
  'phone.guide.meanwhile': 'Hasta que termines los pasos, sigue en uso: {option}.',
  'phone.guide.checking': 'Comprobando…',
  'phone.guide.someHost': 'https://<equipo>.<tailnet>.ts.net',
  'phone.guide.checked': 'Comprobado: {done} de {total} pasos hechos.',
  'phone.guide.done': 'hecho',
  'phone.guide.pending': 'pendiente',
  'phone.guide.phone': 'Instala Tailscale en el teléfono',
  'phone.guide.phoneText': 'Escanea con la cámara el código de la tienda de tu teléfono.',
  'phone.guide.phoneSeen': 'Hay un teléfono en tu red de Tailscale.',
  'phone.guide.phoneUnseen':
    'Se marca como hecho junto con el paso 3: cuando este equipo inicia sesión en Tailscale y ve el teléfono en tu red.',
  'phone.guide.android': 'Google Play · Android',
  'phone.guide.ios': 'App Store · iPhone',
  'phone.guide.pc': 'Instala Tailscale en este equipo',
  'phone.guide.pcText': 'Descárgalo del sitio de Tailscale, o instálalo con:',
  'phone.guide.signIn': 'Inicia sesión con la misma cuenta en los dos',
  'phone.guide.signInText':
    'Abre Tailscale en este equipo y en el teléfono, e inicia sesión con la misma cuenta: los dos entran en tu red de Tailscale.',
  'phone.guide.signedIn':
    'Este equipo ya inició sesión. Todavía no aparece un teléfono en la misma red.',
  'phone.guide.signInDone': 'Este equipo y un teléfono están en tu red de Tailscale.',
  'phone.guide.https': 'Activa HTTPS',
  'phone.guide.httpsText':
    'En la consola de administración, en la página DNS: activa MagicDNS si está apagado y, en HTTPS Certificates, elige Enable HTTPS.',
  'phone.guide.dnsPage': 'Abrir la página DNS',
  'phone.guide.httpsDone':
    'MagicDNS y los certificados HTTPS están activados en tu red de Tailscale.',
  'phone.guide.serve': 'Da a Otea su dirección HTTPS',
  'phone.guide.serveText':
    'Este comando hace que Tailscale responda en {url} con su propio certificado y lo pase a Otea en este equipo. Lo ve solo tu tailnet (serve, nunca funnel). Sigue activo después de reiniciar.',
  'phone.guide.undo': 'Para deshacerlo:',
  'phone.guide.run': 'Ejecutar este comando',
  'phone.guide.runHint': 'O cópialo y ejecútalo tú en una terminal.',
  'phone.guide.confirm': '¿Ejecutar este comando en este equipo?',
  'phone.guide.confirmText':
    'Otea ejecuta exactamente esto, una vez. Es el único cambio que Otea hace en Tailscale.',
  'phone.guide.yes': 'Sí, ejecutarlo',
  'phone.guide.no': 'Cancelar',
  'phone.guide.served': '{url} ya pasa a Otea.',
  'phone.guide.pair': 'Empareja el teléfono y activa los avisos',
  'phone.guide.pairText':
    'Emparejar un teléfono muestra un código QR que abre {url}. Escanéalo con el teléfono y luego activa los avisos en Preferencias › Avisos. En iPhone, primero agrega Otea a la pantalla de inicio: Safari solo permite avisos ahí.',
  'phone.guide.pairDone': 'Un dispositivo emparejado ya tiene los avisos activados.',
  'phone.guide.partial': 'teléfono emparejado · avisos sin activar (opcional)',
  'phone.guide.pairedTitle': 'El teléfono está emparejado; solo faltan los avisos',
  'phone.guide.unchecked': 'hecho (sin comprobar)',
  'phone.guide.uncheckedText':
    'Estaba hecho. Otea lo vuelve a comprobar cuando Tailscale vuelva a estar conectado en este equipo (paso 3).',
  'phone.transport.awayPc':
    'Tailscale está detenido en este equipo: el teléfono no llega a Otea hasta que lo vuelvas a conectar aquí (paso 3).',
  'phone.guide.pairPartial':
    'Tu teléfono ya está emparejado: ya abre y usa Otea. Solo faltan los avisos, y son opcionales. Para activarlos, hazlo en el teléfono: abre Otea allí, entra en Preferencias › Avisos y toca «Activar avisos». En iPhone, hazlo desde Otea en la pantalla de inicio.',
  'phone.ready.title': 'Listo',
  'phone.ready.text': 'Tailscale lleva Otea a tu teléfono, con avisos, estés donde estés.',
  'phone.ready.show': 'Ver los pasos',
  'phone.ready.hide': 'Ocultar los pasos',
  'phone.transport.away':
    'Para usar Otea fuera de este equipo, Tailscale tiene que estar conectado en el teléfono. Si Otea no abre allí, revisa eso primero.',
  'phone.status.phone': 'teléfono',
  'phone.status.phoneOffline': 'Tu teléfono no está conectado a Tailscale ahora',
  'phone.status.transport': 'conexión',
  'phone.status.url': 'dirección',
  'phone.status.reachable': 'alcanzable',
  'phone.status.yes': 'Otea responde',
  'phone.status.no': 'sin respuesta',
  'phone.status.none': 'ninguna dirección que probar',
  'phone.status.loading': 'comprobando…',
  'phone.status.lan': 'red local',
  'phone.lan.open': 'Abrir a la red local',
  'phone.lan.close': 'Cerrar a la red',
  'phone.lan.firewall':
    'Al abrir la red local, Windows puede pedir permiso al firewall la primera vez. Otea nunca cambia el firewall ni la configuración de red.',
  'phone.ts.missing':
    'Tailscale no está instalado en este equipo. Otea no lo instala: instálalo, inicia sesión y vuelve a comprobar.',
  'phone.ts.download': 'Descargar Tailscale',
  'phone.ts.loggedOut':
    'Tailscale está instalado pero sin sesión. Ejecuta esto e inicia sesión una vez en el navegador que se abre:',
  'phone.ts.stopped':
    'Tailscale está detenido en este equipo. Ejecuta esto para volver a conectarlo:',
  'phone.ts.logIn': 'Abrir la página de inicio de sesión',
  'phone.ts.noMagicDns':
    'MagicDNS está desactivado en tu red de Tailscale. Actívalo en la configuración de DNS; las redes nuevas lo traen activado.',
  'phone.ts.noHttps':
    'Los certificados HTTPS están desactivados en tu red de Tailscale. Actívalos en la configuración de DNS.',
  'phone.ts.dnsSettings': 'Abrir la configuración de DNS',
  'phone.ts.taken':
    '{url} ya lleva a {target}, no a este Otea. Si es otro Otea tuyo, úsalo desde allí; si ya no lo usas, libéralo con esto y vuelve a comprobar:',
  'phone.ts.failed':
    'Tailscale respondió con un error: {message}. Comprueba que Tailscale esté abierto en este equipo y vuelve a comprobar.',
  'phone.ts.notServing':
    'tailscale serve ya no lleva a Otea, así que el teléfono no entra. Vuelve a darle su dirección en el paso 5.',
  'phone.ts.steps': 'En el teléfono',
  'phone.ts.step1': 'Instala la app de Tailscale.',
  'phone.ts.step2': 'Inicia sesión con la misma cuenta que en este equipo.',
  'phone.ts.step3': 'Escanea el código de emparejamiento que muestra Otea.',
  'phone.ts.ledger':
    'El certificado HTTPS es público: el nombre {host} queda en los registros de Certificate Transparency, que cualquiera puede leer.',
  // La app instalada por HTTPS: sin el equipo, la cola, las actualizaciones (offline/)
  // One word for being without the computer: «Sin conexión» (the pill, the line, each page's
  // notes). What changes is the cause, which follows, and what can still be done.
  'offline.head': 'Sin conexión',
  'offline.askLocal': 'Otea no responde en este equipo.',
  'offline.askTailscale':
    '¿Tailscale está conectado en este teléfono? ¿Otea está abierto en tu equipo?',
  'offline.askLan':
    '¿Este teléfono está en la misma wifi que tu equipo? ¿Otea está abierto en tu equipo?',
  'offline.askClosed':
    'Otea no está abierto en tu equipo. Ábrelo allí: la app de escritorio u otea serve.',
  'offline.nothingSaved': 'este teléfono todavía no guardó nada de este proyecto',
  'offline.noData': 'sin datos',
  // What can be done without the computer: read; what is captured (Nuevo, a note) waits in the
  // queue. A message to the assistant is not captured: Hablar writes again once the PC is back.
  'offline.readQueue': 'solo lectura · lo que captures queda en cola',
  'offline.retry': 'Reintentar',
  'offline.synced': 'última sincronización {time}',
  'offline.readOnly': 'solo lectura',
  'offline.updated': 'Otea se actualizó',
  'offline.sentOne': 'Enviado desde la cola: {title} · {id}',
  'offline.sentMany': 'Enviados {n} ítems que estaban en cola',
  'offline.refused': '{title} no se pudo enviar: míralo en la cola de Te toca',
  'offline.full': 'La cola está llena ({mb} MB). Se vacía cuando tu equipo vuelve a responder.',
  'offline.storage':
    'Este navegador no deja guardar la captura. Inténtalo cuando tu equipo responda.',
  'offline.queuedToast': 'En cola para {board} · sale al volver tu equipo',
  'offline.lands': 'en cola para {board} hasta que tu equipo responda',
  'offline.queue.title': 'En cola',
  'offline.queue.note':
    'Apuntado mientras tu equipo no respondía. Se envían solos cuando responda.',
  'offline.queue.waiting': 'en cola',
  'offline.queue.refused': 'no se envió: {message}',
  'offline.queue.discard': 'Descartar',
  'offline.install.add': 'Agregar a la pantalla de inicio',
  'offline.install.ios': 'En Safari: Compartir › Agregar a inicio.',
  'offline.install.android': 'En Chrome: menú (⋮) › Agregar a la pantalla principal.',
  'install.title': 'Instalar Otea en la pantalla de inicio',
  'install.install': 'Instalar',
  'install.later': 'Ahora no',
  'install.manual': 'Este navegador no puede instalarla con un toque aquí. Hazlo a mano:',
  'install.prompt': 'Se abre como una app, en su propia ventana.',
  'install.ios': 'En Safari, toca Compartir y luego Agregar a inicio.',
  'install.iosPush':
    'En iPhone, los avisos solo llegan a Otea si está en tu pantalla de inicio: agrégala antes de activarlos.',
  'install.iosPair':
    'Luego abre Otea desde la pantalla de inicio y emparéjala otra vez con un código nuevo: la app guarda sus datos aparte de Safari.',
  'install.android':
    'En Chrome, abre el menú (⋮) y luego Agregar a la pantalla principal (o Instalar app).',
  'install.other': 'Usa el menú del navegador para agregar esta página a tu pantalla de inicio.',
  'install.again': 'Puedes agregarla más tarde desde Preferencias.',
  'offline.install.why': 'Instalada, se abre aunque tu equipo esté apagado y se actualiza sola.',
  'phone.transport.lanOnly':
    'Por la red local el teléfono funciona solo mientras este equipo está encendido y Otea abierto.',
  'phone.transport.offline':
    'Instalada en el teléfono, Otea se abre aunque este equipo esté apagado: muestra lo último que vio, y lo que apuntes espera en cola hasta que este equipo responda.',
  // Preferencias › Avisos: avisos en el teléfono (Web Push) y en la app de escritorio (notify/)
  'notify.turn': 'Te toca',
  'notify.turnHint': 'una revisión o una aprobación',
  'notify.replied': 'Un agente contestó tu nota',
  'notify.stuck': 'Algo se atascó',
  'notify.stuckHint': 'un agente dejó de dar señales con él',
  'notify.ask': 'Un agente te pregunta',
  'notify.aside': 'Un agente dejó algo para después',
  'notify.askText': 'Mostrar el texto en el aviso',
  'notify.askTextHint':
    'la pregunta o la respuesta del asistente; en la pantalla bloqueada lo ve cualquiera que la mire',
  'notify.assistantReply': 'Tu asistente te responde',
  'notify.assistantReplyHint': 'en Asistente',
  'notify.assistantOffline': 'Tu asistente está desconectado y tiene mensajes esperando',
  'notify.assistantOfflineHint': 'tras 10 minutos esperando; un aviso por desconexión',
  'notify.short.assistant_reply': 'asistente responde',
  'notify.short.assistant_offline': 'asistente desconectado',
  'notify.unheard': `Hay trabajo esperando y ${NO_WORKER.es}`,
  'notify.unheardHint': NO_WORKER.es,
  'notify.projects': 'proyectos',
  'notify.short.turn': 'revisiones',
  'notify.short.ask': 'preguntas',
  'notify.short.replied': 'respuestas',
  'notify.short.stuck': 'atascos',
  'notify.short.aside': 'apartados',
  'notify.short.unheard': NO_WORKER.es,
  'notify.summary.off': 'Avisos apagados',
  'notify.summary.none': 'Avisos activados, pero ningún tipo elegido',
  'notify.summary.on': 'Avisos: {what}',
  'notify.summary.quiet': 'silencio {from}–{to}',
  'notify.summary.muted': {
    one: '{count} proyecto silenciado',
    other: '{count} proyectos silenciados',
  },
  'notify.quiet': 'Horas de silencio',
  'notify.from': 'De',
  'notify.to': 'a',
  'notify.quietFrom': 'Horas de silencio: desde',
  'notify.quietTo': 'Horas de silencio: hasta',
  'notify.on': 'Activar avisos',
  'notify.onNote':
    'En este teléfono, cuando algo es tuyo. Una ráfaga llega como un solo aviso, como mucho tres por minuto por proyecto, y uno por ítem cada pocos minutos.',
  'notify.off': 'Desactivar en este teléfono',
  'notify.desktopNote':
    'Como avisos del sistema, también con la ventana cerrada. Varios seguidos llegan en uno.',
  'notify.front': 'Traer Otea al frente cuando un agente pregunta',
  'notify.frontHint':
    'En ambos casos, Otea avisa con una notificación y el número en la barra de tareas o el Dock.',
  'menuEntry.label': 'Agregar Otea al menú de aplicaciones',
  'menuEntry.hint':
    'Un lanzador que apunta a este AppImage, así un anclado en el panel sobrevive a un reinicio. Sigue al archivo nuevo cuando la app se actualiza sola; si mueves o borras el archivo, deja de funcionar hasta que abras Otea desde su lugar nuevo. Desactívalo para quitarlo.',
  'menuEntry.taken':
    'Ya hay un lanzador llamado otea.desktop que no es de Otea, así que Otea lo dejó como está.',
  'menuEntry.failed': 'Otea no pudo cambiar el lanzador.',
  'zoom.label': 'Zoom de la ventana',
  'zoom.hint':
    'El tamaño de todo en esta ventana, para todos los proyectos. También con Ctrl (Cmd en Mac) y + o −, o con la rueda; Ctrl 0 vuelve al 100 %.',
  'zoom.in': 'Acercar',
  'zoom.out': 'Alejar',
  'zoom.reset': 'Volver al 100 %',
  'notify.needsHttps':
    'Los avisos llegan al teléfono solo por HTTPS: conéctalo por Tailscale (Configuración, en el equipo).',
  'notify.needsHome':
    'En iPhone, los avisos llegan a Otea solo cuando está en la pantalla de inicio (arriba) y la abres desde ahí.',
  'notify.unsupported': 'Este navegador no recibe avisos.',
  'notify.browserOn': 'Avisarme en este equipo',
  'notify.browserOff': 'Desactivar en este navegador',
  'notify.browserNote':
    'Este navegador muestra un aviso cuando algo te toca, pero solo mientras haya una pestaña de Otea abierta en él. Con todas las pestañas cerradas no llega nada: para eso usa el teléfono o la app de escritorio.',
  'notify.browserBlocked':
    'Este navegador bloquea los avisos de Otea. Permítelos en sus ajustes para este sitio y vuelve.',
  'notify.browserAsk':
    'Algo te esperaba mientras esta pestaña estaba oculta. ¿Quieres un aviso la próxima vez? Solo funciona mientras haya una pestaña de Otea abierta.',
  'notify.browserAskOn': 'Activar',
  'notify.onPhone':
    'Los avisos llegan al teléfono: instala Otea en él (pantalla de inicio) y actívalos desde sus Preferencias.',
  'notify.blocked':
    'Los avisos de Otea están bloqueados. Permítelos en los ajustes de este navegador para este sitio.',
  'notify.failed': 'No se pudieron activar. Vuelve a intentarlo.',
  'notify.androidBlocked':
    'Android tiene bloqueados los avisos de esta app: Ajustes › Apps › {app} › Notificaciones.',
  'notify.reopen':
    'Si ya los permitiste, cierra {app} por completo y vuelve a abrirla: mientras sigue abierta, Chrome puede no avisarle ni de un bloqueo ni de un permiso.',
  'notify.lost':
    'Este navegador perdió la suscripción a los avisos. Desactívalos y vuelve a activarlos.',
  'notify.recheck': 'Comprobar de nuevo',
  'notify.needsConnection':
    'Los avisos necesitan conexión: se cargan cuando tu equipo vuelva a responder.',
  'testPush.send': 'Enviar un aviso de prueba',
  'testPush.sendTo': 'Enviar un aviso de prueba a {name}',
  'testPush.sending': 'Enviando…',
  'testPush.sent': 'Enviado: debería llegarte en unos segundos.',
  'testPush.refused': 'El servicio de avisos rechazó el envío ({status}): {detail}',
  'testPush.refusedPlain': 'El servicio de avisos rechazó el envío ({status}).',
  'testPush.gone':
    'El servicio de avisos ya no reconoce este dispositivo ({status}). Vuelve a activar los avisos en el teléfono.',
  'testPush.network': 'No se pudo llegar al servicio de avisos: {detail}',
  'testPush.off': 'Este dispositivo no tiene los avisos activados.',
  'testPush.failed': 'No se pudo enviar. Vuelve a intentarlo.',
  'testPush.ifNot': 'Si no llega, revisa en el teléfono: Ajustes › Apps › {app} › Notificaciones.',
  'testPush.ifNotAndroid':
    'Si no llega, revisa en este teléfono Ajustes › Apps › {app} › Notificaciones.',
  'testPush.ifNotIos': 'Si no llega, revisa en este teléfono Ajustes › Notificaciones › {app}.',
  'testPush.ifNotOther':
    'Si no llega, revisa que este navegador tenga permitidas las notificaciones de este sitio.',
  'notify.lostHere':
    'Este teléfono dejó de recibir los avisos (pasa al bloquearlos y volver a permitirlos en los ajustes). Vuelve a activarlos aquí.',
  'notify.saveFailed': 'No se guardó. Vuelve a intentarlo.',
} satisfies Partial<Catalog>;
