<!-- otea-es source=a03554cc9141 sections=a03554 -->
# Relaciones entre ítems

Los ítems se enlazan entre sí con una relación tipada: `parent`, `blocks`, `duplicates`, `implements` y `relates`. Una colección es un tablero: un árbol de enlaces `parent` vive dentro de él, y los demás tipos enlazan ítems entre las colecciones del proyecto.

```sh
# después de otea init --template ideas: Ideas e Implementación
otea create --collection Implementación --title "Create wolf" --field "Qué hay que hacer=A wolf for the forest"
otea create --collection Implementación --title "Body" --field "Qué hay que hacer=Mesh and rig" --parent TAR-1
otea create --collection Implementación --title "Movement" --field "Qué hay que hacer=Walk, trot, run" --parent TAR-1
otea link TAR-2 blocks TAR-3                # el cuerpo antes que el movimiento
otea create --collection Implementación --title "Wolf" --field "Qué hay que hacer=A wolf"
otea link TAR-4 duplicates TAR-1            # TAR-4 es una copia de TAR-1
otea create --collection Ideas --title "Forest fauna" --field "La idea=Animals that live in the forest"
otea link TAR-1 implements IDE-1            # el trabajo de un tablero entrega un ítem de otro
otea create --collection Implementación --title "Pack" --field "Qué hay que hacer=Wolves together"
otea link TAR-5 parent TAR-4                # TAR-4 pasa a ser el ítem principal de TAR-5
otea link IDE-1 parent TAR-1                # rechazado, código de salida 16: un ítem principal vive en el tablero de su subítem
otea unlink TAR-2 blocks TAR-3
otea list --parent TAR-1                    # los subítems de TAR-1
otea show TAR-1                             # resumen de subítems y relaciones por tipo
```

Lo que espera a otro ítem lo dice con `blocks`, y un paso que espera a sus bloqueadores (**Algo que esperar** en Studio, `"waits": ["blockers"]` en `board.json`) no se entrega ni se aprueba mientras alguno esté abierto. Implementación, el tablero de tareas de `otea init --template ideas`, los espera en Hacer:

```sh
otea create --collection Implementación --title "Login page" --field "Qué hay que hacer=The login form" --field "Terminado cuando=It signs in" --field "Tamaño=S"
otea create --collection Implementación --title "Auth endpoint" --field "Qué hay que hacer=POST /login" --field "Terminado cuando=It answers a token" --field "Tamaño=S"
otea link TAR-7 blocks TAR-6                # la página de login espera al endpoint de autenticación
otea handoff TAR-6                          # en Hacer: rechazado mientras TAR-7 esté abierto (código de salida 4, blockers_open, una vez que sus entregables están)
otea show TAR-6                             # su Handoff nombra a TAR-7, su tablero y su paso, como lo que todavía lo bloquea
```

- `otea link <id> <kind> <other>` se lee como una oración para `blocks`, `duplicates`, `implements` y `relates`; `<id> parent <other>` hace de `<other>` el ítem principal de `<id>` (la CLI llama `parent` a esta relación; en la interfaz web es un ítem principal y sus subítems). `otea create --parent <id>` crea el ítem como subítem en la misma escritura. `otea unlink` acepta el enlace nombrado del mismo modo (`relates` en cualquier sentido).
- Cada par se enlaza una vez por tipo; un ítem tiene como máximo un ítem principal, en su propia colección; `parent` y `blocks` nunca forman un ciclo. Rechazos: un enlace consigo mismo, un segundo ítem principal, un ítem principal en otra colección o un ciclo terminan con el código de salida 16 (`self_relation`, `parent_exists`, `parent_across_boards`, `relation_cycle`; en el mensaje, la ruta del ciclo o, para el ítem principal de otra colección, los enlaces `blocks` e `implements` que se pueden usar en su lugar); un ítem que no existe termina con el código de salida 3 (`not_found`); un enlace repetido termina con el código de salida 5 (`already_exists`); un tipo desconocido termina con el código de salida 2 (`invalid_relation`); un subítem abierto bajo un ítem principal cerrado termina con el código de salida 4 (`item_closed`). La CLI, la API y MCP rechazan igual.
- Un `parent` entre colecciones enlazado antes de la regla se conserva y se lee como antes. `otea validate` avisa de cada uno y nombra una salida, como convertir el enlace en `blocks` o `implements`. Nada se migra por ti.
- Enlazar no cambia los campos ni el estado de ningún ítem, así que no lo atan las reservas y funciona en ítems cerrados. Cada enlace y cada desenlace se registra en la línea de tiempo de ambos ítems (`relation_added`, `relation_removed`), con quién lo hizo y por qué canal.
- `otea show` imprime, para un ítem principal, `Children: n of m closed (d done, x discarded)`, y luego las relaciones agrupadas por tipo, con el estado y el turno del otro ítem. `--json`, `otea list --json` y la API llevan `relations` (y `children` para un ítem principal) en los ítems que las tienen.
- Un paso espera lo que dice su tablero: sus bloqueadores (`"waits": ["blockers"]`), todo ítem que hace `blocks` a este, en cualquier tablero, rechazado con el código de salida 4 (`blockers_open`); o sus partes (`"waits": ["parts"]`), los ítems en que se divide en otro tablero (mira [Plantillas que crean varios tableros](boards.md#plantillas-que-crean-varios-tableros)), rechazado con el código de salida 4 (`children_open`). Cada rechazo nombra lo que sigue abierto, y la aprobación se comprueba de nuevo, así que una parte reabierta durante la revisión la detiene. Una parte o un bloqueador que está Hecho pero cuya rama protegida aún no se integró (sin `otea merged`, en un tablero sin paso de integración) todavía lo retiene, de modo que se integran en orden: `otea next`, y `otea wait` cuando despierta por el ítem, dicen que integres primero esas partes y nombran cada una. `otea merged <id> --pr <url>` le pregunta primero a gh por el PR: rechaza un PR que no está integrado, o que integra otra rama, y registra la marca tal como se dio cuando gh no puede saberlo. Nada mueve nunca un ítem por sus partes o sus bloqueadores, y el `Next:` de `otea show` dice qué espera todavía el traspaso. Mientras un paso espera partes o bloqueadores que aún están en trabajo, no es trabajo de un agente: `otea next` no lo ofrece y `otea wait --unclaimed` no despierta por él. Uno que espera solo a que partes Hechas se integren sí lo es.
- El servidor MCP ofrece `link` y `unlink` como herramientas. En la interfaz web las relaciones se muestran en el costado del detalle y los subítems de un ítem principal en su cuerpo; un navegador con sesión iniciada agrega y quita enlaces ahí (`POST /api/items/:id/link` y `/unlink`, `{kind, other}`, bajo las mismas comprobaciones que los movimientos) y crea subítems con **+ subítem**. En la lista, un ítem principal muestra cuántos subítems siguen abiertos, y los subítems de la misma sección quedan bajo su ítem principal, plegables. Con dos colecciones o más, la barra lateral encabeza con **Todo el trabajo**: un árbol entre colecciones, donde un ítem queda bajo su ítem principal (de la misma colección) y bajo lo que bloquea o implementa, con `relates` contado en la fila; el detalle de un ítem lista sus enlaces a otras colecciones bajo **En otros tableros**.
