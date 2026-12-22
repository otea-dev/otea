// The sample: an online shop, its first hand-in and the second one that answers the notes.

import type { DiagramEdge, DiagramFile, DiagramNode, DiagramZone } from '../format.ts';
import type { Change, Note, Question } from '../model.ts';

const zones: DiagramZone[] = [
  { id: 'clientes', label: 'Clientes' },
  { id: 'plataforma', label: 'Plataforma' },
  { id: 'externos', label: 'Servicios externos' },
];

const node = (
  id: string,
  label: string,
  kind: string,
  zone: string,
  description: string,
  files: string[] = [],
  status?: string,
): DiagramNode => ({
  id,
  label,
  kind,
  zone,
  description,
  ...(files.length ? { files } : {}),
  ...(status ? { status } : {}),
});

const edge = (
  from: string,
  to: string,
  label: string,
  style: DiagramEdge['style'] = 'sync',
): DiagramEdge => ({ id: `${from}-${to}`, from, to, label, style });

const web = node(
  'web',
  'Web de la tienda',
  'client',
  'clientes',
  'Catálogo, carrito y pago. Se sirve estática desde la CDN.',
  ['web/src/pages/', 'web/src/cart/store.ts'],
);
const admin = node(
  'admin',
  'Panel de pedidos',
  'client',
  'clientes',
  'Lo usa el equipo para preparar y despachar.',
  ['admin/src/App.tsx'],
);
const api = node(
  'api',
  'API de la tienda',
  'service',
  'plataforma',
  'Única puerta de entrada: catálogo, carrito, pedidos y pagos.',
  ['api/src/routes/', 'api/src/orders/create.ts'],
);
const sesiones = node(
  'sesiones',
  'Caché de sesiones',
  'store',
  'plataforma',
  'Redis con las sesiones y el carrito sin pagar.',
  ['api/src/session/redis.ts'],
);
const db = node(
  'db',
  'Base de datos',
  'store',
  'plataforma',
  'PostgreSQL: productos, pedidos y clientes.',
  ['api/db/migrations/'],
);
const cola = node(
  'cola',
  'Cola de pedidos',
  'queue',
  'plataforma',
  'Lo que queda por hacer después de cobrar.',
  ['api/src/orders/publish.ts'],
);
const worker = node(
  'worker',
  'Trabajador de pedidos',
  'worker',
  'plataforma',
  'Reserva el stock y pide el retiro al operador.',
  ['worker/src/orders.ts'],
);
const buscador = node(
  'buscador',
  'Buscador',
  'service',
  'plataforma',
  'Índice del catálogo para la búsqueda de la web.',
  ['search/src/index.ts'],
  'en prueba',
);
const imagenes = node(
  'imagenes',
  'Imágenes del catálogo',
  'store',
  'plataforma',
  'Fotos de productos en disco, servidas por la API.',
);
const pagos = node(
  'pagos',
  'Pasarela de pagos',
  'external',
  'externos',
  'Cobra con tarjeta. No guardamos datos de tarjetas.',
);
const correo = node(
  'correo',
  'Envío de correos',
  'external',
  'externos',
  'Confirmaciones y avisos de despacho.',
);
const envios = node(
  'envios',
  'Operador logístico',
  'external',
  'externos',
  'Retira y entrega los paquetes.',
);

export const shop1: DiagramFile = {
  format: 1,
  title: 'Arquitectura de la tienda',
  zones,
  nodes: [web, admin, api, sesiones, db, cola, worker, buscador, imagenes, pagos, correo, envios],
  edges: [
    edge('web', 'api', 'compra'),
    edge('admin', 'api', 'gestiona pedidos'),
    edge('api', 'sesiones', 'guarda la sesión'),
    edge('api', 'db', 'lee y escribe'),
    edge('api', 'buscador', 'busca productos'),
    edge('api', 'cola', 'encola el pedido', 'async'),
    edge('cola', 'worker', 'entrega', 'async'),
    edge('worker', 'db', 'reserva stock'),
    edge('web', 'imagenes', 'muestra fotos'),
    edge('api', 'pagos', 'cobra', 'secret'),
    edge('api', 'correo', 'confirma la compra', 'async'),
    edge('worker', 'envios', 'pide el retiro', 'secret'),
  ],
};

