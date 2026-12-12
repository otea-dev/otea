import { DONE, MOTIVE, STEP } from './model.ts';
import { EFFORT_SIZES, EMPTY, w } from './template-words.ts';
import type { Template } from './templates.ts';
import { CHANGES, MAINLINE } from './templates-flows.ts';

// The starter catalogue: generic boards named by what they manage, each a base a person adapts to
// their own fields and steps: bugs, changes, research, decisions, content, visual design and
// experiments (the two sets, ideas to tasks and deliveries with PRs, live in templates-flows).
// Keys are kept as the ids the boards were designed with.

const BUG_REPORTS: Template = {
  key: 'bug-reports',
  icon: 'bug',
  name: w('Bugs', 'Errores'),
  description: w(
    'Bugs, whether you find them or the people who use what you make report them. Nothing is fixed before it is reproduced, and every fix comes with its proof.',
    'Errores, los encuentres tú o los reporte la gente que usa lo que haces. Nada se arregla antes de reproducirlo, y cada arreglo llega con su prueba.',
  ),
  board: w('Bugs', 'Errores'),
  item: w('Bug', 'Error'),
  about: w(
    'Bugs, whether you find them or the people who use what you make report them. Nothing is fixed before it is reproduced, and every fix comes with its proof.',
    'Errores, los encuentres tú o los reporte la gente que usa lo que haces. Nada se arregla antes de reproducirlo, y cada arreglo llega con su prueba.',
  ),
  idle: w(
    'Nothing here for you. Wait with otea wait --turn agent --unclaimed; do not invent work.',
    'No hay nada para ti aquí. Espera con otea wait --turn agent --unclaimed; no inventes trabajo.',
  ),
  parts: [
    {
      key: 'fsaid',
      kind: 'long',
      name: w('What they reported', 'Lo que reportaron'),
      hint: w(
        'the report as the person who hit it wrote it, unedited',
        'el reporte tal como lo escribió quien se encontró el error, sin editar',
      ),
    },
    {
      key: 'fsource',
      kind: 'url',
      name: w('Where it was reported', 'Dónde se reportó'),
      hint: w(
        'link to the issue, ticket, review or message',
        'enlace al issue, ticket, reseña o mensaje',
      ),
    },
    {
      key: 'fenv',
      kind: 'text',
      name: w('Where it happens', 'Dónde pasa'),
      hint: w(
        'version, platform, browser or device',
        'versión, plataforma, navegador o dispositivo',
      ),
    },
    {
      key: 'fkind',
      kind: 'choice',
      name: w('Kind', 'Clase de fallo'),
      hint: w(
        'what kind of failure; decides the proof the fix needs',
        'qué clase de fallo es; decide la prueba que necesita el arreglo',
      ),
      options: [
        w('Visual', 'Visual'),
        w('Behaviour or crash', 'Comportamiento o cierre'),
        w('Performance', 'Rendimiento'),
      ],
      optionKeys: ['kvisual', 'kbehave', 'kperf'],
      initial: 'kbehave',
    },
    {
      key: 'frepro',
      kind: 'long',
      name: w('Steps to reproduce', 'Cómo reproducirlo'),
      hint: w(
        'numbered steps someone else can follow',
        'pasos numerados que otra persona pueda seguir',
      ),
    },
    {
      key: 'fexp',
      kind: 'long',
      name: w('Expected', 'Lo esperado'),
      hint: w('what should happen', 'qué tendría que pasar'),
    },
    {
      key: 'fgot',
      kind: 'long',
      name: w('Actual', 'Lo que pasa'),
      hint: w('what happens instead', 'qué pasa en cambio'),
    },
    {
      key: 'fsev',
      kind: 'level',
      name: w('Severity', 'Gravedad'),
      hint: w('how much it hurts the people who use it', 'cuánto le duele a quien lo usa'),
    },
    {
      key: 'feffort',
      kind: 'choice',
      name: w('Effort', 'Esfuerzo'),
      hint: w(
        'how much work the fix looks like; an agent estimates it, you correct it',
        'cuánto trabajo parece el arreglo; lo estima un agente y tú lo corriges',
      ),
      ...EFFORT_SIZES,
    },
    {
      key: 'frisk',
      kind: 'level',
      name: w('Risk', 'Riesgo'),
      hint: w(
        'how likely the fix is to break something else',
        'qué tan probable es que el arreglo rompa otra cosa',
      ),
    },
    {
      key: 'farea',
      kind: 'text',
      name: w('Area', 'Área'),
      hint: w('the part of the product it touches', 'la parte del producto que toca'),
    },
    {
      key: 'fbranch',
      kind: 'branch',
      name: w('Branch', 'Rama'),
      hint: w('fix/<id>-<topic>, from main', 'fix/<id>-<tema>, desde main'),
      guard: { push: ['sfix', 'sland'], base: 'main', commit: 'fcommit' },
    },
    {
      key: 'ediff',
      kind: 'code',
      name: w('Changes', 'Cambios'),
      hint: w('git diff main...HEAD of the branch', 'git diff main...HEAD de la rama'),
    },
    {
      key: 'etests',
      kind: 'log',
      name: w('Test output', 'Salida de las pruebas'),
      hint: w(
        'the full test run, with the new test that failed before the fix',
        'la ejecución completa de las pruebas, con la prueba nueva que fallaba antes del arreglo',
      ),
    },
    {
      key: 'ebench',
      kind: 'log',
      name: w('Before and after', 'Antes y después'),
      hint: w(
        'the same measurement before and after the fix',
        'la misma medición antes y después del arreglo',
      ),
    },
    {
      key: 'evideo',
      kind: 'video',
      name: w('Recording', 'Grabación'),
      hint: w('the same steps, now fixed', 'los mismos pasos, ya arreglado'),
      show: 'player',
    },
    {
      key: 'fcommit',
      kind: 'text',
      name: w('Commit on main', 'Commit en main'),
      hint: w('the short hash that landed on main', 'el hash corto que llegó a main'),
    },
  ],
  form: [
    ['fsaid', true],
    ['fsource', false],
  ],
  steps: [
    {
      key: 'scomplete',
      name: w('Complete', 'Completar'),
      doer: 'any',
      reviewer: 'none',
      hand: [
        ['frepro', 'always', false],
        ['fexp', 'always', false],
        ['fgot', 'always', false],
        ['fenv', 'always', false],
        ['feffort', 'no', false],
        ['frisk', 'no', false],
        ['farea', 'no', false],
      ],
      take: w(
        'Read @{fsaid} and @{fsource}. If it is not enough to reproduce, ask the person with otea ask; never guess the steps. Estimate @{feffort}, @{frisk} and @{farea} from what you found; the person corrects them when triaging.',
        'Lee @{fsaid} y @{fsource}. Si no alcanza para reproducirlo, pregunta a la persona con otea ask; nunca adivines los pasos. Estima @{feffort}, @{frisk} y @{farea} con lo que encontraste; la persona los corrige al triar.',
      ),
      skip: true,
    },
    {
      key: 'striage',
      name: w('Triage', 'Triar'),
      doer: 'you',
      reviewer: 'none',
      hand: [
        ['fsev', 'always', false],
        ['fkind', 'always', false],
        ['feffort', 'always', false],
        ['frisk', 'always', false],
      ],
    },
    {
      key: 'sfix',
      name: w('Fix', 'Arreglar'),
      doer: 'any',
      reviewer: 'you',
      hand: [
        ['fbranch', 'always', false],
        ['ediff', 'always', true],
        ['etests', 'when', true, ['fkind', 'kbehave']],
        ['ebench', 'when', true, ['fkind', 'kperf']],
        ['evideo', 'when', true, ['fkind', 'kvisual']],
      ],
      take: w(
        'Reproduce it with @{frepro} before changing code. For behaviour and crashes, write a failing test first; for performance, measure before you change anything.',
        'Reprodúcelo con @{frepro} antes de tocar el código. Para comportamiento y cierres, escribe primero una prueba que falle; para rendimiento, mide antes de cambiar nada.',
      ),
      before: w(
        'Attach the @{ediff}: git diff main...HEAD of @{fbranch}, with the proof its kind of failure asks for.',
        'Adjunta los @{ediff}: el git diff main...HEAD de @{fbranch}, con la prueba que pide su clase de fallo.',
      ),
      review: w(
        'Check the proof shows the same steps as @{frepro}.',
        'Comprueba que la prueba muestra los mismos pasos que @{frepro}.',
      ),
      note: w(
        'the cause in one sentence, and how you checked the fix',
        'la causa en una frase, y cómo comprobaste el arreglo',
      ),
    },
    {
      key: 'sland',
      name: w('Land', 'Integrar'),
      doer: 'any',
      reviewer: 'none',
      hand: [['fcommit', 'always', false]],
      // A branch that no longer applies goes back to Arreglar, to be reviewed again (P1-R2-3).
      ways: ['sfix'],
      take: w(
        'Bring @{fbranch} into main without rewriting commits: a fast-forward push of main or, where main takes changes only through a PR, a PR merged with gh pr merge. If it conflicts with main, do not resolve it here: take it back to @{sfix} with otea handoff <id> --way "@{sfix}" --reason "<what conflicts>", so the resolution is reviewed. The approval is the person\'s yes to land it and to bring their folder up to date: never ask whether to. With no remote (git remote prints nothing) there is nothing to push: if main moved on, merge it into @{fbranch} in your worktree (git merge main), write in @{fcommit} the short hash of the tip of @{fbranch} (git rev-parse --short HEAD) and hand off: Otea brings their main up to that commit by a fast-forward, only when their folder is on main with no change to a tracked file, and the item is Done. When it cannot, the handoff says why and the item waits: tell the person what blocks it (otea ask), hand off again once it is clear, and never merge, pull or switch branches in their checkout yourself. If something is still behind afterwards, otea land sync <id> brings their folder up to date when that is safe.',
        'Lleva @{fbranch} a main sin reescribir commits: con fast-forward y push de main o, si main solo acepta cambios por PR, con un PR que mergeas con gh pr merge. Si choca con main, no lo resuelvas aquí: regrésalo a @{sfix} con otea handoff <id> --way "@{sfix}" --reason "<qué choca>", para que se revise la resolución. La aprobación es el sí de la persona para integrarlo y para poner al día su carpeta: nunca preguntes si hacerlo. Sin remoto (git remote no imprime nada) no hay qué subir: si main avanzó, fusiónalo en @{fbranch} en tu worktree (git merge main), escribe en @{fcommit} el hash corto de la punta de @{fbranch} (git rev-parse --short HEAD) y entrega: Otea lleva su main hasta ese commit con un fast-forward, solo cuando su carpeta está en main sin cambios en un archivo seguido, y el ítem queda Done. Cuando no puede, la entrega dice por qué y el ítem espera: dile a la persona qué lo impide (otea ask), entrega de nuevo cuando esté despejado y nunca hagas merge, pull ni cambies de rama en su copia tú mismo. Si algo sigue atrasado después, otea land sync <id> pone al día su carpeta cuando es seguro.',
      ),
      before: w(
        'Write the short hash in @{fcommit}. Delete the branch if you may; your harness may ask the person to allow it, and Otea does not need it gone. If you landed it from the main checkout of the repository, leave that checkout on main.',
        'Escribe el hash corto en @{fcommit}. Borra la rama si puedes; tu entorno puede pedirle permiso a la persona, y Otea no necesita que se borre. Si lo integraste desde la copia principal del repositorio, déjala en main.',
      ),
    },
  ],
  anytime: ['fkind', 'feffort', 'frisk', 'farea'],
  samples: {
    en: [
      'Login loops back to the start page',
      'Export drops the last row',
      'App freezes when the list is empty',
    ],
    es: [
      'El inicio de sesión vuelve a la página de inicio',
      'La exportación pierde la última fila',
      'La app se congela con la lista vacía',
    ],
  },
  motives: [
    ['mdup', w('Duplicate', 'Duplicado')],
    ['mnorepro', w('Cannot reproduce', 'No se reproduce')],
    ['mdesign', w('Works as intended', 'Es así a propósito')],
    ['mwont', w("Won't fix", 'No se arreglará')],
  ],
  list: { as: 'table', group: 'fsev' },
  row: ['fsev', 'fkind'],
  analysis: { effort: 'feffort', risk: 'frisk', area: 'farea' },
  layout: {
    rounds: 'main',
    fsaid: 'top',
    fsource: 'side',
    fenv: 'side',
    fkind: 'side',
    frepro: 'main',
    fexp: 'main',
    fgot: 'main',
    fsev: 'side',
    feffort: 'side',
    frisk: 'side',
    farea: 'side',
    fbranch: 'side',
    ediff: 'main',
    etests: 'main',
    ebench: 'main',
    evideo: 'main',
    fcommit: 'side',
  },
};

