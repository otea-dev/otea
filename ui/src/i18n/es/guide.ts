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
  'guide.start.body': 'Conecta tu agente en tu equipo: desde ese momento te habla aquí.',
  'guide.start.tip': 'Usa tu propia cuenta y tu plan.',
  'guide.start.points': 'cómo conectar tu asistente',
  'guide.start.when': 'Aparece en un proyecto que aún no tiene asistente.',

  'guide.talk.title': 'Cuéntale cómo trabajas',
  'guide.talk.body':
    'Háblale como a la sesión de tu agente. Con lo que le cuentes diseña los tableros, la ruta entre tú y los agentes, para tu caso.',
  'guide.talk.tip': 'Discútelos y cámbialos cuando quieras.',
  'guide.talk.points': 'la conversación con tu asistente y su caja para escribir',
  'guide.talk.ask': '¿Cómo hacemos los tableros para mi caso?',
  'guide.talk.when': 'Aparece cuando tu asistente se conecta.',

  'guide.agents.title': 'Quién trabaja aquí',
  'guide.agents.body':
    'Cuando conectes agentes, aquí verás quién está y qué hace cada uno. Ellos hacen el trabajo; tu asistente lo organiza.',
  'guide.agents.tip': 'Conecta el primero cuando tu tablero esté publicado.',
  // Para quien ya tiene un tablero (el primero ya se puede conectar) y para quien ya tiene agentes
  // aquí (no hay nada que conectar: es un botón que se abre).
  'guide.agents.tipBoard': 'Tu tablero está publicado: ya puedes conectar el primero.',
  'guide.agents.bodyHere':
    'Aquí ves quién está y qué hace cada uno. Ellos hacen el trabajo; tu asistente lo organiza.',
  'guide.agents.tipHere': 'Ábrelo para ver qué hace cada uno.',
  'guide.agents.points': 'el botón de los agentes, arriba',
  'guide.agents.ask': '¿Cómo conecto un agente y qué hace cada uno?',
  'guide.agents.when':
    'Aparece después de la conversación, si eliges Seguir, o cuando publiques tu primer tablero.',

  'guide.board.title': 'Tu primer tablero',
  'guide.board.body':
    'Es la ruta de cada pedido: quién lo hace en cada paso y cuándo te toca a ti.',
  'guide.board.tip': 'Está publicado: ya puede recibir pedidos.',
  'guide.board.points': 'los pasos del tablero',
  'guide.board.ask': '¿Cómo cambio los pasos de mi tablero?',
  'guide.board.when': 'Aparece cuando publiques tu primer tablero.',

  'guide.task.title': 'Tu primera tarea ya empezó',
  'guide.task.body':
    'Puedes irte: Otea también se abre en tu teléfono, para leer y aprobar lo que te toque.',
  'guide.task.bodyPaired':
    'Puedes dejarlo trabajar: lo que te toque lo lees y apruebas aquí y desde tu teléfono.',
  'guide.task.bodyHere': 'Puedes dejarlo trabajar: lo que te toque, lo lees y apruebas desde aquí.',
  'guide.task.tip': 'Déjale una nota: no lo detiene.',
  'guide.task.points': 'el botón Dejar una nota',
  'guide.task.ask': '¿Qué hago mientras el agente trabaja y cómo le dejo una nota?',
  'guide.task.when': 'Aparece cuando un agente tome una tarea tuya.',

  'guide.toca.title': 'Lo que te toca',
  'guide.toca.body':
    'Un punto azul es algo que espera tu decisión. Cuando decides, sigue su camino.',
  'guide.toca.tip': 'Ábrelas una por una: el número baja solo.',
  'guide.toca.points': 'la primera cosa que te espera',
  'guide.toca.ask': '¿Qué es lo que me toca y cómo lo decido?',
  'guide.toca.when': 'Aparece cuando algo espere tu decisión.',

  'guide.review.title': 'Tu primera revisión',
  'guide.review.body': 'Aprueba, o devuelve con notas: puedes dejarlas en una línea o en una zona.',
  'guide.review.tip':
    'Aprobar lo pasa al paso siguiente, o lo cierra si no hay otro. Integrar código es un paso aparte, cuando tu tablero lo tiene.',
  'guide.review.points': 'los botones Aprobar y Devolver',
  'guide.review.pointsPhone': 'los botones Aprobar y Devolver, al pie',
  'guide.review.ask': '¿Qué pasa cuando apruebo o devuelvo un ítem?',
  'guide.review.when': 'Aparece cuando un agente te entregue algo.',

  'guide.paperwork.title': 'Qué cambia si dices que sí',
  'guide.paperwork.body':
    'Cada cambio tiene pasos de rutina que hoy hace el agente. Con un sí, desde la próxima tarea que tome los hace Otea: prepara su copia, corre las pruebas que aceptes y agrega al proyecto lo aprobado (también en tu repositorio en línea, si tienes uno).',
  'guide.paperwork.tip':
    'Otea no agrega nada sin tu aprobación. Puedes cambiarlo después en Configuración.',
  'guide.paperwork.points': 'la propuesta de Otea y sus dos respuestas',
  'guide.paperwork.ask': '¿Qué cambia si Otea hace los pasos de rutina?',
  'guide.paperwork.when':
    'Aparece cuando Otea te propone encargarse de lo rutinario de cada cambio.',

  'guide.round2.title': 'Volvió lo que devolviste',
  'guide.round2.body':
    'Compara esta ronda con la anterior: lado a lado, superpuestas o por diferencia.',
  'guide.round2.tip': 'Lo nuevo viene marcado.',
  'guide.round2.points': 'la línea de las rondas y Comparar',
  // En el escritorio la línea de las rondas está sobre la entrega.
  'guide.round2.bodyDesk':
    'Sobre la entrega ves en qué ronda estás, y puedes comparar lado a lado lo que cambió desde la anterior.',
  'guide.round2.pointsDesk': 'la línea de las rondas y Comparar',
  'guide.round2.ask': '¿Cómo comparo esta ronda con la anterior?',
  'guide.round2.when': 'Aparece cuando vuelva lo que devolviste.',

  'guide.renewed.title': 'Una sesión nueva',
  'guide.renewed.body':
    'Con esta opción encendida, tras una hora sin uso tu asistente empieza de cero con tus reglas y los últimos mensajes. Lo anterior sigue en Otea y lo consulta cuando le hace falta.',
  'guide.renewed.tip': 'Se enciende o se apaga en el equipo, en Configuración, en Asistente.',
  'guide.renewed.points': 'la línea y lo que conserva',
  'guide.renewed.ask': '¿Qué conservas cuando empiezas una sesión nueva?',
  'guide.renewed.when':
    'Aparece la primera vez que tu asistente empieza una sesión nueva tras un rato sin uso.',

  'guide.accounts.title': 'Tus cuentas',
  'guide.accounts.body':
    'Cada cuenta tiene su inicio de sesión y su cuota, y todas comparten tus ajustes, skills y servidores MCP. Aquí eliges cuál usa el asistente de este proyecto.',
  'guide.accounts.tip': 'Al cambiarla empieza una sesión nueva que conoce la conversación.',
  'guide.accounts.points': 'tus cuentas',
  'guide.accounts.ask': '¿Qué comparten mis cuentas y qué queda aparte?',
  'guide.accounts.when': 'Aparece en Configuración cuando agregas una segunda cuenta.',

  'guide.rules.title': 'Dilo una sola vez',
  'guide.rules.body':
    'Una regla sobre cómo te gusta trabajar queda guardada, y Otea se la da a cada agente cuando toca su tarea.',
  'guide.rules.tip': 'Están todas en la pestaña Reglas, al lado de Temas.',
  'guide.rules.points': 'tu regla',
  'guide.rules.ask': '¿Qué reglas me guardas y cómo las cambio?',
  'guide.rules.when': 'Aparece cuando se guarda o se propone la primera regla.',

  'guide.rounds.title': 'Las rondas, en una línea',
  'guide.rounds.body':
    'Dice qué ronda ves. Puedes compararla con la anterior, o abrir una de antes en la lista de al lado.',
  'guide.rounds.tip': 'La línea no crece con más rondas.',
  'guide.rounds.points': 'la línea de las rondas',
  'guide.rounds.ask': '¿Cómo comparo esta ronda con la anterior?',
  'guide.rounds.when': 'Aparece al abrir un ítem con más de una ronda.',

  'guide.quiet.title': 'Un ítem sin novedades',
  'guide.quiet.body': 'Que no haya novedades no dice si el agente sigue trabajando.',
  // Said of an agent Otea knows left (its session ended), as the row says it.
  'guide.quiet.bodyGone': 'El agente se fue: su sesión terminó y nadie está en este ítem.',
  'guide.quiet.tip': 'Si necesitas que avance, retómalo o dáselo a otro agente.',
  'guide.quiet.points': 'el aviso de sin novedades y los botones Retomar y Reasignar',
  'guide.quiet.ask': '¿Qué hago con un ítem sin novedades?',
  'guide.quiet.when': 'Aparece cuando un ítem no da señales y nadie está en él.',

  'guide.waiting.title': '¿Espera a otra persona?',
  'guide.waiting.body':
    'Esto lleva {days} días o más esperándote. Si depende de otra persona, márcalo.',
  'guide.waiting.tip': 'Queda aparte, con quién y desde cuándo, y deja de contar como tuyo.',
  'guide.waiting.points': 'el botón Marcar que espera a otra persona',
  'guide.waiting.ask': '¿Cómo marco que algo espera a otra persona?',
  'guide.waiting.when': 'Aparece cuando algo tuyo lleve {days} días o más esperando.',

  'guide.nofit.title': 'Esto pide otro tablero',
  'guide.nofit.body':
    'Un pedido que no encaja en tu tablero puede tener el suyo, con su propia ruta.',
  'guide.nofit.tip': 'Tu asistente esbozó uno: léelo en Studio y publícalo.',
  'guide.nofit.points': 'el tablero que esbozó tu asistente',
  'guide.nofit.ask': '¿Por qué otro tablero y qué cambia cuando lo publique?',
  'guide.nofit.when': 'Aparece cuando tu asistente esboce otro tablero junto al tuyo.',

  'guide.tray.title': 'Cerrar no es salir',
  'guide.tray.body': 'Al cerrar la ventana, Otea sigue abierta en la bandeja del sistema.',
  'guide.tray.tip': 'Para salir de verdad, abre su icono en la bandeja y elige Salir de Otea.',
  'guide.tray.points': 'un dibujo del icono de Otea en la bandeja y su menú',
  'guide.tray.ask': '¿Cómo salgo de Otea por completo?',
  'guide.tray.when':
    'Aparece la primera vez que cierres la ventana de la app (solo la app de escritorio en Windows y macOS).',
  'guide.tray.picture': 'Un dibujo del icono de Otea en la bandeja del sistema, con su menú',
  'guide.tray.open': 'Abrir Otea',
  'guide.tray.switch': 'Cambiar de proyecto…',
  'guide.tray.quit': 'Salir de Otea',

  'guide.space.title': '{name} ocupa más de 1 GB',
  'guide.space.body':
    'En Configuración puedes liberar las capturas, los videos y los archivos grandes de ítems cerrados hace tiempo: quedan 7 días en la papelera antes de borrarse. Su texto, sus notas y sus decisiones quedan.',
  'guide.space.tip': 'No se libera nada si no eliges un plazo.',
  'guide.space.points': 'el menú del proyecto, donde está Configuración',
  'guide.space.ask': '¿Qué quita liberar espacio y qué queda?',
  'guide.space.when': 'Aparece una vez por proyecto, cuando sus datos pasan de 1 GB.',
  'guide.space.go': 'Abrir Configuración',

  // La primera visita al editor: cuatro cajas que siguen una a la otra con «Seguir».
  'guide.editor-route.title': 'La ruta de cada ítem',
  'guide.editor-route.body':
    'Cada ítem recorre estos pasos, de izquierda a derecha. En la línea de arriba trabajan los agentes; en la de abajo, te toca a ti.',
  'guide.editor-route.tip': 'Nada llega a los agentes hasta que publiques.',
  'guide.editor-route.points': 'la línea de pasos',
  'guide.editor-route.ask': '¿Cómo cambio la ruta de mi tablero?',
  'guide.editor-route.when': 'Aparece la primera vez que abras el editor de un tablero.',

  'guide.editor-card.title': 'Qué pide cada paso',
  'guide.editor-card.body':
    'Aquí eliges quién hace el paso y quién lo revisa, y qué tiene que entregar el agente para poder seguir.',
  'guide.editor-card.tip': 'Si entrega sin algo obligatorio, la entrega se rechaza.',
  'guide.editor-card.points': 'quién hace y revisa el paso, y su entrega',
  'guide.editor-card.ask': '¿Cómo decido qué entrega el agente en un paso?',
  'guide.editor-card.when': 'Aparece en el editor, con la tarjeta de un paso abierta.',

  'guide.editor-reads.title': 'Lo que lee el agente',
  'guide.editor-reads.body':
    'En esta pestaña ves el texto exacto que Otea le da a un agente en este paso.',
  'guide.editor-reads.tip': 'Cambia el paso y aquí se actualiza al momento.',
  'guide.editor-reads.points': 'las pestañas de la vista previa',
  'guide.editor-reads.ask': '¿Qué lee el agente cuando toma un paso de mi tablero?',
  'guide.editor-reads.when': 'Aparece en el editor, junto a la vista previa.',

  'guide.editor.title': 'Pruébalo antes de publicar',
  'guide.editor.body':
    'Probar te deja recorrer el tablero en una copia, haciendo de agente y de ti. No se guarda nada.',
  'guide.editor.tip': 'Publicar da la versión nueva a los agentes.',
  'guide.editor.points': 'los botones Probar y Publicar',
  'guide.editor.ask': '¿Cómo pruebo mi tablero antes de publicarlo?',
  'guide.editor.when': 'Aparece cuando un tablero tiene cambios sin publicar.',

  'guide.lanes.title': 'Carriles, cada uno a su lado',
  'guide.lanes.body':
    'La conversación puede llevar tus mensajes a la derecha y los del asistente a la izquierda, cada uno en su carril. Este botón lo cambia.',
  'guide.lanes.tip': 'Tu vista sigue como estaba hasta que lo uses.',
  'guide.lanes.points': 'el botón de los carriles',
  'guide.lanes.ask': '¿Qué cambia con los carriles separados?',
  'guide.lanes.when': 'Aparece en la conversación, hasta que uses el botón de los carriles.',

  'guide.direct.title': 'Tu asistente puede conectarse directo',
  'guide.direct.body':
    'Ahora Otea puede abrir tu agente y pasarle lo que escribes: contesta al momento, sin terminal ni texto que pegar, y ves sus palabras mientras las escribe. Usa tu cuenta y tu plan.',
  'guide.direct.tip': 'A mano sigue funcionando: nada cambia si no lo eliges.',
  'guide.direct.points': 'tu asistente, en la barra lateral',
  'guide.direct.ask': '¿Qué cambia si mi asistente se conecta directo?',
  'guide.direct.when':
    'Aparece si conectaste tu asistente a mano y en este equipo hay un agente que Otea puede abrir.',
  'guide.direct.go': 'Elegir cómo se conecta',

  'guide.turns.title': 'Turnos para tareas pesadas',
  'guide.turns.body':
    'Varios proyectos trabajando a la vez se disputan el mismo equipo. Con los turnos, los agentes piden turno antes de una tarea pesada y Otea las ordena según los recursos libres.',
  'guide.turns.tip': 'Vienen apagados: los prendes tú, en Configuración, cuando quieras.',
  'guide.turns.points': 'el menú del proyecto, donde está Configuración',
  'guide.turns.pointsShown': 'el interruptor de los turnos',
  'guide.turns.ask': '¿Qué cambia si prendo los turnos para tareas pesadas?',
  'guide.turns.when':
    'Aparece cuando hay agentes trabajando en dos proyectos o más a la vez y los turnos están apagados.',
  'guide.turns.go': 'Abrir Configuración',

  'guide.meter.title': 'Cómo leer los recursos',
  'guide.meter.body':
    'En azul, lo que usan los agentes; en gris, todo lo demás. Tócalo para ver los últimos 10 minutos y quién espera turno y por qué.',
  'guide.meter.bodyShort':
    'Aquí ves cuánto se usa de CPU, RAM y GPU. Tócalo para separar lo de los agentes de todo lo demás y ver quién espera turno y por qué.',
  'guide.meter.tip': 'Ahí mismo eliges cuánto te dejan libre los turnos.',
  'guide.meter.points': 'el medidor de recursos, en el menú',
  'guide.meter.ask': '¿Cómo leo los recursos del equipo y por qué espera una tarea?',
  'guide.meter.when': 'Aparece la primera vez que veas el medidor, con los turnos prendidos.',

  'guide.report.title': 'Cuéntanos qué falla',
  'guide.report.body':
    'Con «Enviar comentario» nos cuentas qué falla o qué te gustaría, con una captura que puedes marcar.',
  'guide.report.bodyPhone':
    'En Panel, con «Enviar comentario», nos cuentas qué falla o qué te gustaría, con una imagen que puedes marcar.',
  'guide.report.tip': 'Antes de enviar ves todo lo que sale.',
  'guide.report.points': 'el botón Enviar comentario',
  'guide.report.pointsPhone': 'el botón Panel, donde está Enviar comentario',
  'guide.report.when': 'Aparece cuando tienes una invitación para enviar comentarios.',

  'guide.everywhere.title': 'Te toca, de todos tus proyectos',
  'guide.everywhere.body':
    'Ya te tocan cosas en más de un proyecto. Con «Todos», arriba en Te toca, las ves juntas, con las mismas secciones que en cada uno, y una pregunta se responde en su fila.',
  'guide.everywhere.tip': 'Lo que abras de otro proyecto trae un camino de vuelta a la lista.',
  'guide.everywhere.points': 'el cambio entre este proyecto y todos, arriba en Te toca',
  'guide.everywhere.ask': '¿Qué me toca en todos mis proyectos?',
  'guide.everywhere.when': 'Aparece cuando te tocan cosas en dos proyectos.',
  'guide.progress.title': 'Por dónde iba el agente',
  'guide.progress.body':
    'Un agente puede escribir aquí qué probó y qué falta. Quien tome el ítem después lo lee.',
  'guide.progress.tip': 'Son palabras del agente: Otea no las comprueba.',
  'guide.progress.points': 'la nota de avance',
  'guide.progress.ask': '¿Qué es la nota de avance que un agente deja en un ítem?',
  'guide.progress.when': 'Aparece la primera vez que abras un ítem con una nota de avance.',

  'guide.language.title': 'El idioma de Otea',
  'guide.language.body':
    'Otea habla el idioma de tu navegador hasta que elijas uno. Solo cambia la interfaz: tableros, pedidos y lo que escriben los agentes quedan en su idioma.',
  'guide.language.bodyAuto':
    'Está en español porque así lo pide tu navegador ({tag}). Tableros, pedidos y lo que escriben los agentes quedan en su idioma.',
  'guide.language.tip': 'Se cambia en Preferencias, en «idioma».',
  'guide.language.tipPhone': 'Se cambia en Panel, en Preferencias.',
  'guide.language.points': 'el botón Preferencias',
  'guide.language.pointsPhone': 'el botón Panel, donde está Preferencias',
  'guide.language.when': 'Aparece cuando Otea toma el idioma de tu navegador.',
  // El botón que lo cambia ahí mismo, siempre escrito en el idioma al que lleva.
  'guide.language.toEn': 'Switch to English',
  'guide.language.toEs': 'Cambiar a español',

  // La única pregunta a quien usaba Otea antes de que tuviera guías.
  'guide.question.title': 'Otea ahora tiene guías',
  'guide.question.body':
    'Son cuadros como este: cuando algo entra en juego, te dicen qué es y qué puedes hacer.',
  'guide.question.on': 'Dejarlas activas',
  'guide.question.off': 'Apagarlas',
  'guide.question.where': 'Siempre están en Preferencias › Guía.',
  'guide.question.wherePhone': 'Siempre están en Panel › Preferencias › Guía.',
  'guide.question.closing': 'Si cierras esto, quedan activas.',
  'guide.question.see': 'Ver la guía',
  'guide.question.close': 'Cerrar',
  'guide.question.points': 'el botón Preferencias',
  'guide.question.pointsPhone': 'el botón Panel, donde está Preferencias',

  // La página de la guía y su entrada desde Preferencias.
  'guide.page.title': 'Guía',
  'guide.page.dek':
    'Lo que Otea te cuenta en pantalla, reunido y en el orden en que lo vas encontrando. Léelo aquí o pide que te muestre dónde está.',
  'guide.page.switch': 'Guías en pantalla',
  'guide.page.hintOn': 'Cada guía sale una sola vez, cuando sirve. Aquí las tienes todas.',
  'guide.page.hintOff':
    'No sale ninguna sola. Aquí siguen todas, y «Mostrarme dónde» funciona igual.',
  'guide.page.rearm': 'Mostrarlas de nuevo',
  'guide.page.rearmed': 'Se mostrarán de nuevo',
  'guide.page.show': 'Mostrarme dónde',
  'guide.page.seenOn': 'Vista el {date}',
  'guide.page.entry': 'Guía',
  'guide.page.read': 'Leer la guía completa…',
  'guide.page.keyOpen': 'Abrir la guía',
  'guide.page.phoneNote': 'Las guías que son solo del escritorio no se listan aquí.',
  'guide.page.lane': 'Los momentos de la guía, en el orden en que los encuentras',
  'guide.page.shown': 'Aquí está',
  'guide.page.known': 'Ya lo habías hecho',
  'guide.page.newIn': 'Nuevo en {version}',
  'guide.page.notHere': 'Eso no está a la vista ahora. Aparece cuando hay algo que mostrar.',
  'guide.group.start': 'Empezar',
  'guide.group.start.note': 'Lo primero, antes de tener nada.',
  'guide.group.first': 'Primeros pasos',
  'guide.group.first.note': 'La primera vez que algo ocurre.',
  'guide.group.later': 'Más adelante',
  'guide.group.later.note': 'Cuando hagan falta.',
  'guide.group.news': 'Novedades',
  'guide.group.news.note': 'Lo que trajeron las últimas versiones.',
} as const;