const webhooks = node(
  'webhooks',
  'Receptor de pagos',
  'service',
  'plataforma',
  'Recibe la confirmación de la pasarela, aunque llegue tarde, y encola el pedido.',
  ['api/src/payments/webhook.ts'],
);

export const shop2: DiagramFile = {
  format: 1,
  title: 'Arquitectura de la tienda',
  zones,
  nodes: [
    web,
    admin,
    {
      ...api,
      description:
        'Única puerta de entrada. La sesión viaja en una cookie firmada: ya no se guarda aparte.',
    },
    { ...db, description: 'PostgreSQL: productos, pedidos y clientes. Respaldo cada noche.' },
    cola,
    {
      ...worker,
      label: 'Procesador de pedidos',
      description: 'Reserva el stock, manda la confirmación y pide el retiro.',
    },
    buscador,
    {
      ...imagenes,
      label: 'Almacén de imágenes',
      kind: 'external',
      zone: 'externos',
      description: 'Almacenamiento de objetos con su propia CDN.',
    },
    pagos,
    correo,
    envios,
    webhooks,
  ],
  edges: [
    edge('web', 'api', 'compra'),
    edge('admin', 'api', 'gestiona pedidos'),
    edge('api', 'db', 'lee y escribe'),
    edge('api', 'buscador', 'busca productos'),
    edge('cola', 'worker', 'entrega', 'async'),
    edge('worker', 'db', 'reserva stock'),
    edge('web', 'imagenes', 'muestra fotos'),
    edge('api', 'pagos', 'crea el cobro', 'secret'),
    edge('pagos', 'webhooks', 'avisa que se cobró', 'secret'),
    edge('webhooks', 'cola', 'encola el pedido', 'async'),
    edge('worker', 'correo', 'confirma la compra', 'async'),
    edge('worker', 'envios', 'pide el retiro', 'secret'),
  ],
};

// What the person sent on round 1 in this example, for when round 2 is opened without sending.
export const shopSeed: {
  changes: Change[];
  notes: Note[];
  questions: Question[];
  general: string;
} = {
  general: 'Me preocupa perder pedidos si algo falla después de cobrar.',
  changes: [
    {
      id: 'seed-1',
      round: 1,
      // The format keeps a proposed box's id, so what was said on it follows it to the next round.
      proposal: {
        op: 'add-node',
        id: 'webhooks',
        label: 'Receptor de pagos',
        nodeKind: 'service',
        zone: 'plataforma',
      },
    },
  ],
  notes: [
    {
      id: 'seed-5',
      round: 1,
      target: { node: 'webhooks' },
      text: 'Que aguante el mismo aviso dos veces sin cobrar dos pedidos.',
      reply: 'Guarda el identificador del cobro y el segundo aviso no hace nada.',
    },
    {
      id: 'seed-2',
      round: 1,
      target: { edge: 'api-correo' },
      text: 'Si el correo falla, el pedido no puede quedar colgado. Que lo mande el proceso.',
      reply: 'Ahora lo manda el procesador, después de reservar el stock.',
    },
    {
      id: 'seed-3',
      round: 1,
      target: { node: 'sesiones' },
      text: '¿Hace falta Redis solo para las sesiones?',
    },
    {
      id: 'seed-4',
      round: 1,
      target: { node: 'buscador' },
      text: 'Falta cómo se actualiza el índice cuando cambia un producto.',
    },
  ],
  questions: [
    {
      id: 'seed-q',
      round: 1,
      target: { node: 'pagos' },
      text: '¿Y si el pago se confirma cuando el cliente ya cerró la página?',
      answer: 'En la ronda 2 lo recibe el receptor de pagos y el pedido sigue igual.',
    },
  ],
};