const CONTENT: Template = {
  key: 'content',
  icon: 'book',
  name: w('Content', 'Contenido'),
  description: w(
    'Writing that goes out: posts, newsletters, docs pages. You approve the outline and the draft; the agent publishes what you approved.',
    'Textos que salen afuera: entradas, newsletters, páginas de documentación. Tú apruebas el esquema y el borrador; el agente publica lo que aprobaste.',
  ),
  board: w('Content', 'Contenido'),
  item: w('Piece', 'Pieza'),
  about: w(
    'Writing that goes out: posts, newsletters, docs pages. You approve the outline and the draft; the agent publishes what you approved.',
    'Textos que salen afuera: entradas, newsletters, páginas de documentación. Tú apruebas el esquema y el borrador; el agente publica lo que aprobaste.',
  ),
  idle: w(
    'Nothing here for you. Wait with otea wait --turn agent --unclaimed; do not invent work.',
    'No hay nada para ti aquí. Espera con otea wait --turn agent --unclaimed; no inventes trabajo.',
  ),
  parts: [
    {
      key: 'fbrief',
      kind: 'long',
      name: w('Brief', 'Planteamiento'),
      hint: w(
        'what it is about, who it is for and what they should take away',
        'de qué trata, para quién es y qué tiene que llevarse quien lo lea',
      ),
    },
    {
      key: 'fchannel',
      kind: 'choice',
      name: w('Channel', 'Canal'),
      hint: w('where it goes', 'dónde sale'),
      options: [
        w('Blog', 'Blog'),
        w('Newsletter', 'Newsletter'),
        w('Docs', 'Documentación'),
        w('Social', 'Redes'),
      ],
      optionKeys: ['cblog', 'cnews', 'cdocs', 'csocial'],
    },
    {
      key: 'foutline',
      kind: 'long',
      name: w('Sections', 'Secciones'),
      hint: w('the sections and the point of each', 'las secciones y la idea de cada una'),
    },
    {
      key: 'fdraft',
      kind: 'long',
      name: w('Draft', 'Borrador'),
      hint: w('the full text, in the channel format', 'el texto completo, en el formato del canal'),
    },
    {
      key: 'fcover',
      kind: 'images',
      name: w('Images', 'Imágenes'),
      hint: w(
        'cover and inline images, with their source',
        'portada e imágenes del texto, con su fuente',
      ),
      show: 'gallery',
    },
    {
      key: 'eaudio',
      kind: 'audio',
      name: w('Audio', 'Audio'),
      hint: w(
        'a voice-over or episode, when the piece is heard',
        'una locución o un episodio, cuando la pieza se escucha',
      ),
    },
    {
      key: 'furl',
      kind: 'url',
      name: w('Published at', 'Publicado en'),
      hint: w('where it lives once published', 'dónde queda una vez publicado'),
    },
  ],
  form: [
    ['fbrief', true],
    ['fchannel', false],
  ],
  steps: [
    {
      key: 'soutline',
      name: w('Outline', 'Esquema'),
      doer: 'any',
      reviewer: 'you',
      hand: [['foutline', 'always', false]],
      take: w(
        'Read @{fbrief}. Ask with otea ask if the audience or the takeaway is unclear.',
        'Lee @{fbrief}. Pregunta con otea ask si no está claro el público o lo que se tiene que llevar.',
      ),
    },
    {
      key: 'sdraft',
      name: w('Write', 'Redactar'),
      doer: 'any',
      reviewer: 'you',
      // The draft is written in the channel's format and Go live publishes to it, so the channel
      // is asked here, before the text exists, and never left empty for the step that reads it.
      hand: [
        ['fdraft', 'always', true],
        ['fchannel', 'always'],
      ],
      take: w(
        'Write @{fdraft} from what was approved in @{foutline}. Cite a source for every fact. The reader\'s text carries no internal item ids and no editorial notes (corrections, decisions, "the previous version").',
        'Escribe @{fdraft} con lo aprobado en @{foutline}. Cita una fuente para cada dato. El texto del lector no lleva ids internos de elementos ni notas editoriales (correcciones, decisiones, "la versión anterior").',
      ),
      review: w(
        'Read it as the audience in @{fbrief} would.',
        'Léelo como lo leería el público de @{fbrief}.',
      ),
      note: w(
        'what you cut, and anything you could not verify',
        'qué recortaste y qué no pudiste comprobar',
      ),
    },
    {
      key: 'spublish',
      name: w('Go live', 'Poner en línea'),
      doer: 'any',
      reviewer: 'none',
      hand: [['furl', 'always', false]],
      take: w(
        "Publish the approved draft as it is, without rewriting it, on the channel chosen in @{fchannel} (for Docs, as a page in the project's docs); then write where it lives in @{furl}.",
        'Publica el borrador aprobado tal cual, sin reescribirlo, en el canal elegido en @{fchannel} (en Documentación, como página de la documentación del proyecto); luego escribe dónde quedó en @{furl}.',
      ),
    },
  ],
  anytime: ['fcover', 'eaudio', 'fchannel'],
  samples: {
    en: ['What changed in 2.0', 'How to migrate from the old API'],
    es: ['Qué cambió en la 2.0', 'Cómo migrar desde la API vieja'],
  },
  list: { as: 'list', group: STEP },
  row: ['fchannel'],
  layout: {
    rounds: 'main',
    fbrief: 'top',
    fchannel: 'side',
    foutline: 'main',
    fdraft: 'main',
    fcover: 'main',
    eaudio: 'main',
    furl: 'side',
  },
};

