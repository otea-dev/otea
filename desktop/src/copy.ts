// The words of the desktop app's own surfaces (the project picker, the update notice, the dialogs
// and the tray's fixed items), in the language of the system: Spanish de tú, as the web UI.
export type Lang = 'en' | 'es';

export const langOf = (locale: string): Lang =>
  locale.toLowerCase().startsWith('es') ? 'es' : 'en';

const en = {
  pickerTitle: 'Open a project',
  pickerDek: 'Pick the folder of a project, or make a new one.',
  openFolder: 'Open folder',
  createProject: 'Create project',
  recent: 'Recent',
  forget: 'Remove from the list',
  opening: 'Opening the project…',
  chooseFolder: 'Open a project folder',
  chooseNewFolder: 'Choose the folder for the new project',
  noProjectTitle: 'No Otea project here',
  noProject: (dir: string) => `${dir} is not in an Otea project yet. Create one there?`,
  noProjectInRepo: (dir: string, root: string) =>
    `${dir} is in the repository ${root}, which has no Otea project yet. Create one for the whole repository, at ${root}?`,
  coveredTitle: 'This folder is already in a project',
  covered: (root: string, covering: string) =>
    `The Otea project at ${covering} already covers ${root}. Create a separate project at ${root}, or open the one at ${covering}?`,
  createSeparate: 'Create a separate project',
  openCovering: 'Open that project',
  folderMissing: (dir: string) => `There is no folder ${dir}.`,
  installing: 'Otea is still being installed. It opens by itself as soon as the installer is done.',
  updating: 'Updating Otea…',
  updatingNote: 'It reopens when the install is done. It usually takes under a minute.',
  // The words of the update window (ui/src/i18n), for the tray's dialog.
  restartUpdate: 'Restart and update',
  cutEnds: 'Updating closes these:',
  cutStays: 'These stay open on the earlier version until you reopen them:',
  cutUnknown: 'Otea could not tell which agents are open.',
  cutAgent: 'An agent',
  cutLine: (kind: 'wait' | 'mcp', who: string, count: number) => {
    const what = kind === 'wait' ? 'waiting in otea wait' : 'Otea’s MCP server';
    return `${who}: ${what}${count === 1 ? '' : ` (${count} sessions)`}`;
  },
  otherServer: 'Another Otea server is running',
  otherServerDetail: (version: string | undefined) =>
    `An otea serve of ${version ? `version ${version}` : 'an earlier version'} is running, and this app cannot use it. Otea can end it and start its own.`,
  otherServerEnd: 'End it',
  otherServerBackground:
    'It was started with otea serve start: the app’s own server ends when you quit the app, so run otea serve start again to keep one running.',
  portMoved: (port: number) => `Otea is now on port ${port}`,
  portMovedDetail: (port: number) =>
    `Another program has port ${port}, where it was. Paired phones and saved links still point there: pair the phone again in Settings › Phone.`,
  otherServerKept: (version: string | undefined) =>
    `The otea serve of ${version ? `version ${version}` : 'an earlier version'} was left running, so this app opened nothing. End it with otea serve stop (Ctrl+C in its terminal works too), then open the project again.`,
  cancel: 'Cancel',
  updated: 'Otea updated',
  restart: 'restart',
  available: (version: string) => `Otea ${version} is out`,
  download: 'download',
  dismiss: 'Dismiss',
  menuOpen: 'Open Otea',
  menuSwitch: 'Switch project…',
  menuRestart: (version: string) => `Restart to update to ${version}`,
  menuDownload: (version: string) => `Download Otea ${version}`,
  menuCommand: 'Install the otea command',
  menuQuit: 'Quit Otea',
  commandAsk: 'Install the otea command?',
  commandInstall:
    'Otea adds /usr/local/bin/otea so agents and terminals can run otea. macOS may ask for your password.',
  commandReplace: 'There is another otea at /usr/local/bin/otea. Replace it with this app’s?',
  install: 'Install',
  commandDone: 'otea is ready: open a new terminal and run otea.',
  entryAsk: 'Add Otea to the applications menu?',
  entryDetail:
    'This AppImage runs from a temporary folder, so a pin made from the open window is lost when Otea restarts. Otea can add a launcher that points at this file. When the app updates itself the launcher follows the new file; if you move or delete the file yourself, it stops working until you open Otea from its new place. You can take it out any time in Preferences › Window.',
  entryAdd: 'Add',
  entryLater: 'Not now',
  entryFailed: 'Otea could not add the launcher.',
  entryTaken:
    'There is already a launcher called otea.desktop that is not Otea’s, so Otea left it as it is.',
} as const;

export type Copy = {
  [Key in keyof typeof en]: (typeof en)[Key] extends string ? string : (typeof en)[Key];
};

