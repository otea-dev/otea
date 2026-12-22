// The shop with every kind of box Otea knows and a zone inside a zone, to see them together.

import type { DiagramEdge, DiagramFile, DiagramNode, DiagramZone } from '../format.ts';

const zones: DiagramZone[] = [
  { id: 'gente', label: 'Quien usa la tienda' },
  { id: 'plataforma', label: 'Plataforma' },
  { id: 'pedidos', label: 'Pedidos', parent: 'plataforma' },
  { id: 'externos', label: 'Servicios externos' },
];

const node = (id: string, label: string, kind: string, zone: string): DiagramNode => ({
  id,
  label,
  kind,
  zone,
});

const edge = (
  from: string,
  to: string,
  label?: string,
  style: DiagramEdge['style'] = 'sync',
): DiagramEdge => ({ id: `${from}-${to}`, from, to, ...(label ? { label } : {}), style });

export const extended1: DiagramFile = {
  format: 1,
  title: 'La tienda, con todos los tipos',
  zones,
  nodes: [
    node('comprador', 'Quien compra', 'person', 'gente'),
    node('app', 'App de la tienda', 'phone', 'gente'),
    node('web', 'Web de la tienda', 'client', 'gente'),
    node('ingreso', 'Inicio de sesión', 'security', 'plataforma'),
    node('api', 'API de la tienda', 'service', 'plataforma'),
    node('asistente', 'Asistente de compras', 'ai', 'plataforma'),
    node('db', 'Base de datos', 'store', 'plataforma'),
    node('fotos', 'Fotos del catálogo', 'files', 'plataforma'),
    node('cola', 'Cola de pedidos', 'queue', 'pedidos'),
    node('worker', 'Procesador', 'worker', 'pedidos'),
    node('cierre', 'Cierre de cada noche', 'schedule', 'pedidos'),
    node('pagos', 'Pasarela de pagos', 'external', 'externos'),
    node('mapa', 'Mapa de entregas', 'mapa', 'externos'),
  ],
  edges: [
    edge('comprador', 'app', 'abre'),
    edge('comprador', 'web', 'abre'),
    edge('app', 'api', 'compra'),
    edge('web', 'api', 'compra'),
    edge('web', 'ingreso', 'entra', 'secret'),
    edge('api', 'asistente', 'pregunta'),
    edge('api', 'db', 'lee y escribe'),
    edge('api', 'fotos', 'muestra'),
    edge('api', 'cola', 'encola', 'async'),
    edge('cola', 'worker', 'entrega', 'async'),
    edge('cierre', 'worker', 'despierta', 'async'),
    edge('api', 'pagos', 'cobra', 'secret'),
    edge('worker', 'mapa', 'pide ruta'),
  ],
};

export const extended2: DiagramFile = {
  ...extended1,
  nodes: [
    ...extended1.nodes.map((n) =>
      n.id === 'worker' ? { ...n, label: 'Procesador de pedidos' } : n,
    ),
    node('avisos', 'Cola de avisos', 'queue', 'pedidos'),
  ],
  edges: [...extended1.edges, edge('worker', 'avisos', 'avisa', 'async')],
};