const RESEARCH: Template = {
  key: 'research',
  icon: 'beaker',
  name: w('Research', 'Investigación'),
  description: w(
    'Questions that need searching and comparing before deciding. Every fact with its source; every answer ends in a recommendation.',
    'Preguntas que piden buscar y comparar antes de decidir. Cada dato con su fuente; cada respuesta termina en una recomendación.',
  ),
  board: w('Research', 'Investigación'),
  item: w('Question', 'Pregunta'),
  about: w(
    'Questions that need searching and comparing before deciding. Every fact with its source; every answer ends in a recommendation.',
    'Preguntas que piden buscar y comparar antes de decidir. Cada dato con su fuente; cada respuesta termina en una recomendación.',
  ),
  idle: w(
    'Nothing here for you. Wait with otea wait --turn agent --unclaimed; do not invent work.',
    'No hay nada para ti aquí. Espera con otea wait --turn agent --unclaimed; no inventes trabajo.',
  ),
  parts: [
    {
      key: 'fq',
      kind: 'long',
      name: w('Question', 'Pregunta'),
      hint: w('what you want to know', 'lo que quieres saber'),
    },
    {
      key: 'fwhy',
      kind: 'long',
      name: w('What for', 'Para qué'),
      hint: w('which decision depends on the answer', 'qué decisión depende de la respuesta'),
    },
    {
      key: 'ffind',
      kind: 'long',
      name: w('Findings', 'Hallazgos'),
      hint: w(
        'what you found, each fact with its source and date',
        'lo que encontraste, cada dato con su fuente y su fecha',
      ),
    },
    {
      key: 'fsrc',
      kind: 'url',
      name: w('Sources', 'Fuentes'),
      hint: w('official docs, repositories or data', 'documentación oficial, repositorios o datos'),
    },
    {
      key: 'fanswer',
      kind: 'long',
      name: w('Conclusion', 'Conclusión'),
      hint: w(
        'the answer in five lines, and what you recommend',
        'la respuesta en cinco líneas, y lo que recomiendas',
      ),
    },
  ],
  form: [
    ['fq', true],
    ['fwhy', false],
  ],
  steps: [
    {
      key: 'sdig',
      name: w('Investigate', 'Investigar'),
      doer: 'any',
      reviewer: 'none',
      hand: [
        ['ffind', 'always', false],
        ['fsrc', 'always', false],
      ],
      take: w(
        'Look in the project and official docs first. If @{fwhy} is unclear, ask with otea ask before searching.',
        'Busca primero en el proyecto y en la documentación oficial. Si @{fwhy} no está claro, pregunta con otea ask antes de buscar.',
      ),
      before: w('Mark what you could not verify.', 'Marca lo que no pudiste comprobar.'),
    },
    {
      key: 'sanswer',
      name: w('Answer', 'Responder'),
      doer: 'any',
      reviewer: 'you',
      hand: [['fanswer', 'always', false]],
      take: w(
        'Answer @{fq} citing @{fsrc}. If it calls for a change, recommend it; do not make it.',
        'Responde @{fq} citando @{fsrc}. Si pide un cambio, recomiéndalo; no lo hagas.',
      ),
      review: w(
        'Check the answer serves @{fwhy}.',
        'Comprueba que la respuesta sirve para @{fwhy}.',
      ),
    },
  ],
  anytime: [],
  samples: {
    en: ['Which search library fits our data?', 'How do similar tools handle offline use?'],
    es: [
      '¿Qué librería de búsqueda le sirve a nuestros datos?',
      '¿Cómo resuelven el uso sin conexión herramientas parecidas?',
    ],
  },
  list: { as: 'list', group: STEP },
  layout: {
    rounds: 'main',
    fq: 'top',
    fwhy: 'main',
    ffind: 'main',
    fsrc: 'side',
    fanswer: 'main',
  },
};

