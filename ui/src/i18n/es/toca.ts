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
  'toca.act.checking': 'Otea está comprobando la fusión',
  'toca.sub.checking':
    'tras fusionar main: solo vuelve a ti si tu aprobación no puede seguir en pie',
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
  'toca.sub.silent': 'sin noticias de {agent}',
  'toca.sub.waitsFor': 'espera a {agent}',
  'toca.sub.waitsAgent': 'espera a un agente',
  'toca.sub.waitsKids': 'espera a sus subítems',
  'toca.sub.landsAfter': 'se integra después de {agent}',
  'toca.sub.landsAfterFiles':
    'cambia los mismos archivos que {agent}, que se integra primero; luego vuelve a ti una vez, por la fusión, solo si Otea no puede mantener tu aprobación',
  'toca.sub.setAside': '{agent} lo dejó para más adelante',
  'toca.sub.bounced': 'volvió después de que lo aprobaste',
  'toca.sub.bouncedRequest': 'volvió: el pedido cambió después de que lo aprobaste',
  'toca.sub.bouncedNote': 'volvió: dejaste una nota después de aprobarlo',
  'toca.sub.bouncedRequestNote': 'volvió: el pedido cambió y dejaste una nota después de aprobarlo',
  'toca.sub.merging':
    'su agente fusiona main en él tras {agent}; Otea la comprueba y la revisas solo si tu aprobación no puede seguir en pie',
  'toca.sub.mergeOnly': 'tras fusionar main: solo cambió la fusión; el resto es lo que aprobaste',
  'toca.sub.mergeNothing': 'tras fusionar main: la fusión no cambió nada; es lo que aprobaste',
  'toca.sub.mergeIn':
    'volvió tras integrarse otro cambio, para fusionar main; Otea no revisó qué más cambió',
  // Se fusionó main en lo que aprobaste y Otea no pudo mantener tu aprobación tras la fusión (la causa).
  'toca.sub.check.changed': 'tras fusionar main: la fusión cambió archivos a mano; revísala',
  'toca.sub.check.variation': 'tras fusionar main: lo que aprobaste cambió; revísalo',
  'toca.sub.check.conflict': 'main cambió de nuevo: ya no se puede fusionar sin conflictos',
  'toca.sub.check.failed': 'tras fusionar main: la prueba falló sobre el resultado; revísalo',
  'toca.sub.check.timeout': 'tras fusionar main: la prueba tardó demasiado; revísalo',
  'toca.sub.check.unconfigured': 'tras fusionar main: no hay prueba configurada; te toca revisarlo',
  'toca.sub.check.unchecked': 'tras fusionar main: Otea no pudo comprobarlo; revísalo',
  'toca.sub.check.blocked': 'tras fusionar main: tu aprobación no pudo seguir en pie; revísalo',
  'toca.sub.didIt': 'lo hizo {agent}',
  'toca.sub.closedBy': 'lo cerró {agent}',
  'toca.sub.closedByYou': 'cerrado por ti',
  'toca.sub.closedRelayed': 'cerrado, transmitido por {agent}',
  // La columna de la derecha ya dice «sin señales»: aquí, quién y desde cuándo, corto para
  // que la fila no corte el texto.
  'toca.quiet': '{agent} · hace {time}',
  // La tarjeta del asistente sobre una revisión que espera: la misma decisión, ofrecida de otra forma.
  'toca.card.send_back': 'el asistente ofrece devolverlo',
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
  'toca.off.inHablar': 'en Hablar',
  'toca.off.report': 'Aviso',
  'toca.act.report': 'Leer',
  'toca.off.worker': NO_WORKER_CAP.es,
  'toca.act.worker': 'Abre una sesión',
  'toca.act.workerAssistant': 'Tu asistente lo atiende',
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
  'toca.secOff.go': 'Abrir Hablar para traerlo de vuelta',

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

  // Sin agentes conectados
  'toca.noAgents.title': 'Ningún agente conectado',
  'toca.noAgents.waiting': {
    one: 'Un ítem está en turno de un agente y espera a que alguien lo tome. Conecta un agente y empezará por él.',
    other:
      '{count} ítems están en turno de un agente y esperan a que alguien los tome. Conecta un agente y empezará por el más antiguo.',
  },
  'toca.noAgents.nothing':
    'Nada espera a un agente ahora. Conecta un agente y tomará lo que llegue a su turno.',
  // Con el asistente presente (D-596db5): sin agente de trabajo, y el asistente no es nadie.
  'toca.noWorkers.title': NO_WORKER_CAP.es,
  'toca.noWorkers.assistant': 'Tu asistente está {assistant}; no toma ítems.',

  // La línea de actividad de un agente (en su ficha)
  'toca.agent.trace': 'Últimas dos horas de {agent}',
  'toca.axis.from': '−2 h',
  'toca.axis.mid': '−1 h',
  'toca.axis.now': 'ahora',
  'toca.connect': 'Conectar un agente',
  'toca.colophon': 'Hoy entregaron {handed}, aprobaste {approved} y devolviste {sent} con notas.',
} satisfies Partial<Catalog>;
