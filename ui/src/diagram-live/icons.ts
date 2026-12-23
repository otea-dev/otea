// The icons a box may carry, drawn as the kinds' glyphs: strokes on a 16 by 16 grid. Each has its
// name in both languages and the other words someone might look for it by.

import type { IconName } from '../../../src/core/diagram-look.ts';
import { language } from '../i18n/i18n.ts';

type Icon = { d: string; en: string; es: string; also: string };

export const ICON_SET: Record<IconName, Icon> = {
  box: { d: 'M3 3h10v10H3Z', en: 'Square', es: 'Cuadro', also: 'box caja' },
  window: {
    d: 'M2.25 3.25h11.5v9.5H2.25Z M2.25 6h11.5 M4.25 4.6h.01 M6 4.6h.01',
    en: 'Window',
    es: 'Ventana',
    also: 'web page screen app pagina pantalla cliente',
  },
  person: {
    d: 'M8 2.25a2.75 2.75 0 1 1 0 5.5 2.75 2.75 0 0 1 0-5.5Z M2.75 13.75c.5-2.8 2.6-4.25 5.25-4.25s4.75 1.45 5.25 4.25',
    en: 'Person',
    es: 'Persona',
    also: 'user account usuario cuenta',
  },
  users: {
    d: 'M6 3.25a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5Z M1.75 13.5c.35-2.4 2-3.75 4.25-3.75s3.9 1.35 4.25 3.75 M10.75 3.5a2.25 2.25 0 0 1 0 4.5 M12 9.9c1.3.45 2.1 1.7 2.35 3.6',
    en: 'People',
    es: 'Personas',
    also: 'team group equipo grupo clientes',
  },
  phone: {
    d: 'M4.25 1.75h7.5v12.5h-7.5Z M7 12.25h2',
    en: 'Phone',
    es: 'Teléfono',
    also: 'mobile movil celular app',
  },
  service: {
    d: 'M8 2 13.25 5v6L8 14 2.75 11V5Z M8 6.25a1.75 1.75 0 1 1 0 3.5 1.75 1.75 0 0 1 0-3.5Z',
    en: 'Service',
    es: 'Servicio',
    also: 'api module modulo',
  },
  sync: {
    d: 'M13.25 8a5.25 5.25 0 1 1-1.7-3.85 M12 1.9v2.5h-2.5 M8 6.5a1.5 1.5 0 1 1 0 3 1.5 1.5 0 0 1 0-3Z',
    en: 'Process',
    es: 'Proceso',
    also: 'worker refresh repeat tarea bucle',
  },
  calendar: {
    d: 'M2.5 3.5h11v10h-11Z M2.5 6.5h11 M5.5 1.75v3 M10.5 1.75v3',
    en: 'Calendar',
    es: 'Calendario',
    also: 'date schedule cron fecha programada',
  },
  clock: {
    d: 'M8 2a6 6 0 1 1 0 12A6 6 0 0 1 8 2Z M8 4.75V8l2.25 1.5',
    en: 'Clock',
    es: 'Reloj',
    also: 'time wait hora espera tiempo',
  },
  database: {
    d: 'M3 4c0-1.1 2.25-2 5-2s5 .9 5 2-2.25 2-5 2-5-.9-5-2Z M3 4v8c0 1.1 2.25 2 5 2s5-.9 5-2V4 M3 8c0 1.1 2.25 2 5 2s5-.9 5-2',
    en: 'Database',
    es: 'Base de datos',
    also: 'store data sql datos almacen',
  },
  queue: {
    d: 'M2.5 4v8 M5.75 4v8 M9 4v8 M11.5 8h3 M12.9 6.2 14.7 8l-1.8 1.8',
    en: 'Queue',
    es: 'Cola',
    also: 'messages kafka mensajes fila',
  },
  server: {
    d: 'M2.75 2.75h10.5v4.5H2.75Z M2.75 8.75h10.5v4.5H2.75Z M5 5h.01 M5 11h.01',
    en: 'Server',
    es: 'Servidor',
    also: 'machine host maquina',
  },
  cloud: {
    d: 'M4.5 12.5a2.9 2.9 0 0 1-.4-5.75 4 4 0 0 1 7.75-.9A3.35 3.35 0 0 1 11.6 12.5Z',
    en: 'Cloud',
    es: 'Nube',
    also: 'hosting aws',
  },
  folder: {
    d: 'M1.75 4V3h4.5l1.5 1.75h6.5v8.25H1.75Z',
    en: 'Folder',
    es: 'Carpeta',
    also: 'files archivos directorio',
  },
  file: {
    d: 'M3.5 1.75h6L12.5 4.75v9.5h-9Z M9.25 2v3h3 M5.75 8h4.5 M5.75 10.5h4.5',
    en: 'Document',
    es: 'Documento',
    also: 'file invoice report archivo factura informe',
  },
  external: {
    d: 'M9.25 2.75h4v4 M13 3 7.5 8.5 M11.25 9.5v3.75H2.75v-8.5H6.5',
    en: 'Outside',
    es: 'Externo',
    also: 'third party tercero salida',
  },
  link: {
    d: 'M6.75 9.25 9.25 6.75 M7.25 4.75 8.4 3.6a2.47 2.47 0 0 1 4 4L11.25 8.75 M8.75 11.25 7.6 12.4a2.47 2.47 0 0 1-4-4L4.75 7.25',
    en: 'Link',
    es: 'Enlace',
    also: 'url webhook vinculo',
  },
  globe: {
    d: 'M8 2a6 6 0 1 1 0 12A6 6 0 0 1 8 2Z M2 8h12 M8 2c-4 3.5-4 8.5 0 12 M8 2c4 3.5 4 8.5 0 12',
    en: 'Globe',
    es: 'Internet',
    also: 'world web mundo red',
  },
  wifi: {
    d: 'M2 6.25a9 9 0 0 1 12 0 M4.25 8.75a5.6 5.6 0 0 1 7.5 0 M6.4 11.15a2.4 2.4 0 0 1 3.2 0 M8 13.25v.05',
    en: 'Signal',
    es: 'Señal',
    also: 'wifi network red conexion',
  },
  chip: {
    d: 'M4.5 4.5h7v7h-7Z M6.5 1.75V4.5 M9.5 1.75V4.5 M6.5 11.5v2.75 M9.5 11.5v2.75 M1.75 6.5H4.5 M1.75 9.5H4.5 M11.5 6.5h2.75 M11.5 9.5h2.75',
    en: 'Model',
    es: 'Modelo',
    also: 'ai chip ia inteligencia',
  },
  terminal: {
    d: 'M1.75 3h12.5v10H1.75Z M4.25 6 6.5 8l-2.25 2 M8 10.25h3.25',
    en: 'Terminal',
    es: 'Terminal',
    also: 'cli console consola comando',
  },
  code: {
    d: 'M6 4.5 2.5 8 6 11.5 M10 4.5 13.5 8 10 11.5',
    en: 'Code',
    es: 'Código',
    also: 'source fuente programa',
  },
  gear: {
    d: 'M6.9 1.9h2.2l.35 1.65 1.2.5 1.45-.9 1.55 1.55-.9 1.45.5 1.2 1.65.35v2.2l-1.65.35-.5 1.2.9 1.45-1.55 1.55-1.45-.9-1.2.5-.35 1.65H6.9l-.35-1.65-1.2-.5-1.45.9-1.55-1.55.9-1.45-.5-1.2L1.1 9.1V6.9l1.65-.35.5-1.2-.9-1.45L3.9 2.35l1.45.9 1.2-.5Z M8 6a2 2 0 1 1 0 4 2 2 0 0 1 0-4Z',
    en: 'Gear',
    es: 'Engranaje',
    also: 'settings config ajustes configuracion',
  },
  lock: {
    d: 'M3.5 7h9v6.75h-9Z M5.25 7V5a2.75 2.75 0 0 1 5.5 0v2 M8 9.75v1.5',
    en: 'Lock',
    es: 'Candado',
    also: 'auth secure login acceso seguridad',
  },
  key: {
    d: 'M5.25 7.5a3 3 0 1 1 0 6 3 3 0 0 1 0-6Z M7.4 8.35 13.25 2.5 M11 4.75l2 2 M9.25 6.5 10.75 8',
    en: 'Key',
    es: 'Llave',
    also: 'secret token password clave credencial',
  },
  shield: {
    d: 'M8 1.75 13.25 3.75V8c0 3.1-2.2 5.2-5.25 6.25C4.95 13.2 2.75 11.1 2.75 8V3.75Z',
    en: 'Shield',
    es: 'Escudo',
    also: 'firewall protection proteccion',
  },
  mail: {
    d: 'M2.25 3.75h11.5v8.5H2.25Z M2.5 4.25 8 8.75l5.5-4.5',
    en: 'Mail',
    es: 'Correo',
    also: 'email mensaje',
  },
  chat: {
    d: 'M2.25 3h11.5v8H7.5L4.25 13.75V11h-2Z',
    en: 'Chat',
    es: 'Mensaje',
    also: 'message sms conversation conversacion whatsapp',
  },
  bell: {
    d: 'M4 11V7a4 4 0 0 1 8 0v4l1.25 1.25H2.75Z M6.5 14h3',
    en: 'Bell',
    es: 'Campana',
    also: 'notification alert aviso notificacion',
  },
  card: {
    d: 'M1.75 3.75h12.5v8.5H1.75Z M1.75 6.5h12.5 M4 10h2.5',
    en: 'Card',
    es: 'Tarjeta',
    also: 'payment pago cobro',
  },
  coin: {
    d: 'M8 2.25a5.75 5.75 0 1 1 0 11.5 5.75 5.75 0 0 1 0-11.5Z M9.75 6c-.35-.6-1-.9-1.75-.9-1 0-1.75.55-1.75 1.35 0 1.9 3.6 1 3.6 3 0 .85-.8 1.4-1.85 1.4-.85 0-1.55-.35-1.9-1 M8 3.9v1.2 M8 10.85v1.25',
    en: 'Money',
    es: 'Dinero',
    also: 'price billing precio plata moneda',
  },
  cart: {
    d: 'M1.75 2.5h2l1.6 7.5h7l1.4-5.5H4.2 M6.25 12.1a.9.9 0 1 0 0 1.8.9.9 0 0 0 0-1.8Z M11.5 12.1a.9.9 0 1 0 0 1.8.9.9 0 0 0 0-1.8Z',
    en: 'Cart',
    es: 'Carrito',
    also: 'shop checkout compra tienda',
  },
  package: {
    d: 'M8 1.9 13.75 4.75v6.5L8 14.1l-5.75-2.85v-6.5Z M2.4 4.85 8 7.6l5.6-2.75 M8 7.6v6.4',
    en: 'Package',
    es: 'Paquete',
    also: 'order stock pedido inventario caja',
  },
  truck: {
    d: 'M1.5 3.75h8.25v7.5H1.5Z M9.75 6h3L14.5 8.5v2.75H9.75 M4.25 11a1.25 1.25 0 1 0 0 2.5 1.25 1.25 0 0 0 0-2.5Z M11.75 11a1.25 1.25 0 1 0 0 2.5 1.25 1.25 0 0 0 0-2.5Z',
    en: 'Truck',
    es: 'Camión',
    also: 'shipping delivery envio entrega',
  },
  home: {
    d: 'M2.25 7.5 8 2.5l5.75 5 M3.75 6.5v7h8.5v-7 M6.5 13.5v-3.75h3v3.75',
    en: 'House',
    es: 'Casa',
    also: 'home inicio',
  },
  pin: {
    d: 'M8 14.25S3.25 9.9 3.25 6.5a4.75 4.75 0 0 1 9.5 0c0 3.4-4.75 7.75-4.75 7.75Z M8 4.75a1.75 1.75 0 1 1 0 3.5 1.75 1.75 0 0 1 0-3.5Z',
    en: 'Place',
    es: 'Lugar',
    also: 'map location mapa direccion ubicacion',
  },
  camera: {
    d: 'M1.75 5h3l1.25-1.75h4L11.25 5h3v8H1.75Z M8 6.75a2.25 2.25 0 1 1 0 4.5 2.25 2.25 0 0 1 0-4.5Z',
    en: 'Camera',
    es: 'Cámara',
    also: 'photo image foto imagen',
  },
  search: {
    d: 'M7 2.5a4.5 4.5 0 1 1 0 9 4.5 4.5 0 0 1 0-9Z M10.25 10.25 13.75 13.75',
    en: 'Search',
    es: 'Lupa',
    also: 'find index buscar busqueda indice',
  },
  chart: {
    d: 'M2.5 2.5v11h11 M5.25 11V8 M8 11V5 M10.75 11V6.75',
    en: 'Chart',
    es: 'Gráfico',
    also: 'analytics report metrics metricas reporte estadistica',
  },
  upload: {
    d: 'M8 10.5V2.75 M4.75 6 8 2.75 11.25 6 M2.75 10v3.5h10.5V10',
    en: 'Upload',
    es: 'Subida',
    also: 'export send subir exportar enviar',
  },
  bolt: {
    d: 'M9 1.75 3.5 9.25h4.25L7 14.25l5.5-7.5H8.25Z',
    en: 'Bolt',
    es: 'Rayo',
    also: 'fast event trigger rapido evento disparador',
  },
  flag: {
    d: 'M3.5 14V2.5 M3.5 3h8.5l-1.75 3L12 9H3.5',
    en: 'Flag',
    es: 'Bandera',
    also: 'goal end meta fin',
  },
  star: {
    d: 'M8 1.9l1.85 3.85 4.15.55-3.05 2.9.8 4.15L8 11.3l-3.75 2.05.8-4.15L2 6.3l4.15-.55Z',
    en: 'Star',
    es: 'Estrella',
    also: 'favourite importante favorito',
  },
  check: {
    d: 'M8 2a6 6 0 1 1 0 12A6 6 0 0 1 8 2Z M5.25 8.25 7.1 10l3.65-3.75',
    en: 'Check',
    es: 'Visto bueno',
    also: 'done ok approve listo aprobado',
  },
  warning: {
    d: 'M8 2.25 14.25 13.25H1.75Z M8 6.25V9.5 M8 11.35v.05',
    en: 'Warning',
    es: 'Cuidado',
    also: 'alert error alerta riesgo',
  },
};

export const iconName = (icon: IconName): string => ICON_SET[icon][language()];

// Without accents or case, so «camion» finds «Camión».
const plain = (words: string) =>
  words
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

export function findIcons(said: string): IconName[] {
  const sought = plain(said.trim());
  const all = Object.keys(ICON_SET) as IconName[];
  if (!sought) return all;
  return all.filter((id) => {
    const { en, es, also } = ICON_SET[id];
    return plain(`${id} ${en} ${es} ${also}`).includes(sought);
  });
}