// Work that is not code: writing, planning, organising, looking something up. No branch, no diff,
// no tests: the agent does it, says what it did in plain words with what it made, the person looks.
const TODOS: Template = {
  key: 'todos',
  icon: 'checkbox',
  name: w('To-dos', 'Pendientes'),
  description: w(
    'Work that is not code: what you hand to an agent (writing, planning, organising, looking something up) and what you do yourself. The agent does it, you look at the result and approve it or send it back; yours stays with you until you mark it done.',
    'Lo que no es código: lo que le encargas a un agente (escribir, planificar, organizar, averiguar algo) y lo que haces tú. El agente lo hace, miras el resultado y lo apruebas o lo devuelves; lo tuyo queda contigo hasta que lo marcas hecho.',
  ),
  board: w('To-dos', 'Pendientes'),
  item: w('To-do', 'Pendiente'),
  about: w(
    'Work that is not code: what you hand to an agent and what you do yourself. The agent does its own and shows you the result; you approve it or send it back. Yours (I do it myself: yes) stays in Your part until you mark it done.',
    'Lo que no es código: lo que le encargas a un agente y lo que haces tú. El agente hace lo suyo y te muestra el resultado; tú lo apruebas o lo devuelves. Lo tuyo (Lo hago yo: sí) queda en Tu parte hasta que lo marcas hecho.',
  ),
  idle: w(
    'Nothing here for you. Wait with otea wait --turn agent --unclaimed; do not invent work.',
    'No hay nada para ti aquí. Espera con otea wait --turn agent --unclaimed; no inventes trabajo.',
  ),
  parts: [
    {
      key: 'twant',
      kind: 'long',
      name: w('What is needed', 'Qué hace falta'),
      hint: w(
        'in your own words: what you want, and by when if it matters',
        'en tus palabras: qué quieres y para cuándo, si importa',
      ),
    },
    {
      key: 'tdone',
      kind: 'long',
      name: w('Done when', 'Listo cuando'),
      hint: w(
        'how you will know it is right, if you know already',
        'cómo vas a saber que está bien, si ya lo sabes',
      ),
    },
    {
      key: 'tmine',
      kind: 'yesno',
      name: w('I do it myself', 'Lo hago yo'),
      hint: w(
        'yes for something only you can do (take the photos, make a call): it stays with you and no agent is offered it',
        'sí para algo que solo puedes hacer tú (sacar las fotos, hacer una llamada): queda contigo y no se le ofrece a ningún agente',
      ),
      initial: 'no',
    },
    {
      key: 'timpact',
      kind: 'level',
      name: w('Impact', 'Impacto'),
      hint: w('how much it matters to you', 'cuánto te importa'),
    },
    {
      key: 'teffort',
      kind: 'choice',
      name: w('Effort', 'Esfuerzo'),
      hint: w(
        'how much work it looks like; an agent estimates it, you correct it',
        'cuánto trabajo parece; lo estima un agente y tú lo corriges',
      ),
      ...EFFORT_SIZES,
    },
    {
      key: 'tresult',
      kind: 'long',
      name: w('What I did', 'Lo que hice'),
      hint: w(
        'the result in plain words, or where it is and how to see it',
        'el resultado en palabras simples, o dónde quedó y cómo verlo',
      ),
    },
    {
      key: 'timages',
      kind: 'images',
      name: w('Images', 'Imágenes'),
      hint: w('how it looks, when that matters', 'cómo se ve, cuando importa'),
      show: 'gallery',
    },
    {
      key: 'tfiles',
      kind: 'file',
      name: w('Files', 'Archivos'),
      hint: w(
        'the documents, sheets or files it made',
        'los documentos, planillas o archivos que hizo',
      ),
    },
    {
      key: 'tlinks',
      kind: 'url',
      name: w('Links', 'Enlaces'),
      hint: w('where to see it or what it used', 'dónde verlo o qué usó'),
    },
  ],
  form: [
    ['twant', true],
    ['tdone', false],
    ['tmine', false],
    ['timpact', false],
  ],
  steps: [
    // The person's own to-dos: an item made with «Lo hago yo» starts here, and is never offered to
    // an agent; every other skips it and starts at Hacerlo. While «Lo hago yo» is sí the person
    // closes it from here (it leads to Hecho only); once it is no, they may pass it on to Hacerlo.
    {
      key: 'tself',
      name: w('Your part', 'Tu parte'),
      doer: 'you',
      reviewer: 'none',
      hand: [['tresult', 'when', false, ['tmine', 'yes']]],
      ways: [DONE],
      skip: true,
      lead: [DONE, ['tmine', 'yes']],
    },
    {
      key: 'tdo',
      name: w('Do it', 'Hacerlo'),
      doer: 'any',
      reviewer: 'you',
      hand: [
        ['tresult', 'always', false],
        ['teffort', 'no', false],
      ],
      ways: ['tself'],
      note: w('what you did and what is still open', 'qué hiciste y qué quedó abierto'),
      take: w(
        'Read @{twant}. If something is unclear, ask with otea ask, one question at a time and in plain words; do not guess. Do only what it asks. If it is something only the person can do (take photos, make a call, go somewhere), do not ask: make it theirs with otea update <id> --field "@{tmine}=yes", then take it back to @{tself} with otea handoff <id> --way "@{tself}" --reason "<why it is theirs>". If @{tmine} is yes, the person already did it: hand it off as it is. Estimate @{teffort} if it is empty: the person weighs the to-dos on the Matrix.',
        'Lee @{twant}. Si algo no está claro, pregunta con otea ask, una pregunta por vez y en palabras simples; no adivines. Haz solo lo que pide. Si es algo que solo puede hacer la persona (sacar fotos, hacer una llamada, ir a algún lado), no preguntes: hazlo suyo con otea update <id> --field "@{tmine}=yes" y regrésalo a @{tself} con otea handoff <id> --way "@{tself}" --reason "<por qué es suyo>". Si @{tmine} es sí, la persona ya lo hizo: entrégalo tal como está. Estima @{teffort} si está vacío: la persona pesa los pendientes en la Matriz.',
      ),
      before: w(
        'Write in @{tresult} what you did, in plain words, and add what the person needs to check it: @{timages} of how it looks, the @{tfiles} it opens, @{tlinks}. Meet each point of @{tdone}.',
        'Escribe en @{tresult} lo que hiciste, en palabras simples, y suma lo que la persona necesita para comprobarlo: @{timages} de cómo se ve, los @{tfiles} que abre, @{tlinks}. Cumple cada punto de @{tdone}.',
      ),
      review: w(
        'Look at the result: approve it, or send it back saying what to change.',
        'Mira el resultado: apruébalo, o devuélvelo diciendo qué cambiar.',
      ),
    },
  ],
  // What the agent made goes in whenever it has it: required only when the piece needs it.
  anytime: ['tdone', 'timages', 'tfiles', 'tlinks', 'timpact', 'teffort'],
  motives: [
    ['tnotneeded', w('No longer needed', 'Ya no hace falta')],
    ['trejected', w('Not this', 'No es esto')],
  ],
  samples: {
    en: [
      'Plan the team offsite',
      'Write the welcome email for new members',
      'Compare three printing suppliers',
    ],
    es: [
      'Organizar la salida del equipo',
      'Escribir el correo de bienvenida',
      'Comparar tres imprentas',
    ],
  },
  list: { as: 'list', group: STEP },
  layout: {
    rounds: 'main',
    twant: 'top',
    tdone: 'main',
    tresult: 'main',
    timages: 'main',
    tfiles: 'main',
    tlinks: 'side',
    tmine: 'side',
    timpact: 'side',
    teffort: 'side',
  },
  analysis: { effort: 'teffort', impact: 'timpact' },
};

