// El área de la guía en pantalla del catálogo en español (G1): el cuadro que sale la primera vez que
// algo entra en juego, y la página de la guía. Habla Otea: sin primera persona y sin prometer lo que
// el producto no hace (sin avisos en un teléfono por la red de casa, «los agentes» solo donde los
// hay). Las palabras de cada momento las leen el cuadro y la página: una sola fuente. Un momento es
// título, texto, consejo, lo que señala (para un lector de pantalla) y la pregunta que «Pregúntale
// más» escribe en la caja de la conversación.
export const guide = {
  'guide.ok': 'Entendido',
  'guide.next': 'Seguir',
  'guide.ask': 'Pregúntale más',
  'guide.off': 'Apagar las guías',
  'guide.offTitle': 'Guías apagadas',
  'guide.offSaid': 'Quedan en Preferencias › Guía, para leerlas cuando quieras.',
  'guide.offGo': 'Ver la guía',
  'guide.back': 'Volver a la guía',
  'guide.points': 'Señala',
  'guide.news': 'nuevo en esta versión',

  'guide.start.title': 'Empieza por tu asistente',
  'guide.start.body': 'Copia este texto y pégalo en tu agente: se conecta solo y te habla aquí.',
  'guide.start.tip': 'Mejor en una conversación nueva.',
  'guide.start.points': 'el texto para copiar',
  'guide.start.when': 'Aparece en un proyecto que aún no tiene asistente.',

  'guide.talk.title': 'Cuéntale cómo trabajas',
  'guide.talk.body':
    'Háblale como a la sesión de tu agente. Con lo que le cuentes diseña los tableros, la ruta entre tú y los agentes, para tu caso.',
  'guide.talk.tip': 'Discútelos y cámbialos cuando quieras.',
  'guide.talk.points': 'la conversación con tu asistente y su caja para escribir',
  'guide.talk.ask': '¿Cómo armamos los tableros de mi caso?',
  'guide.talk.when': 'Aparece cuando tu asistente se conecta.',

  'guide.agents.title': 'Quién trabaja aquí',
  'guide.agents.body':
    'Cuando conectes agentes, aquí verás quién está y qué hace cada uno. Ellos hacen el trabajo; tu asistente lo organiza.',
  'guide.agents.tip': 'Conecta el primero cuando tu tablero esté publicado.',
  'guide.agents.points': 'el botón de los agentes, arriba',
  'guide.agents.ask': '¿Cómo conecto un agente y qué hace cada uno?',
  'guide.agents.when': 'Aparece cuando tu asistente se conecta.',

  'guide.board.title': 'Tu primer tablero',
  'guide.board.body':
    'Es la ruta de cada pedido: quién lo hace en cada paso y cuándo te toca a ti.',
  'guide.board.tip': 'Está publicado: ya puede recibir pedidos.',
  'guide.board.points': 'los pasos del tablero',
  'guide.board.ask': '¿Cómo cambio los pasos de mi tablero?',
  'guide.board.when': 'Aparece cuando publiques tu primer tablero.',

  'guide.task.title': 'Tu primera tarea ya está en marcha',
  'guide.task.body':
    'Puedes irte: Otea también se abre en tu teléfono, para leer y aprobar lo que te toque.',
  'guide.task.bodyPaired':
    'Puedes dejarlo trabajar: lo que te toque lo lees y apruebas aquí y desde tu teléfono.',
  'guide.task.bodyPhone':
    'Puedes dejarlo trabajar: lo que te toque, lo lees y apruebas desde aquí.',
  'guide.task.tip': 'Déjale una nota: no lo detiene.',
  'guide.task.points': 'el botón Dejar una nota',
  'guide.task.ask': '¿Qué hago mientras el agente trabaja y cómo le dejo una nota?',
  'guide.task.when': 'Aparece cuando un agente tome una tarea tuya.',

  'guide.toca.title': 'Lo que te toca',
  'guide.toca.body':
    'Un punto azul es algo que espera tu decisión. Cuando decides, sigue su camino.',
  'guide.toca.tip': 'Ábrelas de a una: el número baja solo.',
  'guide.toca.points': 'la primera cosa que te espera',
  'guide.toca.ask': '¿Qué es lo que me toca y cómo lo decido?',
  'guide.toca.when': 'Aparece cuando algo espere tu decisión.',

  'guide.review.title': 'Tu primera revisión',
  'guide.review.body': 'Aprueba, o devuelve con comentarios: puedes comentar una línea o una zona.',
  'guide.review.tip':
    'Aprobar no integra aún: si tu tablero integra código, lo hace su último paso.',
  'guide.review.points': 'los botones Aprobar y Devolver',
  'guide.review.pointsPhone': 'los botones Aprobar y Devolver, al pie',
  'guide.review.ask': '¿Qué pasa cuando apruebo o devuelvo un ítem?',
  'guide.review.when': 'Aparece cuando un agente te entregue algo.',

  // La página de la guía y su entrada desde Preferencias.
  'guide.page.title': 'Guía',
  'guide.page.dek':
    'Lo que Otea te cuenta en pantalla, reunido y en el orden en que lo vas encontrando. Léelo aquí o pide que te muestre dónde está.',
  'guide.page.switch': 'Guías en pantalla',
  'guide.page.hintOn': 'Cada guía sale una sola vez, cuando sirve. Aquí las tienes todas.',
  'guide.page.hintOff':
    'No sale ninguna sola. Aquí siguen todas, y «Mostrarme dónde» funciona igual.',
  'guide.page.rearm': 'Que vuelvan a salir',
  'guide.page.rearmed': 'Volverán a salir',
  'guide.page.show': 'Mostrarme dónde',
  'guide.page.seenOn': 'Vista el {date}',
  'guide.page.entry': 'Guía',
  'guide.page.read': 'Leer la guía completa…',
  'guide.page.keyOpen': 'Abrir la guía',
  'guide.page.phoneNote': 'Las guías que son solo del escritorio no se listan aquí.',
  'guide.page.lane': 'Los momentos de la guía, en el orden en que los encuentras',
  'guide.page.shown': 'Aquí está',
  'guide.group.start': 'Empezar',
  'guide.group.start.note': 'Lo primero, antes de tener nada.',
  'guide.group.first': 'Primeros pasos',
  'guide.group.first.note': 'La primera vez que algo ocurre.',
  'guide.group.later': 'Más adelante',
  'guide.group.later.note': 'Cuando llega el caso.',
  'guide.group.news': 'Novedades',
  'guide.group.news.note': 'Lo que trajeron las últimas versiones.',
} as const;
