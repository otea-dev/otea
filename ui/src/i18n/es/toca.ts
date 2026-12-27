import { NO_WORKER, NO_WORKER_CAP } from '../../../../src/core/no-worker.ts';
import type { Catalog } from '../i18n.ts';

// El área toca del catálogo en español.
export const toca = {
  // Te toca y Atasco
  'toca.title': 'Te toca',
  'toca.atasco': 'Atasco',
  'toca.sec.atasco': 'Atasco',
  'toca.sec.preguntas': 'Preguntas para ti',
  'toca.sec.revisiones': 'Revisiones',
  'toca.sec.propios': 'Tus propios pasos',
  'toca.sec.avisos': 'Avisos de los agentes',
  'toca.sec.sinagente': `Tableros: ${NO_WORKER.es}`,
  'toca.sec.encamino': 'En camino',
  'toca.sec.otros': 'Esperando a otros',
  'toca.sec.apartados': 'Apartados',
  'toca.sec.cerrados': 'Cerrados',
  'toca.gloss.encamino': 'con los agentes por ahora',
  'toca.gloss.otros': 'se lo preguntaste a otra persona; no te toca',
  'toca.gloss.apartados': 'nadie los tiene hasta que alguien los retome',
  'toca.empty.otros': 'Nada espera a otra persona.',
  'toca.empty.apartados': 'Nada apartado.',
  'toca.act.otros': 'Esperando a {who}',
  'toca.act.otrosBack': 'Volver a mí',
  'toca.sub.otros': 'desde que lo marcaste',
  'toca.act.apartados': 'Nadie lo tiene',
  'toca.gloss.cerrados': 'hechos y descartados',
  'toca.empty.atasco': 'Nada atascado.',
  'toca.empty.preguntas': 'Ninguna pregunta.',
  'toca.empty.revisiones': 'Nada por revisar.',
  'toca.empty.propios': 'Ningún paso tuyo.',
  'toca.empty.encamino': 'Nada en camino.',
  'toca.empty.cerrados': 'Nada cerrado todavía.',
  'toca.triage': 'Revisar uno por uno',

  // El dek
  'toca.numbers': 'cero|una|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|once|doce|trece',
  'toca.dek.waiting': {
    one: '{n} cosa te espera {since}.',
    other: '{n} cosas te esperan; la más antigua, {since}.',
  },
  'toca.dek.none': 'Nada te espera.',
  'toca.dek.handed': 'Los agentes entregaron {n} hoy.',
  'toca.dek.handedNone': 'Los agentes no entregaron nada hoy.',
  'toca.since.now': 'desde hace un momento',
  'toca.since.minutes': 'desde hace {minutes} min',
  'toca.since.hours': 'desde hace {hours} h',
  'toca.since.yesterday': 'desde ayer',
  'toca.since.days': { one: 'desde hace {count} día', other: 'desde hace {count} días' },
  'toca.dekStuck.lead': {
    one: '{n} cosa se quedó quieta: ',
    other: '{n} cosas se quedaron quietas: ',
  },
  'toca.dekStuck.agent': '{agent} lleva {time} sin avisar',
  'toca.dekStuck.none': 'Nada parado: los agentes siguen dando señales.',

  // La llamada a actuar de una fila y su línea pequeña
  'toca.act.atasco': 'Retomar o reasignar',
  'toca.act.preguntas': 'Responder',
  'toca.act.revisiones': 'Revisar',
  'toca.act.propios': 'Tu paso',
  'toca.act.encamino': 'Después lo revisas tú',
  'toca.act.waitsOn': 'Espera a {id}',
  'toca.act.agents': 'Sigue con los agentes',
  'toca.act.yours': 'Después te toca a ti',
  'toca.act.closes': 'Se cierra al terminar',
  'toca.act.done': 'Hecho',
  'toca.act.dropped': 'Descartado',
  'toca.sub.holds': 'lo tiene {agent}',
  'toca.sub.asks': 'pregunta {agent}',
  'toca.sub.hands': 'entrega {agent}',
  'toca.sub.yourTurn': 'es tu turno',
  'toca.sub.then': 'después lo hace {agent}',
  'toca.sub.thenAgent': 'después lo toma un agente',
  'toca.sub.thenClose': 'después se cierra',
  'toca.sub.does': 'lo hace {agent}',
  'toca.sub.waitsFor': 'espera a {agent}',
  'toca.sub.waitsAgent': 'espera a un agente',
  'toca.sub.waitsKids': 'espera a sus subítems',
  'toca.sub.landsAfter': 'se integra después de {agent}',
  'toca.sub.landsAfterFiles':
    'cambia los mismos archivos que {agent}, que se integra primero; luego vuelve a ti una vez, por la fusión',
  'toca.sub.setAside': '{agent} lo dejó para más adelante',
  'toca.sub.bounced': 'volvió después de que lo aprobaste',
  'toca.sub.bouncedRequest': 'volvió: el pedido cambió después de que lo aprobaste',
  'toca.sub.bouncedNote': 'volvió: dejaste una nota después de aprobarlo',
  'toca.sub.bouncedRequestNote': 'volvió: el pedido cambió y dejaste una nota después de aprobarlo',
  'toca.sub.merging': 'su agente fusiona main en él tras {agent}; revisas esa fusión una sola vez',
  'toca.sub.mergeOnly': 'tras fusionar main: solo cambió la fusión; el resto es lo que aprobaste',
  'toca.sub.mergeNothing': 'tras fusionar main: la fusión no cambió nada; es lo que aprobaste',
  'toca.sub.mergeIn':
    'volvió tras integrarse otro cambio, para fusionar main; Otea no revisó qué más cambió',
  'toca.sub.didIt': 'lo hizo {agent}',
  'toca.sub.closedBy': 'lo cerró {agent}',
  'toca.sub.closedByYou': 'cerrado por ti',
  'toca.sub.closedRelayed': 'cerrado, transmitido por {agent}',
  // La columna de la derecha ya dice «sin noticias»: aquí, quién, desde cuándo y lo único que se
  // sabe de su sesión, corto para que la fila no corte el texto.
  'toca.quiet': 'hace {time} · {session}',
  'toca.landWaits': 'aprobado · sin agregar',
  'toca.heldInMain': 'devuelto · {base} ya lo tiene',
  // «Volver a intentar» en un ítem aprobado que Otea no pudo agregar al proyecto
  'land.try': 'Volver a intentar',
  'land.trying': 'Intentando…',
  'land.tried.landed': 'Listo: ya está en {base}.',
  'land.details': 'Detalles técnicos',
  'land.tried.nothing': 'Se aprobó sin cambios de código: no se agregó nada, y está hecho.',
  'land.tried.not': 'Todavía no está en tu proyecto. {why}',
  'land.tried.failed': 'Otea no pudo intentarlo ahora. Vuelve a intentar en un momento.',
  // La tarjeta del asistente sobre una revisión que espera: la misma decisión, ofrecida de otra forma.
  'toca.card.send_back': 'el asistente ofrece devolverlo',
  'toca.card.return': 'el asistente ofrece devolverlo a un agente',
  'toca.card.drop': 'el asistente ofrece descartarlo',
  // Su sesión terminó con la reserva aún vigente (D-448242): no lo tiene nadie.
  'toca.left': '{agent} se fue a las {time}',
  'toca.sub.nobody': 'no lo tiene nadie',
  'toca.sub.leftQueued': '{agent} se fue; espera a un agente',
  'toca.replied': '{agent} contestó',
  'toca.round': 'ronda {n}',

  // Lo que te espera y no es un ítem: una pregunta en una nota de la Bandeja, una del asistente
  'toca.off.bandeja': 'Nota',
  'toca.off.assistant': 'asistente',
  'toca.off.asked': 'pregunta de tu asistente en la conversación',
  'toca.off.closed.done': '{id} ya está hecho',
  'toca.off.closed.discarded': '{id} ya está descartado',
  'toca.off.closed.unmerged': '{id} ya está aprobado, falta integrar',
  'toca.off.about': 'Tu asistente tiene una pregunta abierta sobre este ítem en la conversación:',
  'toca.off.report': 'Aviso',
  'toca.act.report': 'Leer',
  'toca.off.worker': NO_WORKER_CAP.es,
  'toca.act.worker': 'Abre una sesión',
  'toca.act.workerAssistant': 'Tu asistente lo atiende',
  'toca.act.workerAsks': 'Tu asistente te pregunta',
  'toca.act.workerFull': 'Espera un lugar libre',
  'toca.sub.reports': '{agent} avisa',
  // Lo dice un agente que Otea no conoce como del proyecto (sin perfil, sin rol, sin trabajo en un
  // ítem), así que no lo lanzaste tú: aparte, marcado y fuera de todo número de lo que te espera.
  'toca.sec.unverified': 'Avisos de agentes que no lanzaste',
  'toca.gloss.unverified': 'Otea no conoce a estos agentes; no se cuentan',
  'toca.gloss.unverifiedMore':
    'Otea no conoce a estos agentes; no se cuentan. Y {n} más que no se muestran: al descartar estos aparecen los siguientes',
  'toca.off.unverified': 'De un agente que no lanzaste',
  'toca.sub.unverified': '{agent}, sin verificar',

  // El asistente está desconectado y le esperan cosas
  'toca.secOff.title': '{name} está desconectado',
  'toca.secOff.waiting': 'Lo espera: {what}.',
  'toca.secOff.go': 'Abrir Asistente para traerlo de vuelta',

  // Tras el primer ítem terminado del proyecto: lo que suele venir después (una vez, y se va)
  'next.label': 'Qué hacer ahora',
  'next.title': 'Tu primer ítem está terminado',
  'next.body': 'Buen comienzo. Esto es lo que suele venir ahora:',
  'next.pair': 'Emparejar tu teléfono',
  'next.pairNote': 'Revisa y aprueba desde donde estés.',
  'next.board': 'Crear otro tablero',
  'next.boardNote': 'Una forma de trabajar para otra clase de trabajo.',
  'next.agent': 'Invitar a otro agente',
  'next.agentNote': 'Más manos a la vez, cada una en lo suyo.',
  'next.dismiss': 'Ahora no',
  'next.once': 'No volverá a aparecer en este dispositivo.',

  // El teléfono, dicho cuando un agente tomó una tarea y no hay ninguno emparejado (ui/src/phone-offer.ts)
  'phoneNote.label': 'Tu teléfono',
  'phoneNote.first.title': 'Puedes alejarte',
  'phoneNote.first.body':
    'Desde el teléfono lees, respondes y apruebas lo que te entregan los agentes.',
  'phoneNote.review.title': 'Esta revisión se puede hacer desde el teléfono',
  'phoneNote.review.body':
    'Empareja el teléfono una vez y lee, responde y aprueba desde donde estés.',
  'phoneNote.notices.on': 'Puede mandarte avisos cuando los actives en él.',
  'phoneNote.notices.off':
    'En tu red de casa muestra todo, pero no manda avisos; para esos hace falta Tailscale.',
  'phoneNote.pair': 'Emparejar tu teléfono',
  'phoneNote.later': 'Ahora no',
  'phoneNote.door': 'Usar Otea en el teléfono',

  // Sin agentes conectados
  'toca.noAgents.title': 'Ningún agente conectado',
  'toca.noAgents.waiting': {
    one: 'Un ítem está en turno de un agente y espera a que alguien lo tome. Conecta un agente y empezará por él.',
    other:
      '{count} ítems están en turno de un agente y esperan a que alguien los tome. Conecta un agente y empezará por el más antiguo.',
  },
  'toca.noAgents.nothing':
    'Nada espera a un agente ahora. Conecta un agente y tomará lo que llegue a su turno.',
  // Cuando los lanza tu asistente, nada pide conectar uno: solo se cuenta lo que espera.
  'toca.noAgents.count': {
    one: 'Un ítem está en turno de un agente y espera a que alguien lo tome.',
    other: '{count} ítems están en turno de un agente y esperan a que alguien los tome.',
  },
  'toca.noAgents.none': 'Nada espera a un agente ahora.',
  // Con el asistente presente (D-596db5): sin agente de trabajo, y el asistente no es nadie.
  'toca.noWorkers.title': NO_WORKER_CAP.es,
  'toca.noWorkers.assistant': 'Tu asistente está {assistant}; no toma ítems.',
  // Cuando él los lanza.
  'toca.noWorkers.starts.assistant':
    'Tu asistente está {assistant}: no toma ítems, pero lanza a quien los toma cuando hay tareas.',
  'toca.noWorkers.starts.full':
    'Tu asistente está {assistant}: no toma ítems, y ya trabaja el máximo de agentes que permites, así que esperan un lugar libre.',
  'toca.noWorkers.starts.asks':
    'Tu asistente está {assistant}: no toma ítems, y te pregunta antes de lanzar a quien los tome.',

  // La línea de actividad de un agente (en su ficha)
  'toca.agent.trace': 'Últimas dos horas de {agent}',
  'toca.axis.from': '−2 h',
  'toca.axis.mid': '−1 h',
  'toca.axis.now': 'ahora',
  'toca.connect': 'Conectar un agente',
  'toca.colophon': 'Hoy entregaron {handed}, aprobaste {approved} y devolviste {sent} con notas.',
  'toca.colophon.yesterday':
    'Ayer entregaron {handed}, aprobaste {approved} y devolviste {sent} con notas.',
} satisfies Partial<Catalog>;