const DECISIONS: Template = {
  key: 'decisions',
  icon: 'beaker',
  name: w('Decisions', 'Decisiones'),
  description: w(
    'Research before deciding: the agent searches with sources and lays out options, asks you to decide (you tap one of its options or write your own), and if the repository keeps ADRs the agent records one.',
    'Antes de decidir, investigar: el agente busca con fuentes y plantea opciones, te pide que decidas (tocas una de sus opciones o escribes la tuya), y si el repo lleva ADR el agente la registra.',
  ),
  board: w('Decisions', 'Decisiones'),
  item: w('Decision', 'Decisión'),
  about: w(
    'Research before deciding: the agent searches with sources and lays out options, asks you to decide (you tap one of its options or write your own), and if the repository keeps ADRs the agent records one.',
    'Antes de decidir, investigar: el agente busca con fuentes y plantea opciones, te pide que decidas (tocas una de sus opciones o escribes la tuya), y si el repo lleva ADR el agente la registra.',
  ),
  idle: w(
    'Nothing here for you. Wait with otea wait --turn agent --unclaimed; do not invent work.',
    'No hay nada para ti aquí. Espera con otea wait --turn agent --unclaimed; no inventes trabajo.',
  ),
  parts: [
    {
      key: 'fq',
      kind: 'long',
      name: w('What to decide', 'Qué hay que decidir'),
      hint: w(
        'the question, and what is held back until it is decided',
        'la pregunta, y qué se frena hasta que se decida',
      ),
    },
    {
      key: 'fctx',
      kind: 'long',
      name: w('Context', 'Contexto'),
      hint: w(
        'what was already decided that it touches (ADRs by number) and the constraints',
        'lo ya decidido que toca (ADR por número) y las restricciones',
      ),
    },
    {
      key: 'ffind',
      kind: 'long',
      name: w('Findings', 'Hallazgos'),
      hint: w(
        'each fact with its source and date; what you could not verify, marked',
        'cada dato con su fuente y su fecha; lo que no pudiste comprobar, marcado',
      ),
    },
    {
      key: 'fsrc',
      kind: 'url',
      name: w('Sources', 'Fuentes'),
      hint: w(
        "official docs, repositories or data; not someone else's summaries",
        'documentación oficial, repos o datos; no resúmenes de otros',
      ),
    },
    {
      key: 'fopts',
      kind: 'long',
      name: w('Options', 'Opciones'),
      hint: w(
        'two to four, each with what it gains and what it costs, and which you recommend',
        'de dos a cuatro, cada una con lo que gana y lo que cuesta, y cuál recomiendas',
      ),
    },
    {
      key: 'fdiag',
      kind: 'diagram',
      name: w('Diagram', 'Diagrama'),
      hint: w(
        'if an option is easier to understand drawn',
        'si una opción se entiende mejor dibujada',
      ),
    },
    {
      key: 'fdecided',
      kind: 'long',
      name: w('Decision', 'Decisión'),
      hint: w(
        "the person's answer to the decision question, copied as they gave it: the option they tapped and their words, never yours",
        'la respuesta de la persona a la pregunta de la decisión, copiada como la dio: la opción que tocó y sus palabras, nunca las tuyas',
      ),
    },
    {
      key: 'eadr',
      kind: 'file',
      name: w('ADR', 'ADR'),
      hint: w(
        "the decision's ADR file; if the repository keeps no ADRs, the ADR text as a file",
        'el archivo de la ADR de la decisión; si el repo no lleva ADR, el texto de la ADR como archivo',
      ),
    },
  ],
  form: [
    ['fq', true],
    ['fctx', false],
  ],
  steps: [
    {
      key: 'sdig',
      name: w('Investigate', 'Investigar'),
      doer: 'any',
      reviewer: 'none',
      hand: [
        ['ffind', 'always', false],
        ['fsrc', 'always', false],
        ['fopts', 'always', false],
      ],
      take: w(
        "Read the decisions the repository already has first; if one already settles it, say so and do not open another. If the question is unclear, ask with otea ask before searching. If the item already holds the person's answer to the decision question (next and show print it), the decision is made: do not ask again, hand off.",
        'Lee primero las decisiones que ya tiene el repo; si una ya lo resuelve, dilo y no abras otra. Si la pregunta no está clara, pregunta con otea ask antes de buscar. Si el ítem ya tiene la respuesta de la persona a la pregunta de la decisión (next y show la imprimen), la decisión está tomada: no vuelvas a preguntar, entrega.',
      ),
      before: w(
        'Mark in @{fopts} which one you recommend and why. Then ask the person to decide, with the options you wrote (two to four, each name short) and the one you recommend: otea ask <id> "<the decision>" --option "<option 1>" --option "<option 2>" --recommend <n>. They tap one, on the desk or the phone, or write their own answer. Wait for their answer (otea wait --turn agent), then hand off: that answer, as they gave it, is the decision. Never decide for them.',
        'Marca en @{fopts} cuál recomiendas y por qué. Luego pide a la persona que decida, con las opciones que escribiste (de dos a cuatro, cada nombre corto) y la que recomiendas: otea ask <id> "<la decisión>" --option "<opción 1>" --option "<opción 2>" --recommend <n>. Toca una, en el escritorio o en el teléfono, o escribe la suya. Espera su respuesta (otea wait --turn agent) y entrega: esa respuesta, tal como la dio, es la decisión. Nunca decidas por ella.',
      ),
    },
    {
      key: 'srecord',
      name: w('Record', 'Registrar'),
      doer: 'any',
      reviewer: 'you',
      hand: [
        ['fdecided', 'always', false],
        ['eadr', 'always', true],
      ],
      take: w(
        "Copy the person's answer to the decision question into @{fdecided}, exactly as they gave it (the option they tapped and their words; next and show print it): never put your own words there. If there is no answer, send the item back to Investigate with --way and say they have not decided. Then write the ADR with the next number, in the format and language of the existing ones, taking that answer as it is. If the repository keeps no ADRs, write the text anyway, attach it as the file of @{eadr} (otea attach) and say so in the note.",
        'Copia en @{fdecided} la respuesta de la persona a la pregunta de la decisión, exactamente como la dio (la opción que tocó y sus palabras; next y show la imprimen): nunca pongas ahí palabras tuyas. Si no hay respuesta, devuelve el ítem a Investigar con --way y di que no ha decidido. Luego escribe la ADR con el número siguiente, en el formato y el idioma de las que ya hay, recogiendo esa respuesta tal cual. Si el repo no lleva ADR, escribe el texto igualmente, adjúntalo como archivo de @{eadr} (otea attach) y dilo en la nota.',
      ),
      ways: ['sdig'],
      review: w('Check it says what you decided.', 'Comprueba que dice lo que decidiste.'),
    },
  ],
  anytime: ['fdiag'],
  samples: {
    en: [
      'Do plugins ship with the core version?',
      'Which free hosting fits a site with heavy assets?',
    ],
    es: [
      '¿Los plugins se versionan con el núcleo?',
      '¿Qué hosting gratuito sirve para una web con assets pesados?',
    ],
  },
  list: { as: 'list', group: STEP },
  layout: {
    rounds: 'main',
    fq: 'top',
    fctx: 'main',
    ffind: 'main',
    fsrc: 'side',
    fopts: 'main',
    fdiag: 'main',
    fdecided: 'main',
    eadr: 'main',
  },
};

