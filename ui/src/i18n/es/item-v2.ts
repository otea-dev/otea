import type { Catalog } from '../i18n.ts';

// El área item-v2 del catálogo en español: la página del ítem: lo que se pidió, lo que se entregó, la
// decisión (con su barra siempre a la vista) y, más abajo, lo que se puede leer aparte.
export const itemV2 = {
  'iv2.asked': 'Lo que se pidió',
  'iv2.delivery': 'Lo que se entregó',
  'iv2.deliveryRound': 'Ronda {n}',
  'iv2.review': 'Revisar la entrega',
  'iv2.reviewAria': 'Revisar la entrega, archivo por archivo',
  'iv2.viewHere': 'Ver aquí',
  'iv2.hideHere': 'Ocultar',
  'iv2.openFile': 'Abrir {name}',
  'iv2.markNew': 'nuevo en esta ronda',
  'iv2.markChanged': 'cambiado en esta ronda',
  'iv2.markSame': 'sin cambios',
  'iv2.unchanged': {
    one: 'Sin cambios en esta ronda: {names}',
    other: 'Sin cambios en esta ronda ({count}): {names}',
  },
  'iv2.more': '+{count} más',
  'iv2.diffStat': {
    one: '{count} archivo · +{add} −{del}',
    other: '{count} archivos · +{add} −{del}',
  },
  'iv2.lines': { one: '{count} línea', other: '{count} líneas' },
  'iv2.noPreview': 'Sin vista previa',
  'iv2.requiredEmpty': 'Obligatorio, todavía sin adjuntar',
  'iv2.short.unseen': { one: '{n} archivo sin ver', other: '{n} de {total} sin ver' },
  'iv2.short.notes': { one: '{count} nota', other: '{count} notas' },
  'iv2.whole.unseen': {
    one: '{n} de {total} archivo sin ver',
    other: '{n} de {total} archivos sin ver',
  },
  'iv2.whole.notes': { one: '{count} nota sin enviar', other: '{count} notas sin enviar' },
  'iv2.allSeen': 'Todo visto',
  'iv2.unshown': {
    one: '1 archivo demasiado grande, sin mostrar',
    other: '{count} archivos demasiado grandes, sin mostrar',
  },
  'iv2.short.required': { one: 'falta {count} obligatorio', other: 'faltan {count} obligatorios' },
  'iv2.whole.required': {
    one: 'falta {count} parte obligatoria',
    other: 'faltan {count} partes obligatorias',
  },
  // What the status line says while Aprobar asks: what was not done, in few words.
  'iv2.reason.unseen': {
    one: 'No revisaste {n} de {total} archivo',
    other: 'No revisaste {n} de {total} archivos',
  },
  'iv2.reason.required': {
    one: 'falta {count} obligatorio',
    other: 'faltan {count} obligatorios',
  },
  'iv2.reason.notes': {
    one: 'dejaste {count} nota sin enviar',
    other: 'dejaste {count} notas sin enviar',
  },
  'iv2.reason.flagged': {
    one: '{count} marcado para cambiar',
    other: '{count} marcados para cambiar',
  },
  'iv2.again.flagged': {
    one: 'Marcaste {count} para cambiar',
    other: 'Marcaste {count} para cambiar',
  },
  'iv2.reason.drafts': {
    one: '{count} nota sin guardar',
    other: '{count} notas sin guardar',
  },
  'iv2.again.drafts': {
    one: 'Escribiste {count} nota sin guardar',
    other: 'Escribiste {count} notas sin guardar',
  },
  'iv2.reason.questions': {
    one: '{count} pregunta sin enviar',
    other: '{count} preguntas sin enviar',
  },
  'iv2.again.questions': {
    one: 'Escribiste {count} pregunta sin enviar',
    other: 'Escribiste {count} preguntas sin enviar',
  },
  'iv2.reason.refused': {
    one: '{count} nota no se envió',
    other: '{count} notas no se enviaron',
  },
  'iv2.again.refused': {
    one: 'Tu equipo no aceptó {count} nota',
    other: 'Tu equipo no aceptó {count} notas',
  },
  'iv2.reason.waiting': { one: '{count} nota en cola', other: '{count} notas en cola' },
  'iv2.again.waiting': {
    one: '{count} nota todavía no llegó a tu equipo',
    other: '{count} notas todavía no llegaron a tu equipo',
  },
  'iv2.reason.verdicts': {
    one: '{count} veredicto sin guardar',
    other: '{count} veredictos sin guardar',
  },
  'iv2.again.verdicts': {
    one: '{count} veredicto que diste no llegó a tu equipo',
    other: '{count} veredictos que diste no llegaron a tu equipo',
  },
  'iv2.reason.unread': 'Falta leer qué queda por ver',
  'iv2.again.unread': 'Otea no ha leído todavía qué falta por ver',
  'iv2.ask.any': '¿{action} igual?',
  'iv2.again.required': {
    one: 'Falta {count} parte obligatoria',
    other: 'Faltan {count} partes obligatorias',
  },
  'iv2.notices': { one: '{count} aviso', other: '{count} avisos' },
  'iv2.again': '{text}. Elige {action} otra vez para aprobar igualmente.',
  'iv2.again.unseen': {
    one: 'No revisaste {n} de {total} archivo',
    other: 'No revisaste {n} de {total} archivos',
  },
  'iv2.again.notes': {
    one: 'Dejaste {count} nota sin enviar',
    other: 'Dejaste {count} notas sin enviar',
  },
  'iv2.again.both': {
    one: 'No revisaste {n} de {total} archivos y dejaste {count} nota sin enviar',
    other: 'No revisaste {n} de {total} archivos y dejaste {count} notas sin enviar',
  },
  'iv2.noticesAria': 'Lo que conviene saber antes de aprobar',
  'iv2.decision': 'Tu decisión',
  'rounds.away': 'Estás viendo la ronda {n}',
  'rounds.back': 'Volver a la actual',
  'rounds.now': 'actual',
  'rounds.compareWith': 'Comparar con la {n}',
  'rounds.comparing': 'Comparando {a} → {b}',
  'rounds.earlierMenu': 'Rondas anteriores',
  'rounds.earlierShort': 'Anteriores',
  'rounds.actsOn': 'Estos botones actúan sobre la ronda {n}',
  'iv2.blockedBy': 'Lo frena',
  'iv2.blockedTail': {
    one: 'No se puede aprobar hasta que termine.',
    other: 'No se puede aprobar hasta que terminen.',
  },
  'iv2.blockedParts': 'Espera a sus partes',
  'iv2.moreInfo': 'Más información',
  'iv2.f.integration': 'Rama e integración',
  'iv2.f.integrationNotices': { one: '{count} sobre la rama', other: '{count} sobre la rama' },
  'iv2.f.data': 'Datos',
  'iv2.round.files': {
    one: '{count} archivo en la ronda {n} · {all} en total',
    other: '{count} archivos en la ronda {n} · {all} en total',
  },
  'iv2.round.none': 'ninguno en la ronda {n} · {all} en total',
  'iv2.round.earlier': {
    one: 'Rondas anteriores y otros archivos · {count} que no está en la ronda {n}',
    other: 'Rondas anteriores y otros archivos · {count} que no están en la ronda {n}',
  },
  'iv2.round.noFiles': 'La ronda {n} no trajo archivos. Los anteriores están a un clic.',
  'iv2.round.noneLast': 'La ronda {n} no trajo ninguno; el último es de la ronda {last}.',
  'iv2.round.noneElse':
    'La ronda {n} no trajo ninguno; el último está entre los archivos anteriores.',
  'iv2.round.empty': 'Sin archivos en la ronda {n}.',
  'iv2.f.rounds': 'Rondas y notas',
  'iv2.f.links': 'Enlaces y partes',
  'iv2.f.history': 'Historial',
  'iv2.f.historyCount': { one: '{count} evento', other: '{count} eventos' },
  'iv2.f.moreRequest': 'El resto del pedido',
  'iv2.f.earlier': 'Rondas anteriores y otros archivos',
} as const satisfies Partial<Catalog>;
