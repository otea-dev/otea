import type { Lang } from '../core/board/template-words.ts';

// Otea's own words in what the person reads of a request (told.ts and the connectors), in the
// project's language. They are put in where a request is composed, never found and replaced in the
// finished text: what a program or an agent wrote goes through as it came, also where it looks like
// one of these.

const EN = {
  write: 'Write',
  edit: 'Edit',
  delete: 'Delete',
  move: 'Move',
  moveAndEdit: 'Move and edit',
  read: 'Read',
  search: 'Search',
  run: 'Run',
  think: 'Think',
  fetch: 'Fetch',
  changeMode: 'Change its mode',
  in: 'In',
  on: 'On',
  tool: 'Tool',
  also: 'Also',
  network: 'Network',
  permissions: 'Permissions',
  writeFromNow: 'Write, from now on',
  onlyYes: 'Only yes',
  outsideSandbox: '(outside its sandbox)',
  mayLeaveSandbox: '(Codex may run it outside its sandbox)',
  typesInto: '(types into it while it runs, and Codex does not say what)',
  unnamedFiles: 'files Codex does not name',
  unnamedCommand: 'A command it does not name',
  unnamedTool: 'a tool it does not name',
  someCommand: 'a command',
  editFiles: 'edit files',
  searchFor: 'search',
  // Claude Code's tools that open a page or search: in English, by their own names.
  openPage: 'WebFetch',
  searchWeb: 'WebSearch',
  agent: 'agent',
  leftEmpty: '(left empty)',
  firstOf: (shown: number, all: number) => `(only the first ${shown} characters of ${all})`,
};

export type Words = typeof EN;

const ES: Words = {
  write: 'Escribir',
  edit: 'Editar',
  delete: 'Borrar',
  move: 'Mover',
  moveAndEdit: 'Mover y editar',
  read: 'Leer',
  search: 'Buscar',
  run: 'Ejecutar',
  think: 'Pensar',
  fetch: 'Obtener',
  changeMode: 'Cambiar su modo',
  // It may be a file as well as a folder, and `on` names an environment, not a machine.
  in: 'En',
  on: 'En el entorno',
  tool: 'Herramienta',
  also: 'Además',
  network: 'Red',
  permissions: 'Permisos',
  writeFromNow: 'Escribir, de ahora en adelante',
  onlyYes: 'El único sí que ofrece',
  outsideSandbox: '(fuera de su entorno aislado)',
  mayLeaveSandbox: '(Codex puede ejecutarlo fuera de su entorno aislado)',
  typesInto: '(escribe en él mientras se ejecuta, y Codex no dice qué)',
  unnamedFiles: 'archivos que Codex no nombra',
  unnamedCommand: 'Un comando que no nombra',
  unnamedTool: 'una herramienta que no nombra',
  someCommand: 'un comando',
  editFiles: 'editar archivos',
  searchFor: 'buscar',
  openPage: 'Abrir la página',
  searchWeb: 'Buscar en internet',
  agent: 'agente',
  leftEmpty: '(queda vacío)',
  firstOf: (shown, all) => `(solo los primeros ${shown} caracteres de ${all})`,
};

export const wordsIn = (lang: Lang = 'en'): Words => (lang === 'es' ? ES : EN);