// Something judged by looking: an agent makes it, the person looks at each round (marking zones on
// the images, comparing with the round before) and sends it back until it is right; blind A/B is a
// choice made when the piece is created.
const DESIGN: Template = {
  key: 'design',
  icon: 'compare',
  name: w('Visual design', 'Diseño visual'),
  description: w(
    'Anything judged by looking: interfaces, illustrations, sprites, generated images. An agent makes it, you look at each round, mark what to change on the images and send it back until it is right.',
    'Todo lo que se juzga mirando: interfaces, ilustraciones, sprites, imágenes generadas. Un agente lo hace, miras cada ronda, marcas sobre las imágenes qué cambiar y lo devuelves hasta que quede bien.',
  ),
  board: w('Visual design', 'Diseño visual'),
  item: w('Piece', 'Pieza'),
  about: w(
    'Visual pieces an agent makes and the person approves by looking. Each round is shown the same way as the one before, so the person can compare them; it goes back as many times as needed.',
    'Piezas visuales que hace un agente y la persona aprueba mirándolas. Cada ronda se muestra igual que la anterior, para poder compararlas; vuelve tantas veces como haga falta.',
  ),
  idle: w(
    'No pieces for you. Wait with otea wait --turn agent --unclaimed; do not make pieces up.',
    'No hay piezas para ti. Espera con otea wait --turn agent --unclaimed; no inventes piezas.',
  ),
  parts: [
    {
      key: 'fbrief',
      kind: 'long',
      name: w('What it must convey', 'Qué tiene que transmitir'),
      hint: w(
        'what someone should see or feel without explanation',
        'lo que alguien tendría que ver o sentir sin explicación',
      ),
    },
    {
      key: 'frefs',
      kind: 'images',
      name: w('References', 'Referencias'),
      hint: w('the style or result you aim for', 'el estilo o el resultado al que apuntas'),
      show: 'gallery',
    },
    {
      key: 'fblind',
      kind: 'yesno',
      name: w('Blind comparison', 'Comparar a ciegas'),
      hint: w(
        'yes to judge each round as A and B without knowing which is new',
        'sí para juzgar cada ronda como A y B sin saber cuál es la nueva',
      ),
      initial: 'no',
    },
    {
      key: 'frepo',
      kind: 'yesno',
      name: w('In the repository', 'En el repositorio'),
      hint: w(
        'yes when the piece lives in the code (an interface, a sprite of the game): it is made on a branch and lands on main; no for an image that lives on its own',
        'sí cuando la pieza vive en el código (una interfaz, un sprite del juego): se hace en una rama y llega a main; no para una imagen que vive por su cuenta',
      ),
      initial: 'no',
    },
    {
      key: 'fbranch',
      kind: 'branch',
      name: w('Branch', 'Rama'),
      hint: w('design/<id>-<topic>, made from main', 'diseno/<id>-<tema>, creada desde main'),
      guard: { push: ['screate', 'sland'], base: 'main', commit: 'fcommit' },
    },
    {
      key: 'ediff',
      kind: 'code',
      name: w('Changes', 'Cambios'),
      hint: w(
        'git diff of the branch against main, once it has one; attach it again when it changes',
        'git diff de la rama contra main, en cuanto la tenga; vuelve a adjuntarlo cuando cambie',
      ),
    },
    {
      key: 'eshots',
      kind: 'images',
      name: w('Images', 'Imágenes'),
      hint: w(
        'the piece as it looks now, framed the same way every round; one image per view',
        'la pieza como se ve ahora, encuadrada igual en cada ronda; una imagen por vista',
      ),
      show: 'gallery',
    },
    {
      key: 'eab',
      kind: 'images',
      name: w('A and B', 'A y B'),
      hint: w(
        'the previous round and this one, in random order, without saying which is which',
        'la ronda anterior y esta, en orden al azar, sin decir cuál es cuál',
      ),
      show: 'ab',
    },
    {
      key: 'emotion',
      kind: 'video',
      name: w('In motion', 'En movimiento'),
      hint: w(
        'a short GIF or video, when it is judged moving',
        'un GIF o vídeo corto, cuando se juzga en movimiento',
      ),
      show: 'player',
    },
    {
      key: 'fkey',
      kind: 'text',
      name: w('Which was which', 'Cuál era cuál'),
      hint: w('what A and B were, told after approval', 'qué eran A y B, dicho tras la aprobación'),
    },
    {
      key: 'fcommit',
      kind: 'text',
      name: w('Commit on main', 'Commit en main'),
      hint: w(
        'the short hash of the commit that landed on main',
        'el hash corto del commit que quedó en main',
      ),
    },
  ],
  form: [
    ['fbrief', true],
    ['frefs', false],
    ['frepo', false],
    ['fblind', false],
  ],
  steps: [
    {
      key: 'screate',
      name: w('Create', 'Crear'),
      doer: 'any',
      reviewer: 'you',
      hand: [
        ['fbranch', 'when', false, ['frepo', 'yes']],
        ['ediff', 'when', false, ['frepo', 'yes']],
        ['eshots', 'always', true],
        ['eab', 'when', true, ['fblind', 'yes']],
      ],
      note: w('what you changed in this round and why', 'qué cambiaste en esta ronda y por qué'),
      take: w(
        'Read @{fbrief} and the notes of the last round before changing anything, and answer each one. Change what the notes ask for, nothing else.',
        'Lee @{fbrief} y las notas de la ronda anterior antes de cambiar nada, y responde cada una. Cambia lo que piden las notas, nada más.',
      ),
      before: w(
        'Attach @{eshots} framed exactly like the last round. When the piece is in the repository, @{fbranch} and the @{ediff} are asked once: attach the @{ediff} again only when it changed. With a blind comparison, attach @{eab} in random order and never say which one is new.',
        'Adjunta @{eshots} con el mismo encuadre que la ronda anterior. Si la pieza está en el repositorio, la @{fbranch} y los @{ediff} se piden una vez: vuelve a adjuntar los @{ediff} solo si cambiaron. Si la comparación es a ciegas, adjunta @{eab} en orden al azar y nunca digas cuál es la nueva.',
      ),
      review: w(
        'Look before reading: mark on the images what you would change and send it back, or approve it.',
        'Mira antes de leer: marca sobre las imágenes lo que cambiarías y devuélvela, o apruébala.',
      ),
    },
    {
      key: 'sland',
      name: w('Land', 'Integrar'),
      doer: 'any',
      reviewer: 'none',
      hand: [
        ['fkey', 'when', false, ['fblind', 'yes']],
        ['fcommit', 'when', false, ['frepo', 'yes']],
      ],
      // A piece that no longer applies goes back to Crear, for the person to see again (P1-R2-3).
      ways: ['screate'],
      take: w(
        'The person approved it: bring @{fbranch} into main and push it. Add nothing the person did not see. If it conflicts with main, do not resolve it here: take it back to @{screate} with otea handoff <id> --way "@{screate}" --reason "<what conflicts>", so the person sees it again. A piece that is not in the repository has nothing to bring in: hand it off. The approval is the person\'s yes to land it and to bring their folder up to date: never ask whether to. With no remote (git remote prints nothing) there is nothing to push: if main moved on, merge it into @{fbranch} in your worktree (git merge main), write in @{fcommit} the short hash of the tip of @{fbranch} (git rev-parse --short HEAD) and hand off: Otea brings their main up to that commit by a fast-forward, only when their folder is on main with no change to a tracked file, and the item is Done. When it cannot, the handoff says why and the item waits: tell the person what blocks it (otea ask), hand off again once it is clear, and never merge, pull or switch branches in their checkout yourself. If something is still behind afterwards, otea land sync <id> brings their folder up to date when that is safe.',
        'La persona la aprobó: integra @{fbranch} en main y empújala. No agregues nada que la persona no haya visto. Si choca con main, no lo resuelvas aquí: regrésala a @{screate} con otea handoff <id> --way "@{screate}" --reason "<qué choca>", para que la persona la vea de nuevo. Una pieza que no está en el repositorio no tiene nada que integrar: entrégala. La aprobación es el sí de la persona para integrarla y para poner al día su carpeta: nunca preguntes si hacerlo. Sin remoto (git remote no imprime nada) no hay qué subir: si main avanzó, fusiónalo en @{fbranch} en tu worktree (git merge main), escribe en @{fcommit} el hash corto de la punta de @{fbranch} (git rev-parse --short HEAD) y entrega: Otea lleva su main hasta ese commit con un fast-forward, solo cuando su carpeta está en main sin cambios en un archivo seguido, y el ítem queda Done. Cuando no puede, la entrega dice por qué y el ítem espera: dile a la persona qué lo impide (otea ask), entrega de nuevo cuando esté despejado y nunca hagas merge, pull ni cambies de rama en su copia tú mismo. Si algo sigue atrasado después, otea land sync <id> pone al día su carpeta cuando es seguro.',
      ),
      before: w(
        'Write in @{fcommit} the short hash on main; with a blind comparison, say in @{fkey} what A and B were. If you landed it from the main checkout of the repository, leave that checkout on main.',
        'Escribe en @{fcommit} el hash corto en main; si fue a ciegas, di en @{fkey} qué eran A y B. Si la integraste desde la copia principal del repositorio, déjala en main.',
      ),
    },
  ],
  anytime: ['emotion', 'frefs'],
  motives: [
    ['mrejected', w('Rejected', 'Rechazada')],
    ['mstale', w('No longer needed', 'Ya no hace falta')],
  ],
  list: { as: 'list', group: STEP },
  layout: {
    rounds: 'main',
    fbrief: 'top',
    frefs: 'main',
    eshots: 'main',
    eab: 'main',
    emotion: 'main',
    ediff: 'main',
    fblind: 'side',
    frepo: 'side',
    fbranch: 'side',
    fkey: 'side',
    fcommit: 'side',
  },
  samples: {
    en: ['Home screen icon', 'Title screen background', 'Empty state illustration'],
    es: [
      'Ícono de la pantalla de inicio',
      'Fondo de la pantalla de título',
      'Ilustración del estado vacío',
    ],
  },
};

