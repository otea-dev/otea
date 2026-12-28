# Otea diagrams: guide for agents

A diagram is one JSON file named `<name>.diagram.json`. You say what there is and what connects to what; the program places the boxes and draws them, so a new file has no coordinates. Give the whole file.

## A whole example

```json
{
  "format": 1,
  "title": "Sending a newsletter",
  "zones": [{ "id": "us", "label": "Our system" }],
  "nodes": [
    { "id": "editor", "label": "Editor", "kind": "person" },
    { "id": "panel", "label": "Admin panel", "kind": "service", "zone": "us" },
    { "id": "outbox", "label": "Outbox", "kind": "queue", "zone": "us" },
    { "id": "sender", "label": "Mail provider", "kind": "external" }
  ],
  "edges": [
    { "id": "writes", "from": "editor", "to": "panel", "label": "writes" },
    { "id": "queues", "from": "panel", "to": "outbox", "label": "publishes", "style": "async" },
    { "id": "sends", "from": "outbox", "to": "sender", "label": "sends" }
  ]
}
```

## Fields

- `format` is 1. `title` is optional.
- `zones` (optional) group boxes: `id`, `label`; `parent` (a zone's id) puts one inside another; `color`.
- `nodes` are the boxes: `id`, `label`; optional `kind`, `zone` (a zone's id), `status`, `description`, `files` (the paths it is about), `shape`, `color`, `icon`.
- `edges` are the arrows: `id`, `from` and `to` (box ids); optional `label`, `style` (`sync`; `async` is drawn dashed; `secret`), `color`, `line`.
- An `id` is letters, digits and `_`, at most 64, not `end`, `class` or `style`, and no two are alike.

## Closed lists

Use only these names. `kind` already gives a box its shape, colour and icon: set `shape`, `color` or `icon` only when asked to.

- `kind`: client, person, phone, service, worker, schedule, store, queue, files, external, ai, security
- `shape`: rect, rounded, pill, diamond, ellipse, hexagon, drum, queue, document, note
- `color`: amber, copper, rose, plum, violet, teal, olive, slate, green, red (green and red only in a drawing that compares nothing: beside a previous version they mean added and removed; not blue: that is the person's)
- `line`: solid, dashed, dotted
- `icon`: box, window, person, users, phone, service, sync, calendar, clock, database, queue, server, cloud, folder, file, external, link, globe, wifi, chip, terminal, code, gear, lock, key, shield, mail, chat, bell, card, coin, cart, package, truck, home, pin, camera, search, chart, upload, bolt, flag, star, check, warning

## Limits

256 KB, 200 boxes, 400 arrows, 50 zones nested 6 deep; labels and title 120 characters, `description` 1000, `kind` and `status` 40; 20 `files` of 300 characters a box. Split a big diagram into several.

## Changing a diagram

Start from the file you were given, never from a blank one.

- Change only what was asked. Leave every other box, arrow and field as it was, in the same order.
- Keep every `id`, also when its label changes. Where the person put a box and how they dressed it are kept by file name and `id`: a new `id` loses them.
- Give new ids to new things only.
- Keep the file name and the `format` line. If the file has `positions`, `paths` or `routes`, leave them as they are, and add no position for a new box.
- Given a Mermaid flowchart instead? Edit it the same way and keep every line that starts with `%%`.

## Check before handing it over

- It is valid JSON with `"format": 1` and at least one box.
- Every `from`, `to`, `zone` and `parent` names an id that exists.
- If you work with Otea: `otea attach <item> <name>.diagram.json` refuses a file it cannot draw and says why, and `otea show <item> --diagram all` reads it back.
- If not: the person opens the file in the diagram page of Otea's site.
