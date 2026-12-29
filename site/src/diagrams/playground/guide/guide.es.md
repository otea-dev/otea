# Diagramas de Otea: guía para agentes

Un diagrama es un solo archivo JSON llamado `<nombre>.diagram.json`. Tú dices qué hay y qué se conecta con qué; el programa ubica las cajas y las dibuja, así que un archivo nuevo no lleva coordenadas. Entrega el archivo entero.

## Un ejemplo completo

```json
{
  "format": 1,
  "title": "Envío de un boletín",
  "zones": [{ "id": "propio", "label": "Nuestro sistema" }],
  "nodes": [
    { "id": "editor", "label": "Quien edita", "kind": "person" },
    { "id": "panel", "label": "Panel", "kind": "service", "zone": "propio" },
    { "id": "salida", "label": "Bandeja de salida", "kind": "queue", "zone": "propio" },
    { "id": "proveedor", "label": "Proveedor de correo", "kind": "external" }
  ],
  "edges": [
    { "id": "escribe", "from": "editor", "to": "panel", "label": "escribe" },
    { "id": "encola", "from": "panel", "to": "salida", "label": "publica", "style": "async" },
    { "id": "envia", "from": "salida", "to": "proveedor", "label": "envía" }
  ]
}
```

## Campos

- `format` es 1. `title` es opcional.
- `zones` (opcional) agrupan cajas: `id`, `label`; `parent` (el id de una zona) pone una dentro de otra; `color`.
- `nodes` son las cajas: `id`, `label`; opcionales `kind`, `zone` (el id de una zona), `status`, `description`, `files` (las rutas de las que trata), `shape`, `color`, `icon`.
- `edges` son las flechas: `id`, `from` y `to` (ids de cajas); opcionales `label`, `style` (`sync`; `async` se dibuja discontinua; `secret`), `color`, `line`.
- Un `id` son letras sin tilde, números y `_`, hasta 64, distinto de `end`, `class` y `style`, y no se repite.

## Listas cerradas

Usa solo estos nombres. `kind` ya le da a la caja su forma, color e icono: pon `shape`, `color` o `icon` solo si te lo piden.

- `kind`: client, person, phone, service, worker, schedule, store, queue, files, external, ai, security
- `shape`: rect, rounded, pill, diamond, ellipse, hexagon, drum, queue, document, note
- `color`: amber, copper, rose, plum, violet, teal, olive, slate, green, red (verde y rojo solo en un dibujo que no compara nada: junto a una versión anterior significan agregado y quitado; azul no: es el de la persona)
- `line`: solid, dashed, dotted
- `icon`: box, window, person, users, phone, service, sync, calendar, clock, database, queue, server, cloud, folder, file, external, link, globe, wifi, chip, terminal, code, gear, lock, key, shield, mail, chat, bell, card, coin, cart, package, truck, home, pin, camera, search, chart, upload, bolt, flag, star, check, warning

## Límites

256 KB, 200 cajas, 400 flechas, 50 zonas con hasta 6 niveles; etiquetas y título de 120 caracteres, `description` de 1000, `kind` y `status` de 40; 20 `files` de 300 caracteres por caja. Parte un diagrama grande en varios.

## Cambiar un diagrama

Parte del archivo que te dieron, nunca de uno en blanco.

- Cambia solo lo que te pidieron. Deja cada otra caja, flecha y campo como estaba, en el mismo orden.
- Conserva todos los `id`, también cuando cambia la etiqueta. El lugar donde la persona puso una caja y su aspecto se guardan por nombre de archivo e `id`: un `id` nuevo los pierde.
- Da ids nuevos solo a lo nuevo.
- Conserva el nombre del archivo y la línea `format`. Si el archivo tiene `positions`, `paths` o `routes`, déjalos como están y no agregues posición para una caja nueva.
- ¿Te dieron un flowchart de Mermaid? Edítalo igual y conserva cada línea que empieza con `%%`.

## Comprueba antes de entregar

- Es JSON válido, con `"format": 1` y al menos una caja.
- Cada `from`, `to`, `zone` y `parent` nombra un id que existe.
- Si trabajas con Otea: `otea attach <item> <nombre>.diagram.json` rechaza un archivo que no puede dibujar y dice por qué, y `otea show <item> --diagram all` lo lee de vuelta.
- Si no: la persona abre el archivo en la página de diagramas del sitio de Otea.