const EXPERIMENTS: Template = {
  key: 'experiments',
  icon: 'compare',
  name: w('Experiments', 'Experimentos'),
  description: w(
    'Experiments with a hypothesis, a plan and one deciding metric: benchmarks, A/B tests, model or strategy tests. Nothing runs against live systems.',
    'Experimentos con una hipótesis, un plan y una métrica que decide: benchmarks, pruebas A/B, pruebas de modelos o estrategias. Nada corre contra sistemas en producción.',
  ),
  board: w('Experiments', 'Experimentos'),
  item: w('Experiment', 'Experimento'),
  about: w(
    'Experiments with a hypothesis, a plan and one deciding metric: benchmarks, A/B tests, model or strategy tests. Nothing runs against live systems.',
    'Experimentos con una hipótesis, un plan y una métrica que decide: benchmarks, pruebas A/B, pruebas de modelos o estrategias. Nada corre contra sistemas en producción.',
  ),
  idle: w(
    'Nothing here for you. Wait with otea wait --turn agent --unclaimed; do not invent work.',
    'No hay nada para ti aquí. Espera con otea wait --turn agent --unclaimed; no inventes trabajo.',
  ),
  parts: [
    {
      key: 'fhyp',
      kind: 'long',
      name: w('Hypothesis', 'Hipótesis'),
      hint: w('what you expect and why', 'lo que esperas y por qué'),
    },
    {
      key: 'fplan',
      kind: 'long',
      name: w('Design', 'Diseño'),
      hint: w(
        'what is run, on which data, and the metric that decides',
        'qué se corre, sobre qué datos, y la métrica que decide',
      ),
    },
    {
      key: 'fbranch',
      kind: 'branch',
      name: w('Branch', 'Rama'),
      hint: w('exp/<id>-<name>, from main', 'exp/<id>-<nombre>, desde main'),
      guard: { push: ['srun'] },
    },
    {
      key: 'ediff',
      kind: 'code',
      name: w('Code', 'Código'),
      hint: w('git diff main...HEAD', 'git diff main...HEAD'),
    },
    {
      key: 'elog',
      kind: 'log',
      name: w('Run output', 'Salida de la ejecución'),
      hint: w(
        'the full output, with seeds and data versions',
        'la salida completa, con semillas y versiones de los datos',
      ),
    },
    {
      key: 'fresult',
      kind: 'long',
      name: w('Result', 'Resultado'),
      hint: w(
        'the metric against the baseline, and whether the hypothesis holds',
        'la métrica frente a la base, y si la hipótesis se sostiene',
      ),
    },
    {
      key: 'echart',
      kind: 'images',
      name: w('Chart', 'Gráfico'),
      hint: w(
        'the deciding metric against its baseline, in one image',
        'la métrica que decide frente a su base, en una imagen',
      ),
      show: 'one',
    },
  ],
  form: [
    ['fhyp', true],
    ['fplan', false],
  ],
  steps: [
    {
      key: 'splan',
      name: w('Plan', 'Planificar'),
      doer: 'any',
      reviewer: 'you',
      hand: [['fplan', 'always', false]],
      take: w(
        'Turn @{fhyp} into a plan with a baseline and one deciding metric.',
        'Convierte @{fhyp} en un plan con una base y una sola métrica que decide.',
      ),
    },
    {
      key: 'srun',
      name: w('Run', 'Correr'),
      doer: 'any',
      reviewer: 'you',
      hand: [
        ['fbranch', 'always', false],
        ['ediff', 'always', true],
        ['elog', 'always', true],
        ['fresult', 'always', false],
        ['echart', 'no', true],
      ],
      take: w(
        'Run exactly @{fplan}. Never touch production data or live systems.',
        'Corre exactamente @{fplan}. Nunca toques datos de producción ni sistemas en vivo.',
      ),
      before: w(
        'Attach the @{ediff}: git diff main...HEAD of @{fbranch}, with the whole @{elog}.',
        'Adjunta el @{ediff}: el git diff main...HEAD de @{fbranch}, con la @{elog} completa.',
      ),
      review: w(
        'Compare @{fresult} with the baseline before believing it.',
        'Compara @{fresult} con la base antes de creerlo.',
      ),
      note: w('what makes you doubt the result', 'qué te hace dudar del resultado'),
    },
  ],
  anytime: [],
  samples: {
    en: ['Does caching the index halve the cold start?', 'Does the shorter prompt keep accuracy?'],
    es: [
      '¿Guardar el índice en caché reduce a la mitad el arranque en frío?',
      '¿El prompt más corto mantiene la precisión?',
    ],
  },
  motives: [
    ['mfalse', w('Hypothesis rejected', 'Hipótesis descartada')],
    ['mstale', w('No longer relevant', 'Ya no hace falta')],
  ],
  list: { as: 'list', group: STEP },
  layout: {
    rounds: 'main',
    fhyp: 'top',
    fplan: 'main',
    fbranch: 'side',
    ediff: 'main',
    elog: 'main',
    fresult: 'main',
  },
};

export const CATALOGUE_TEMPLATES: readonly Template[] = [
  TODOS,
  BUG_REPORTS,
  CHANGES,
  MAINLINE,
  RESEARCH,
  DECISIONS,
  CONTENT,
  DESIGN,
  EXPERIMENTS,
];
