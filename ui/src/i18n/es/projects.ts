import type { Catalog } from '../i18n.ts';

// El área de proyectos del catálogo en español: agregar un proyecto, borrarlo, los que se guardan
// 30 días y la página de un proyecto que se borró. Neutro, de tú, pretérito simple.
export const projects = {
  // Agregar
  'refusal.registryBusy':
    'La lista de proyectos de Otea está ocupada con otro programa. No se borró nada: inténtalo de nuevo en un momento.',
  'prj.add': 'Agregar un proyecto',
  'prj.add.title': 'Agregar un proyecto',
  'prj.add.lede':
    'Escribe la carpeta del proyecto, con su ruta completa. Otea mira solo esa carpeta y nada más.',
  'prj.add.label': 'Carpeta',
  'prj.add.placeholder': '/ruta/a/tu/carpeta',
  'prj.add.checking': 'Mirando…',
  'prj.add.invalid.relative': 'Escribe la ruta completa, desde la unidad o desde la raíz.',
  'prj.add.invalid.long': 'Esa ruta es demasiado larga.',
  'prj.add.network':
    'Esta carpeta está en la red. Mirarla puede tardar, así que Otea no la mira hasta que lo pidas.',
  'prj.add.lookNetwork': 'Mirarla',
  'prj.add.slow': 'Esa carpeta no respondió a tiempo, así que no se leyó nada de ella.',
  'prj.add.missing': 'No hay una carpeta ahí.',
  'prj.add.not_folder': 'Eso es un archivo, no una carpeta.',
  'prj.add.unwritable':
    'Otea no puede escribir en esa carpeta, así que no puede crear un proyecto ahí.',
  'prj.add.local':
    'Esta carpeta tiene un proyecto propio, guardado en {root}. Ábrelo con otea serve en esa carpeta.',
  'prj.add.has_project': '{name} ya es un proyecto: puedes abrirlo.',
  'prj.add.inside_project': '{name} ya cubre esta carpeta (su carpeta es {root}).',
  'prj.add.new': 'Aquí todavía no hay un proyecto. Otea creará uno llamado {name}.',
  'prj.add.newInRepo':
    'Esta carpeta está dentro de un repositorio Git, así que el proyecto va en la raíz del repositorio, {root}.',
  'prj.add.newPlain': 'No es un repositorio Git: el proyecto es la carpeta misma.',
  'prj.add.writes': 'No se escribe nada en la carpeta.',
  'prj.add.open': 'Abrir {name}',
  'prj.add.create': 'Crear el proyecto',
  'prj.add.separate': 'Crear uno aparte aquí',
  'prj.add.command': 'O en una terminal, en esa carpeta:',
  'prj.add.failed': 'No se pudo agregar: {why}',
  'prj.add.cancel': 'Cancelar',
  'prj.add.desktopFailed': 'No se pudo agregar: {why}',
  'prj.deskOnly': 'Agregar y borrar proyectos se hace desde el equipo.',
  'prj.empty.add': 'Agregar un proyecto',
  // Borrar
  'prj.del.section': 'Borrar este proyecto',
  'prj.del.sectionSub': 'qué se lleva y qué queda',
  'prj.del.text':
    'Quita el proyecto de este equipo: sus ítems, su conversación, sus archivos y sus tableros. Tu repositorio no se toca nunca.',
  'prj.del.open': 'Borrar {name}…',
  'prj.del.title': 'Borrar {name}',
  'prj.del.reading': 'Contando lo que tiene…',
  'prj.del.holds': 'Tiene',
  'prj.del.items': { one: '{count} ítem', other: '{count} ítems' },
  'prj.del.openItems': { one: '{count} abierto', other: '{count} abiertos' },
  'prj.del.messages': {
    one: '{count} mensaje de la conversación',
    other: '{count} mensajes de la conversación',
  },
  'prj.del.notes': { one: '{count} nota', other: '{count} notas' },
  'prj.del.files': {
    one: '{count} archivo adjunto, {size}',
    other: '{count} archivos adjuntos, {size}',
  },
  'prj.del.boards': { one: '{count} tablero', other: '{count} tableros' },
  'prj.del.noAgents': 'Ningún agente trabaja ahora',
  'prj.del.agentsNow': 'Trabajando ahora: {names}',
  'prj.del.phones': {
    one: '{count} teléfono emparejado lo pierde',
    other: '{count} teléfonos emparejados lo pierden',
  },
  'prj.del.stays': 'Lo que queda',
  'prj.del.staysRepo': 'Tu repositorio y sus archivos.',
  'prj.del.staysOthers': 'Todos los demás proyectos.',
  'prj.del.staysHooks':
    'El hook de git de Otea queda en {folders}. Para quitarlo, ejecuta {command} en cada una.',
  'prj.del.keep': 'Guardarlo al menos 30 días',
  'prj.del.keepText':
    'Sale de tus listas. Puedes recuperarlo, con todo lo que tenía, durante al menos 30 días de uso; después se borra solo.',
  'prj.del.now': 'Borrarlo ahora, para siempre',
  'prj.del.nowText': 'No se guarda nada de él y no se puede recuperar.',
  'prj.del.type': 'Escribe {name} para confirmar',
  'prj.del.agents': {
    one: '{names} está trabajando aquí ahora.',
    other: '{names} están trabajando aquí ahora.',
  },
  'prj.del.agentsText':
    'Su próximo comando dirá que el proyecto se borró. No queda nada escrito a medias, y nunca lo vuelven a crear.',
  'prj.del.nothing': 'No tiene nada guardado.',
  'prj.del.unknown': 'No se sabe, no se pudo leer: {what}',
  'prj.del.what.items': 'ítems',
  'prj.del.what.messages': 'mensajes',
  'prj.del.what.notes': 'notas',
  'prj.del.what.files': 'archivos adjuntos',
  'prj.del.what.boards': 'tableros',
  'prj.del.what.agents': 'agentes trabajando',
  'prj.del.what.phones': 'teléfonos emparejados',
  'prj.del.agentsOk': 'Lo sé: borrarlo mientras trabajan',
  'prj.del.doKeep': 'Guardarlo',
  'prj.del.doNow': 'Borrar para siempre',
  'prj.del.cancel': 'Cancelar',
  'prj.del.local':
    'Este proyecto guarda sus datos en la carpeta .otea de su propia carpeta, que Otea nunca borra. Ejecuta {command} primero, o quita esa carpeta tú.',
  'prj.del.failed': 'No se pudo borrar: {why}',
  // Los guardados
  'prj.kept.section': 'Proyectos guardados',
  'prj.kept.sectionSub': 'lo que guarda la papelera',
  'prj.kept.none': 'No hay ningún proyecto guardado.',
  'prj.kept.left': { one: 'queda al menos {count} día', other: 'quedan al menos {count} días' },
  'prj.kept.lessThanDay': 'queda menos de un día',
  'prj.kept.alsoLive':
    'hay un proyecto vivo con este id y una copia más vieja de sus datos está guardada aparte: se guardan las dos',
  'prj.kept.dataGone':
    'su carpeta de datos ya no está: no hay nada que recuperar, solo se puede borrar',
  'prj.kept.unreadable':
    'esta carpeta de la papelera tiene datos y ningún manifiesto que Otea pueda leer: se guarda tal como está',
  'prj.kept.deletedForGood': 'borrado para siempre',
  'prj.kept.finishing': 'su carpeta se va en cuanto el programa que la retiene la suelte',
  'prj.kept.purgeFinishing':
    'Borrado para siempre: su carpeta se va en cuanto el programa que la retiene la suelte.',
  'prj.kept.held': 'su carpeta pasa a la papelera cuando el programa que la retiene la suelte',
  'prj.kept.paths': 'dónde',
  'prj.kept.twoFolders': 'dos carpetas tienen sus datos: las dos quedan, quita la que no es suya',
  'prj.kept.sameName': 'Otro proyecto también se llama {name}; se distinguen por el id: {id}.',
  'prj.kept.restore': 'Recuperar',
  'prj.kept.purge': 'Borrar ahora',
  'prj.kept.restored': 'Se recuperó {name}, con todo lo que tenía',
  'prj.kept.gone': '{path}: la carpeta ya no está. Sigue vinculada; revincúlala cuando vuelva.',
  'prj.kept.taken': '{path}: ahora la tiene {other}, así que no se vinculó de nuevo.',
  'prj.kept.failed': 'No se pudo recuperar: {why}',
  'prj.kept.purgeTitle': 'Borrar {name} ahora',
  'prj.kept.linked':
    'una carpeta suya es un vínculo, que Otea nunca sigue: se guarda tal como está',
  'prj.kept.purgeBoth':
    'Se borran para siempre las dos carpetas que tienen sus datos: no se guarda nada de él y no se puede recuperar.',
  'prj.del.older':
    'Hay una copia guardada más vieja de sus datos en {trash}. Guardarlo deja dos carpetas, y Borrar ahora se niega hasta que quites una.',
  'prj.kept.purgeText': 'Se borra para siempre: no se guarda nada de él y no se puede recuperar.',
  // Una página cuyo proyecto se borró
  'prj.gone.title': 'Se borró {name}',
  'prj.gone.untitled': 'Este proyecto se borró',
  'prj.gone.kept': 'Se guarda al menos 30 días. Puedes recuperarlo con todo lo que tenía.',
  'prj.gone.keptLeft': {
    one: 'Se guarda al menos {count} día más. Puedes recuperarlo con todo lo que tenía.',
    other: 'Se guarda al menos {count} días más. Puedes recuperarlo con todo lo que tenía.',
  },
  'prj.gone.keptLessDay':
    'Se guarda menos de un día más. Puedes recuperarlo con todo lo que tenía.',
  'prj.gone.finishing':
    'Se borró para siempre. Su carpeta se va en cuanto el programa que la retiene la suelte.',
  'prj.gone.blocked.two':
    'Se guarda, pero dos carpetas tienen sus datos, así que no se puede recuperar solo. Otea guarda las dos; Configuración dice dónde.',
  'prj.gone.blocked.live':
    'Se guarda, pero un proyecto vivo tiene su id y una copia más vieja de sus datos está guardada aparte, así que no se puede recuperar solo. Otea guarda las dos; Configuración dice dónde.',
  'prj.gone.blocked.unreadable':
    'Su carpeta en la papelera no se puede leer, así que Otea no puede recuperarlo solo. Se guarda tal como está; Configuración dice dónde.',
  'prj.gone.blocked.link':
    'Una carpeta suya es un vínculo, que Otea nunca sigue, así que no se puede recuperar solo. Se guarda tal como está; Configuración dice dónde.',
  'prj.gone.phone': 'Si se guardó, se puede recuperar desde el equipo.',
  'prj.gone.unknown': 'Si se guardó, se puede recuperar en Configuración.',
  'prj.gone.final': 'No se guardó nada de él.',
  'prj.gone.restore': 'Recuperar',
  'prj.gone.other': 'Ir a otro proyecto',
  'prj.gone.start': 'Ir al inicio',
  'prj.gone.restoring': 'Recuperándolo…',
} satisfies Partial<Catalog>;