const es: Copy = {
  pickerTitle: 'Abre un proyecto',
  pickerDek: 'Elige la carpeta de un proyecto, o crea uno nuevo.',
  openFolder: 'Abrir carpeta',
  createProject: 'Crear proyecto',
  recent: 'Recientes',
  forget: 'Quitar de la lista',
  opening: 'Abriendo el proyecto…',
  chooseFolder: 'Abre la carpeta de un proyecto',
  chooseNewFolder: 'Elige la carpeta del proyecto nuevo',
  noProjectTitle: 'Aquí no hay un proyecto de Otea',
  noProject: (dir) => `${dir} todavía no está en un proyecto de Otea. ¿Lo creas ahí?`,
  noProjectInRepo: (dir, root) =>
    `${dir} está en el repositorio ${root}, que todavía no tiene un proyecto de Otea. ¿Lo creas para todo el repositorio, en ${root}?`,
  coveredTitle: 'Esta carpeta ya está en un proyecto',
  covered: (root, covering) =>
    `El proyecto de Otea de ${covering} ya cubre ${root}. ¿Creas un proyecto aparte en ${root} o abres el de ${covering}?`,
  createSeparate: 'Crear un proyecto aparte',
  openCovering: 'Abrir ese proyecto',
  folderMissing: (dir) => `No existe la carpeta ${dir}.`,
  installing: 'Otea todavía se está instalando. Se abre sola en cuanto termine el instalador.',
  updating: 'Actualizando Otea…',
  updatingNote: 'Se abre al terminar la instalación. Suele tardar menos de un minuto.',
  restartUpdate: 'Reiniciar y actualizar',
  cutEnds: 'Al actualizar se cierran:',
  cutStays: 'Estos siguen abiertos con la versión anterior hasta que los vuelvas a abrir:',
  cutUnknown: 'Otea no pudo saber qué agentes están abiertos.',
  cutAgent: 'Un agente',
  cutLine: (kind, who, count) => {
    const what = kind === 'wait' ? 'esperando con otea wait' : 'el servidor MCP de Otea';
    return `${who}: ${what}${count === 1 ? '' : ` (${count} sesiones)`}`;
  },
  otherServer: 'Hay otro servidor de Otea corriendo',
  otherServerDetail: (version) =>
    `Hay un otea serve de ${version ? `la versión ${version}` : 'una versión anterior'} corriendo, y esta app no puede usarlo. Otea puede cerrarlo y abrir el suyo.`,
  otherServerEnd: 'Cerrarlo',
  otherServerBackground:
    'Se inició con otea serve start: el servidor de la app termina al salir de la app, así que vuelve a ejecutar otea serve start si quieres que siga uno corriendo.',
  portMoved: (port) => `Otea ahora está en el puerto ${port}`,
  portMovedDetail: (port) =>
    `Otro programa tiene el puerto ${port}, donde estaba. Los teléfonos vinculados y los enlaces guardados siguen apuntando ahí: vuelve a vincular el teléfono en Configuración › Teléfono.`,
  otherServerKept: (version) =>
    `El otea serve de ${version ? `la versión ${version}` : 'una versión anterior'} quedó corriendo, así que esta app no abrió nada. Ciérralo con otea serve stop (también sirve Ctrl+C en su terminal) y vuelve a abrir el proyecto.`,
  cancel: 'Cancelar',
  updated: 'Otea se actualizó',
  restart: 'reiniciar',
  available: (version) => `Salió Otea ${version}`,
  download: 'descargar',
  dismiss: 'Cerrar',
  menuOpen: 'Abrir Otea',
  menuSwitch: 'Cambiar de proyecto…',
  menuRestart: (version) => `Reiniciar para actualizar a ${version}`,
  menuDownload: (version) => `Descargar Otea ${version}`,
  menuCommand: 'Instalar el comando otea',
  menuQuit: 'Salir de Otea',
  commandAsk: '¿Instalar el comando otea?',
  commandInstall:
    'Otea añade /usr/local/bin/otea para que los agentes y las terminales puedan usar otea. macOS puede pedirte la contraseña.',
  commandReplace: 'Ya hay otro otea en /usr/local/bin/otea. ¿Lo reemplazas por el de esta app?',
  install: 'Instalar',
  commandDone: 'otea está listo: abre una terminal nueva y usa otea.',
  entryAsk: '¿Agregar Otea al menú de aplicaciones?',
  entryDetail:
    'Este AppImage corre desde una carpeta temporal, así que un anclado hecho desde la ventana abierta se pierde cuando Otea se reinicia. Otea puede agregar un lanzador que apunta a este archivo. Cuando la app se actualiza sola, el lanzador sigue al archivo nuevo; si mueves o borras el archivo tú, deja de funcionar hasta que abras Otea desde su lugar nuevo. Puedes quitarlo cuando quieras en Preferencias › Ventana.',
  entryAdd: 'Agregar',
  entryLater: 'Ahora no',
  entryFailed: 'Otea no pudo agregar el lanzador.',
  entryTaken:
    'Ya hay un lanzador llamado otea.desktop que no es de Otea, así que Otea lo dejó como está.',
};

export const COPY: Record<Lang, Copy> = { en, es };
