// The diagrams the page opens with. Invented, with no name of any person or company.

import { type Diagram, diagramOf, FORMAT, VERSION } from './format/diagram.ts';

function made(raw: object): Diagram {
  const read = diagramOf({ format: FORMAT, version: VERSION, ...raw });
  if (!read.ok) throw new Error(read.why);
  return read.diagram;
}

const box = (id: string, label: string, kind: string, zone?: string) => ({
  id,
  label,
  kind,
  ...(zone ? { zone } : {}),
});
const arrow = (from: string, to: string, label?: string, style?: string) => ({
  id: `${from}_${to}`,
  from,
  to,
  ...(label ? { label } : {}),
  ...(style ? { style } : {}),
});
const step = (box: string, text?: string) => ({ box, ...(text ? { text } : {}) });

const order = made({
  title: 'Cobro de un pedido',
  zones: [{ id: 'tienda', label: 'La tienda' }],
  nodes: [
    box('cliente', 'Quien compra', 'client'),
    box('web', 'Tienda en línea', 'service', 'tienda'),
    box('pedidos', 'Pedidos', 'service', 'tienda'),
    box('pagos', 'Cobros', 'service', 'tienda'),
    box('banco', 'Banco', 'external'),
    box('base', 'Base de pedidos', 'store', 'tienda'),
    box('avisos', 'Cola de avisos', 'queue', 'tienda'),
    box('correo', 'Envío de correos', 'worker', 'tienda'),
  ],
  edges: [
    arrow('cliente', 'web', 'compra'),
    arrow('web', 'pedidos'),
    arrow('pedidos', 'pagos', 'cobrar'),
    arrow('pagos', 'banco', 'valida'),
    arrow('pedidos', 'base', 'guarda'),
    arrow('pedidos', 'avisos', 'pagado', 'async'),
    arrow('avisos', 'correo', undefined, 'async'),
    arrow('correo', 'cliente', 'recibo', 'async'),
  ],
  routes: [
    {
      id: 'pago',
      name: 'El pago',
      icon: 'card',
      mode: 'icon',
      steps: [
        step('cliente', 'Alguien compra'),
        step('web', 'La tienda arma el pedido'),
        step('pedidos', 'Se crea el pedido'),
        step('pagos', 'Se pide el cobro'),
        step('banco', 'El banco valida el pago'),
      ],
    },
    {
      id: 'recibo',
      name: 'El recibo',
      icon: 'mail',
      mode: 'icon',
      steps: [
        step('pedidos', 'El pedido ya está pagado'),
        step('avisos', 'Queda un aviso en la cola'),
        step('correo', 'Se escribe el correo'),
        step('cliente', 'Llega el recibo'),
      ],
    },
  ],
});

const release = made({
  title: 'Publicar un cambio',
  nodes: [
    box('autor', 'Quien programa', 'person'),
    box('repo', 'Repositorio', 'store'),
    box('pruebas', 'Pruebas', 'worker'),
    box('revision', 'Revisión', 'person'),
    box('paquete', 'Armar el paquete', 'worker'),
    box('produccion', 'Producción', 'service'),
  ],
  edges: [
    arrow('autor', 'repo', 'sube'),
    arrow('repo', 'pruebas'),
    arrow('pruebas', 'revision', 'en verde'),
    arrow('revision', 'paquete', 'aprobado'),
    arrow('paquete', 'produccion', 'publica'),
    arrow('revision', 'autor', 'pide cambios', 'async'),
  ],
  routes: [
    {
      id: 'cambio',
      name: 'El cambio',
      icon: 'package',
      mode: 'icon',
      steps: [
        step('autor', 'Se escribe el cambio'),
        step('repo'),
        step('pruebas', 'Corren las pruebas'),
        step('revision', 'Alguien lo revisa'),
        step('paquete'),
        step('produccion', 'Ya está publicado'),
      ],
    },
  ],
});

export const EXAMPLES: readonly Diagram[] = [order, release];
