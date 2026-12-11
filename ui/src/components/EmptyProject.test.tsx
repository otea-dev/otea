import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { setLanguage } from '../i18n/i18n.ts';
import type { ProjectSettings } from '../types.ts';
import { EmptyProjectView } from './EmptyProject.tsx';

const settings = {
  name: 'tipcalc',
  dataDir: 'D:/home/data/tipcalc-k3x7qa',
  collections: [
    { name: 'Pedidos', preset: 'bd7q3ukd' },
    { name: 'Tareas', preset: 'work' },
  ],
  paths: [{ path: 'D:/code/tipcalc', repos: [] }],
} as unknown as ProjectSettings;

// «No boards yet» is the server's fact (`ownBoards`), not the length of the list it was handed.
const render = (boards: string[] = ['Pedidos', 'Tareas'], ownBoards = boards.length > 0) =>
  renderToStaticMarkup(
    createElement(EmptyProjectView, {
      settings,
      boards,
      ownBoards,
      onNew: () => {},
      onConnect: () => {},
      onPickBoards: () => {},
      onAssistant: () => {},
    }),
  );

// A project with no item yet: the person writes the first one here, or connects an agent.
describe('the empty project page', () => {
  it('offers a New item button and connecting an agent, not a command that fails', () => {
    setLanguage('es');
    const html = render();
    expect(html).toContain('>Nuevo ítem</button>');
    expect(html).toContain('Conectar un agente</button>');
    expect(html).not.toContain('otea create');
  });

  it('names the boards by their names alone, never by a hidden id', () => {
    setLanguage('es');
    const html = render();
    expect(html).toContain('tableros');
    // Each board is a way in, by its name alone.
    expect(html).toMatch(/<a class="pj-board" href="#\/b\/Pedidos">Pedidos<svg/);
    expect(html).toMatch(/<a class="pj-board" href="#\/b\/Tareas">Tareas<svg/);
    expect(html).not.toContain('bd7q3ukd');
    expect(html).not.toContain('colecciones');
    setLanguage('en');
    expect(render()).toContain('boards');
    expect(render()).not.toContain('collections');
    setLanguage('es');
  });

  // One first contact: the assistant's. This page offers no prompt of its own; it sends the person
  // to the assistant view, where the one text to paste is, or lets them pick a board themselves.
  it('sends a project with no board yet to the assistant, or to picking boards', () => {
    setLanguage('es');
    const html = render([]);
    expect(html).toContain('>Abrir Asistente</button>');
    expect(html).toContain('>Elegir un tablero</button>');
    expect(html.indexOf('Abrir Asistente')).toBeLessThan(html.indexOf('Elegir un tablero'));
    expect(html).not.toContain('Copiar la instrucción');
    expect(html).not.toContain('cprompt');
    expect(html).not.toContain('Nuevo ítem');
    setLanguage('en');
    const english = render([]);
    expect(english).toContain('>Open Assistant</button>');
    expect(english).toContain('>Pick a board</button>');
    setLanguage('es');
  });

  // Requests holds a loose item, so the list has a board in it, but the server says there is none of
  // its own (the one reading of «no boards yet»): the page says so, and links the one it has.
  it('follows the server’s fact, not the length of the list', () => {
    setLanguage('es');
    const html = render(['Pedidos'], false);
    expect(html).toContain('>Abrir Asistente</button>');
    expect(html).not.toContain('Nuevo ítem');
    expect(render(['Pedidos'], true)).toContain('Nuevo ítem');
  });

  // A first screen is not for where the project lives: its folders and store are in Settings.
  it('does not show where the project lives, with boards or without', () => {
    for (const boards of [[], ['Pedidos', 'Tareas']]) {
      const html = render(boards);
      expect(html).not.toContain('D:/code/tipcalc');
      expect(html).not.toContain('tipcalc-k3x7qa');
    }
  });

  it('shows no prompt once the project has boards', () => {
    setLanguage('es');
    expect(render()).not.toContain('Copiar la instrucción');
    expect(render()).not.toContain('Abrir Asistente');
  });
});
