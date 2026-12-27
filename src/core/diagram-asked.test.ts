import { describe, expect, it } from 'vitest';
import { asksForDiagram, namesDiagram } from './diagram-asked.ts';

describe('words that ask for a diagram', () => {
  it.each([
    'Un diagrama con las 13 secciones y lo que se sumaría en cada una',
    'DIAGRAMA DE FLUJO del alta.',
    'Diagrama del cobro de la tienda',
    'Haz el organigrama',
    'quiero un flujograma, por favor',
    'Necesito un mapa  mental de la idea',
    'Mapa conceptual de la materia',
    'Armá un diagrama simple de cómo entra un pedido',
    'Por favor hacé un diagrama de las pantallas',
    'Explicame el alta con un diagrama',
    'No me convence el texto, hacé un diagrama',
    'Me gustaría un diagrama de la base',
    'Hace falta un diagrama del despliegue',
    'Draw a flow chart of it.',
    'Make a diagram showing how orders move',
    'a mind map: what goes where',
    'Org chart of the team',
    'Please create two diagrams for the docs',
    'I need a diagram of the sync',
    'Can you sketch a quick diagram?',
    'Explain the retry logic with a diagram',
    'I would like a diagram of the release steps',
    'Add a flowchart to explain the refund',
    'Show me a diagram of the queue',
    'Haz un diagrama de secuencia del cobro',
    'Draw a sequence diagram of the login',
    'Sequence diagram of the login',
    'Hacé una línea de tiempo del proyecto',
    'Armame un cuadro comparativo de los dos planes',
    'Explicalo con una línea de tiempo',
    'Make a timeline of the migration',
  ])('asks: %s', (text) => expect(asksForDiagram([text])).toBe(true));

  it.each([
    'No hace falta diagrama',
    'No hagas un diagrama, con texto alcanza',
    'Sin diagrama por ahora',
    'Arreglar el zoom de la vista de diagramas',
    'El diagrama no se ve en el teléfono',
    'Implementar el diagrama de DIA-1',
    'Revisar el diagrama que ya entregaste',
    'Otea genera un diagrama roto al exportar',
    'El esquema de la base de datos',
    'Armar el código del diagrama',
    'Hacer el diagrama más grande',
    'diagramación de la revista',
    'Fix the zoom of the diagram view',
    'We do not need a diagram here',
    'No diagram needed',
    'Implement the diagram in DIA-1',
    'Diagrama de flujo del alta no carga',
    'Diagrams: fix overlapping boxes',
    'Diagram of the signup does not load',
    'Diagrama: arreglar las cajas que se pisan',
    'The diagram overlaps on a phone',
    'Diagram view is slow',
    'Diagram of the checkout is wrong',
    'The build makes a diagram every night',
    'Make the diagram readable',
    'Add a diagram view to the reader',
    'Fix `diagram` in the parser',
    'the file src/core/diagram.ts fails',
    'see orders.diagram.json',
    'rename diagram-layout and the diagram_style key',
    'read https://example.com/diagram/1',
    '```\nflowchart LR\n```',
    'La línea de tiempo del proyecto se rompió',
    'Timeline del proyecto se rompió',
    'Agregá una línea de tiempo al perfil',
    'Haz que la línea de tiempo cargue',
    'Add a timeline to the profile page',
    'Fix the timeline of the player',
    'Make the timeline scroll',
    'No hagas una línea de tiempo',
    'The database sequence is out of order',
    'Create a sequence for the order ids',
    'Revisar el cuadro comparativo de la landing',
  ])('does not ask: %s', (text) => expect(asksForDiagram([text])).toBe(false));

  it('reads a picture by its file name or its caption', () => {
    expect(namesDiagram('diagrama.png')).toBe(true);
    expect(namesDiagram('secciones_diagrama-v2.png')).toBe(true);
    expect(namesDiagram('captura.png', 'Diagrama de las secciones')).toBe(true);
    expect(namesDiagram('captura.png', 'node shot.mjs src/diagram.ts')).toBe(false);
    expect(namesDiagram('portada.png')).toBe(false);
    expect(namesDiagram('diagram-view-after-fix.png')).toBe(false);
  });
});
