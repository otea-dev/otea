// The diagrams the page opens with, in each of its languages. Invented, with no name of any person
// or company.

import { type Diagram, diagramOf, FORMAT, VERSION } from './format/diagram.ts';
import { english } from './seams/lang.ts';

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

const pedido = made({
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

const publicar = made({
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

const order = made({
  title: 'Paying for an order',
  zones: [{ id: 'shop', label: 'The shop' }],
  nodes: [
    box('customer', 'Customer', 'client'),
    box('web', 'Online shop', 'service', 'shop'),
    box('orders', 'Orders', 'service', 'shop'),
    box('payments', 'Payments', 'service', 'shop'),
    box('bank', 'Bank', 'external'),
    box('database', 'Order database', 'store', 'shop'),
    box('notices', 'Notice queue', 'queue', 'shop'),
    box('mail', 'Email sender', 'worker', 'shop'),
  ],
  edges: [
    arrow('customer', 'web', 'buys'),
    arrow('web', 'orders'),
    arrow('orders', 'payments', 'charge'),
    arrow('payments', 'bank', 'validates'),
    arrow('orders', 'database', 'saves'),
    arrow('orders', 'notices', 'paid', 'async'),
    arrow('notices', 'mail', undefined, 'async'),
    arrow('mail', 'customer', 'receipt', 'async'),
  ],
  routes: [
    {
      id: 'payment',
      name: 'The payment',
      icon: 'card',
      mode: 'icon',
      steps: [
        step('customer', 'Someone buys'),
        step('web', 'The shop puts the order together'),
        step('orders', 'The order is created'),
        step('payments', 'The charge is requested'),
        step('bank', 'The bank validates the payment'),
      ],
    },
    {
      id: 'receipt',
      name: 'The receipt',
      icon: 'mail',
      mode: 'icon',
      steps: [
        step('orders', 'The order is paid'),
        step('notices', 'A notice waits in the queue'),
        step('mail', 'The email is written'),
        step('customer', 'The receipt arrives'),
      ],
    },
  ],
});

const release = made({
  title: 'Shipping a change',
  nodes: [
    box('author', 'Developer', 'person'),
    box('repo', 'Repository', 'store'),
    box('tests', 'Tests', 'worker'),
    box('review', 'Review', 'person'),
    box('package', 'Build the package', 'worker'),
    box('production', 'Production', 'service'),
  ],
  edges: [
    arrow('author', 'repo', 'pushes'),
    arrow('repo', 'tests'),
    arrow('tests', 'review', 'green'),
    arrow('review', 'package', 'approved'),
    arrow('package', 'production', 'ships'),
    arrow('review', 'author', 'asks for changes', 'async'),
  ],
  routes: [
    {
      id: 'change',
      name: 'The change',
      icon: 'package',
      mode: 'icon',
      steps: [
        step('author', 'The change is written'),
        step('repo'),
        step('tests', 'The tests run'),
        step('review', 'Someone reviews it'),
        step('package'),
        step('production', 'It is live'),
      ],
    },
  ],
});

const spanish: readonly Diagram[] = [pedido, publicar];
const translated: readonly Diagram[] = [order, release];

export const EXAMPLES = english ? translated : spanish;
// The same examples in the page's other language: one of them left as it came is the page's to
// show in this one.
export const OTHER = english ? spanish : translated;
