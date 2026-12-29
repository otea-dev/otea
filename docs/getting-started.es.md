<!-- otea-es source=74ab0fb49a3d sections=6dd715,6461b3,ece6c4,090cd8,6cf16b,73144c,bd2de4,a72ee9,d32547,27fa64,1de8c6,79cc5a,cb0bc9,53eb61 -->
# Inicio rápido

**Otea es un tablero local donde tus agentes de IA te entregan su trabajo y tú les devuelves decisiones, sin mantener abiertas sus sesiones.**

Hablas con un solo agente, tu asistente: convierte lo que le pides en trabajo y mantiene ocupados a tus otros agentes.
Tú solo revisas y decides, en el escritorio o en el teléfono. Otea no tiene nube ni cuentas, y guarda sus datos en tu equipo; [lo que sí envía](security.md#qué-sale-del-equipo) es poco, y está listado.

Esta página mantiene los nombres que ves en la interfaz en español. Los detalles de cada parte están en la sección [Más información](#más-información).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/desk-talk-dark.png">
  <img src="images/desk-talk-light.png" alt="Asistente, la página de conversación del escritorio: una conversación corta con el asistente, cuya marca viva está junto al título. Cada pedido se volvió un cambio, que se muestra bajo la respuesta con quién trabaja en él, y la lista de Temas, en la columna de la derecha, nombra cada tema de la conversación y dice cómo va su trabajo (la captura está en inglés)">
</picture>

## Empieza en 2 minutos

Elige el camino que te sirva; los dos terminan en los mismos tres pasos de abajo.

**Con terminal.** Necesitas [Node.js](https://nodejs.org/) 22.18 o posterior.

```sh
npm i -g @otea/cli
cd /ruta/a/tu/proyecto     # normalmente un repositorio
otea start
```

`otea start` crea el proyecto y un primer tablero (**Cambios** en un repositorio de git, **Pendientes** en una carpeta sin git), deja el escritorio en marcha y lo abre en tu navegador. También imprime los tres pasos de abajo.

**Sin terminal.** Usa la app de escritorio: sin Node y sin npm.

1. **Descarga el instalador** de tu sistema desde la [última versión](https://github.com/otea-dev/otea/releases/latest) y ábrelo ([cómo pasar el aviso de «sin firmar»](#instalar)).
2. **Abre Otea y elige una carpeta**: la de tu proyecto, o una nueva y vacía. Un proyecto nuevo, sin tableros y sin asistente, se abre en **Asistente**, donde lo conectas (los pasos de abajo). Para elegir tú un tablero, ve a **Te toca** y haz clic en **Elegir un tablero** (**Pendientes** si no programas, **Cambios** para un repositorio), revísalo y **Publícalo**: un tablero empieza como borrador que nadie ve hasta que lo publicas. Los tableros siguientes están en el menú del engranaje, al pie de la barra lateral, en **Studio**.
3. **En macOS**, haz clic en el ícono de Otea en la barra de menús y elige **Instalar el comando otea**, para que tu agente pueda ejecutar `otea`. Windows y el `.deb` de Linux lo hacen al instalar.

**Después, igual para los dos:**

1. En el escritorio entra en **Asistente** (desde otra vista, **Conectar asistente** te lleva), elige tu agente de programación entre los que hay en este equipo (Claude Code, Codex, Antigravity, OpenCode, u otro que hable ACP con su comando) y haz clic en **Conectar**. Otea lo abre con tu propia cuenta y tu plan, como cuando lo abres en la terminal. Nada arranca antes de que hagas clic.
2. Escríbele. Lee el proyecto antes de su primera respuesta. En un proyecto sin tableros propios te pregunta cómo trabajas, una pregunta a la vez, y arma los tableros contigo; los publicas en **Studio**. Desde ahí pides las cosas en **Asistente** y decides en **Te toca**. Esta es la única incorporación.

**O a mano**, cuando tu agente no está en la lista o lo quieres en tu propia terminal: elige **Prefiero conectarlo a mano**, haz clic en **Copiar el texto** (en una terminal, `otea prompt --role assistant` imprime el mismo), abre una sesión nueva de tu agente **en esa misma carpeta del proyecto**, pega el texto y envíalo. Si pide permiso, concédele `otea`. En un proyecto nuevo, [Otea prepara la copia de cada agente e integra lo que apruebas](working-with-agents.md#cuando-otea-prepara-prueba-e-integra), así que para eso basta `otea`. Concede `git worktree add` y `git push` solo donde los agentes hacen ese trabajo ellos mismos (un proyecto que ya tenías, hasta que lo cambies en Configuración), en tableros que trabajan con ramas o suben código (**Cambios** y **Bugs** lo hacen), o el agente se detiene a mitad de camino, y déjalos fuera si [el git lo manejas tú](working-with-agents.md#si-el-git-lo-manejas-tú). De las dos maneras es el mismo asistente, y cambias entre ellas en **Configuración** ([cómo se conecta](working-with-agents.md#cómo-se-conecta-el-asistente)).

**Los tableros se amoldan a tu forma de trabajar, no al revés.** Las plantillas son un punto de partida. Cuéntale al asistente cómo trabajas y arma los tableros para eso: qué pasos hay, qué necesitas ver antes de aprobar, si usa ramas, quién hace los commits y los push, y qué no debe pasar nunca sin ti. Cuanto más detalle le des, más cerca queda el primer borrador. Nada se usa hasta que lo publicas, y puedes cambiar un tablero después. Para que el asistente diseñe el primero contigo, elige `3` (ningún tablero por ahora) cuando `otea start` pregunte; si ya tienes un tablero, pídele otro al asistente.

El asistente, los agentes de cada tablero y el refinador son sesiones de tu propio agente. Otea abre la del asistente, una vez que lo conectaste; el asistente lanza a los demás, tantos a la vez como permitas. Sin asistente, un agente puede trabajar solo: [`otea prompt`](working-with-agents.md#qué-pegar-en-el-chat-de-un-agente) imprime el texto para él.

## Para definir un proyecto

Otea sirve también para planificar, no solo para las tareas que ya tienes. Cuando lo que tienes es una idea, una dirección o un plan escrito en otro sitio (un documento, una página, una herramienta web), díselo a tu asistente: lee el plan si puede (un archivo, un enlace) y, si no, lo pegas tú. Luego propone un tablero para esa clase de trabajo, como **Ideas → Tareas** ([los tableros](boards.md)): un agente investiga, te pregunta lo que necesita, propone y dibuja, y tú lo **devuelves con comentarios** (lo que abre otra ronda) o lo **apruebas**; las tareas que salen van a un segundo tablero para que los agentes las hagan.

Un tablero es el recorrido que sigue cada pedido entre tú y tus agentes, y se puede cambiar. Puede haber varios, uno por cada clase de trabajo, y un tablero puede existir solo para definir un proyecto. Cuando un pedido no encaja en los tableros que tienes, pídele otro a tu asistente.

## Qué hace tu asistente y qué nunca hace

**Tus decisiones siguen siendo tuyas.** Solo tu toque aprueba, devuelve, descarta o responde, en el escritorio o en el teléfono.

Lo que hace el asistente:

- Convierte lo que le pides en Asistente en ítems de tus tableros (un pedido) o en una respuesta (una consulta), y te dice cuál de las dos hizo.
- Mantiene en marcha un agente por tablero que tenga trabajo y un refinador para tus Notas: los lanza cada uno con su texto, o te dice cuántas sesiones abrir cuando tu harness no puede lanzar agentes en segundo plano.
- Te avisa en Asistente cuando algo llega a tu revisión o se atasca, con un enlace, y responde «¿qué me espera?» con lo que cuenta Otea, nunca de memoria.
- Te ofrece una tarjeta de un toque cuando cambias de idea sobre algo que ya está en revisión: tu toque lo devuelve con tu nota.

Lo que nunca hace:

- Hacer un ítem él mismo, ni tomarlo, reclamarlo o entregarlo: ese es el trabajo de los agentes.
- Aprobar, devolver, descartar o responder por ti. Un agente puede transmitir tus palabras, y el escritorio las muestra como transmitidas, nunca como un acto tuyo; una decisión que integra código o cierra un ítem nunca se transmite. La historia registra como `human (ui)` solo tu toque.

## El escritorio y el teléfono

- **Asistente** es la conversación con tu asistente, cuya marca viva muestra si escucha, piensa o está ausente. **Temas** (una columna en una ventana ancha, una pestaña en una angosta) agrupa la conversación por asunto: lo que te espera, lo que está en curso y lo demás, cada uno con dónde quedó (se lee de sus ítems), cuándo se habló y cuántos mensajes tiene. Abre uno para leer solo sus mensajes, con la hora de cada uno, y para escribir en él; **#** o **Retomar un tema** en la caja escribe en uno antiguo, y un mensaje se cita desde su menú. Tu asistente ordena los turnos, y lo que muevas, renombres o unas queda como lo dejaste, con **Deshacer**. **Notas** guarda tus ideas sueltas (**Nuevo ítem › Nota rápida**, o **Panel › Nuevo ítem › Nota rápida** en un teléfono): el refinador convierte cada una en un ítem y te pregunta con botones lo que falte.
- **Te toca** es lo que te espera: preguntas, revisiones, tus propios pasos y lo que está en **Atasco**. **Revisar uno por uno**, al final, muestra las revisiones una tarjeta a la vez.
- **Pídele algo**, un botón en todas las páginas menos Asistente (**Ctrl+J**, **⌘J** en Mac), abre al asistente en un panel. Una etiqueta sobre su caja dice qué estás mirando y viaja con tu mensaje.
- **Buscar**, la primera fila de la barra lateral (**Ctrl+K**, **⌘K** en Mac; una lupa en el teléfono), encuentra cualquier ítem por su título, su id o una palabra, también los cerrados, y lo que se dijo al asistente.
- En un teléfono, la barra de abajo es **Te toca** · **Asistente** (la marca viva, abre la vista Asistente) · **Panel**.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/desk-your-turn-dark.png">
  <img src="images/desk-your-turn-light.png" alt="La página Te toca del escritorio en un proyecto de demostración: un ítem atascado, dos preguntas, un cambio por revisar, un error por clasificar y, al pie, el comienzo de lo que está en camino con los agentes (la captura está en inglés)">
</picture>

**Te toca**: lo que te espera, y en qué están los agentes.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/desk-review-dark.png">
  <img src="images/desk-review-light.png" alt="Un cambio en revisión en el escritorio: el diff del agente y sus capturas de antes y después, lado a lado (la captura está en inglés)">
</picture>

Un cambio en revisión, con la evidencia que pedía su paso: el diff y capturas de antes y después.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/phone-review-dark.png">
  <img src="images/phone-review-light.png" alt="El mismo cambio en un teléfono: la nota de entrega del agente y sus capturas, con Devolver y Aprobar (la captura está en inglés)" width="300">
</picture>

El mismo cambio en un teléfono, con la nota del agente y tus dos movimientos.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/demo-agent-loop-dark.gif">
  <img src="images/demo-agent-loop-light.gif" alt="La página de un cambio en el escritorio: el agente marca la lista (rama, diff, capturas), la ruta pasa de su carril al tuyo y la entrega queda esperando a la persona, con Revisar la entrega. Leyenda en inglés: The agent does the steps. You only review.">
</picture>

**El agente hace los pasos; tú solo revisas.** Tilda la lista que pide el tablero, la ruta pasa de su carril al tuyo y a ti solo te queda aprobar. La entrega vive en el ítem, no en la sesión: la evidencia, el historial y el siguiente paso se guardan con él, así que un agente puede entregarlo y su sesión puede cerrarse.

## Tu teléfono y los avisos

**Configuración › Teléfono** tiene tres opciones, y puedes cambiar cuando quieras: solo este equipo (la predeterminada), tu teléfono en la misma red Wi-Fi de casa (HTTP simple), o desde cualquier lugar con Tailscale (HTTPS en tu propia red; su plan Personal es gratis para uso no comercial). **Emparejar un teléfono** muestra un código QR y un código que sirve una vez, durante 10 minutos. Sin conexión, la app instalada en el teléfono es de solo lectura salvo **Nuevo**: una captura espera en una cola del teléfono y se envía cuando vuelve la conexión.

Los avisos no necesitan configuración en la app de escritorio, que usa los del sistema y muestra lo que te espera en el área de notificaciones o la barra de menús. Un teléfono los recibe como Web Push, que los navegadores solo dan a páginas HTTPS: eso significa Tailscale. Actívalos en **Preferencias › Avisos**; incluyen las respuestas de tu asistente y un aviso de que se desconectó con mensajes esperando. [Varios proyectos y un teléfono](phone.md) tiene los pasos.

## Qué frena Otea y qué no puede frenar

Otea frena a un agente que hace mal uso de sus propias interfaces, la línea de comandos y MCP: sujeta a cada agente a su rol, une un nombre a la sesión que lo declaró, mantiene quietos el pedido y los campos de un ítem mientras espera tu revisión, y rechaza una aprobación que no venga de tu toque.

No puede frenar un proceso que corre como tú en este equipo: uno puede leer `~/.otea/ui-token`, editar `otea.db` directamente o saltarse los hooks de git. Guarda para ti los enlaces de inicio de sesión y, si quieres un límite firme, corre los agentes en un entorno aislado o con otra cuenta. [Qué frena Otea, y qué no puede frenar](working-with-agents.md#qué-frena-otea-y-qué-no-puede-frenar) y [Seguridad y datos](security.md) lo explican.

## Instalar

La **app de escritorio** y el **comando `otea` desde npm** son el mismo Otea, con los mismos tableros, el mismo teléfono y los mismos agentes. **Windows**: la app de escritorio (un clic, se actualiza sola y deja `otea` en tu terminal). **macOS**: la app de escritorio, para tener su propia ventana y avisos (cada versión nueva la descargas tú), o npm si ya usas Node. **Linux**: el `.deb` en Debian o Ubuntu, el AppImage en otras distribuciones, o npm.

<details>
<summary><strong>Qué te da cada una</strong> (una tabla, si quieres comparar)</summary>

| | App de escritorio | npm (`npm i -g @otea/cli`) |
| --- | --- | --- |
| Cómo abres Otea | Su propia ventana, desde el ícono de la app | Una pestaña del navegador, después de `otea serve` en una terminal |
| Ícono en el área de notificaciones o la barra de menús | ✅ Muestra lo que te espera; al cerrar la ventana sigue corriendo | ❌ |
| Número en la barra de tareas o el Dock | ✅ Windows y macOS · ❌ Linux | ❌ |
| Avisos en este equipo | ✅ Los del sistema | Los del navegador, solo mientras haya una pestaña de Otea abierta (se activan en Preferencias) |
| Actualizaciones | ✅ Windows · ✅ Linux (el `.deb` te pide tu contraseña) · macOS: te avisa y la descargas tú | El escritorio te avisa y te da el comando (`npm i -g @otea/cli`) |
| `otea` en tu terminal | ✅ Windows y `.deb` · macOS: un clic en la barra de menús · ❌ AppImage | ✅ |
| Necesita Node.js | ❌ Trae el suyo | ✅ Node.js 22.18 o posterior |

</details>

**La app de escritorio.** Descarga desde la [última versión](https://github.com/otea-dev/otea/releases/latest): `Otea-Setup-<versión>.exe` (Windows), `Otea-<versión>-mac.dmg` (macOS, Apple silicon e Intel), `Otea-<versión>-amd64.deb` (Debian, Ubuntu) u `Otea-x86_64.AppImage` (cualquier otro Linux). Los instaladores todavía no están firmados, así que tu sistema te avisa la primera vez:

- **Windows.** Tu navegador puede avisarte de la descarga: en **Edge** haz clic en la flecha junto a **Eliminar** y luego en **Conservar** (después, **Mostrar más** y **Conservar de todos modos**); en **Chrome** abre el menú de la descarga y elige **Conservar**. Abre el `.exe`; si una ventana azul dice «Windows protegió su PC», haz clic en **Más información** y luego en **Ejecutar de todos modos**. Se instala solo para ti, sin administrador. Si una instalación o una actualización se corta (se apaga el equipo, se termina el instalador) y Otea no abre o ya no está, descarga el instalador de la última versión y ejecútalo de nuevo: instala sobre lo que quedó, y tus proyectos y ajustes se conservan.
- **macOS.** Abre el `.dmg`, arrastra Otea a Aplicaciones y ábrelo. Cuando macOS diga que no puede comprobarlo, haz clic en **Listo**, abre **Configuración del Sistema › Privacidad y seguridad** y haz clic en **Abrir igualmente** junto al mensaje sobre Otea. Para tener `otea` en tu terminal, haz clic en el ícono de Otea en la barra de menús y elige **Instalar el comando otea**.
- **Linux.** `.deb`: `sudo apt install ./Otea-*.deb` (Otea en el menú de aplicaciones y `otea` en tu terminal). AppImage: `chmod +x Otea-x86_64.AppImage && ./Otea-x86_64.AppImage`. Un AppImage corre desde una carpeta temporal que cambia en cada inicio, así que un anclado hecho desde la ventana abierta se pierde: la primera vez, Otea ofrece agregarse al menú de aplicaciones (un lanzador, `~/.local/share/applications/otea.desktop`, que apunta al archivo real; nunca se escribe sin tu sí, nunca sobre un lanzador que no es de Otea, y **Preferencias › Ventana** lo quita otra vez). Cuando el AppImage se actualiza solo, el nuevo ocupa el lugar del archivo, con el mismo nombre. Uno descargado con la versión en el nombre (`Otea-<versión>-x86_64.AppImage`) pasa a llamarse `Otea-x86_64.AppImage` en su próxima actualización, una sola vez: el lanzador lo sigue, y un acceso directo o un anclado que hayas hecho tú con el nombre anterior hay que hacerlo de nuevo. Si mueves o borras tú el archivo, el lanzador deja de funcionar hasta que abras Otea desde su lugar nuevo; entonces apunta ahí, pero solo cuando el archivo que nombraba ya no está (otra copia que siga ahí nunca se lo lleva).

En la app, Ctrl (Cmd en Mac) con + y − o con la rueda acerca o aleja la ventana del 50% al 300%, y Ctrl 0 vuelve al 100%; **Preferencias › Ventana** lo muestra y lo recuerda para todas las ventanas.

Cada versión trae un `SHA256SUMS.txt`: compáralo con `Get-FileHash .\Otea-Setup-*.exe` (PowerShell en Windows), `shasum -a 256 Otea-*-mac.dmg` (macOS) o `sha256sum -c --ignore-missing SHA256SUMS.txt` (Linux).

**El comando `otea`.** Node.js 22.18 o posterior (se recomienda Node 24), luego `npm i -g @otea/cli` y `otea --version`. Si falla con un error de permisos (EACCES), no uses `sudo`: instala en una carpeta tuya, `npm i -g --prefix "$HOME/.otea-npm" @otea/cli`, y agrega su subcarpeta `bin` al `PATH` (en Windows, la carpeta misma: `npm i -g --prefix "$HOME\.otea-npm" @otea/cli`; para actualizar y quitar usa el mismo `--prefix`). En Windows, la terminal de un agente que no sea Git Bash puede no encontrar `otea` o rechazar `otea.ps1`: ejecuta `otea.cmd`, o permite scripts una vez con `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`. En Git Bash, define `MSYS_NO_PATHCONV=1` para un comando cuyo argumento empiece con `/`.

**Desde el código**, para trabajar en Otea o ejecutar lo que aún no se publicó (Git y Node.js 22.18 o posterior): `git clone https://github.com/otea-dev/otea.git` y, dentro, `npm ci`, `npm run build:ui` y `npm link`. Para armar la app de escritorio, mira [`desktop/README.md`](https://github.com/otea-dev/otea/blob/main/desktop/README.md) (en inglés).

## Conecta tu agente por MCP

Un agente también puede trabajar con Otea como herramientas MCP, en lugar de la línea de comandos (el asistente igualmente necesita una terminal). Ejecuta `otea connect` en el proyecto: agrega un bloque corto a `AGENTS.md` e imprime el `command`, los `args` y, si lo hay, el `env` exactos del servidor que se agrega a la configuración propia de tu harness, solo para este proyecto. Cópialos tal como se imprimen: la app de escritorio, Windows y un checkout imprimen cada uno una forma distinta. [MCP](mcp.md) dice dónde guardan esa configuración Cursor, VS Code, Antigravity, OpenCode, Codex y Gemini CLI, y `otea connect --check` dice si se oyó al agente.

## Comandos de cada día

| Tú ejecutas | Qué hace |
| --- | --- |
| `otea start` | los primeros minutos en un comando: el proyecto, un primer tablero, el escritorio en segundo plano y los pasos hacia tu asistente; si lo repites, informa lo que ya existe |
| `otea init` | crea el proyecto de esta carpeta |
| `otea serve` | abre el escritorio en tu navegador |
| `otea prompt` | imprime el texto para pegar en el chat de un agente; `otea prompt --role assistant`, el de la sesión con la que hablas en Asistente (sin tableros propios, el texto también le pide armarlos contigo) |
| `otea pending` | lo que te espera, contado como lo cuenta el escritorio |
| `otea connect` | agrega el bloque de `AGENTS.md` e imprime el servidor MCP para la configuración de un agente |
| `otea board add <nombre> --template <clave>` | agrega un tablero desde una plantilla, publicado de inmediato |
| `otea projects lang en\|es` | cambia el idioma de los tableros y textos del proyecto |
| `otea devices list` | lista los teléfonos emparejados; `otea devices revoke <id>` desempareja uno |
| `otea hook install --git` | en un repositorio: un hook de pre-push que revisa cada push contra los tableros |
| `otea uninstall --dry-run` | lista lo que tocaría quitar Otea de tus repositorios y de este equipo |

| Los agentes ejecutan | Qué hace |
| --- | --- |
| `otea next` | dice qué ítem tomar ahora y qué pide su paso |
| `otea claim <id>` | reserva el ítem para este paso, para que ningún otro agente lo escriba |
| `otea handoff <id>` | entrega el paso; se rechaza hasta que lleve lo que el paso pide |
| `otea search "<words>"` | encuentra lo que se dijo o decidió antes, en los ítems (título, campos, todo el hilo) y, solo para tu asistente, en tu conversación con él; `--all-projects` suma los ítems de todos los demás proyectos de este equipo, leídos sin abrirlos. Los agentes lo ejecutan antes de volver a preguntarte |
| `otea wait --turn agent --unclaimed` | espera hasta que haya trabajo; luego otra vez `otea next` |
| `otea wait --assistant` | el asistente escucha tus mensajes, tus notas y lo que llega a tu revisión, y lo que devuelve trae tus mensajes completos; con `otea say` te responde |
| `otea notes take --next --wait` | el refinador toma la siguiente nota de tus Notas (`otea notes` las lista, `otea create --from-note` archiva una como ítem y `otea notes close` cierra una que no necesita ítem) |
| `otea run -- <command>` | ejecuta un comando pesado cuando el equipo tiene lugar; con los [turnos para tareas pesadas](turns.md) apagados, solo lo ejecuta |

`otea help` lista todos los comandos, y `otea <comando> --help` sus opciones; los [documentos](#más-información) explican cada parte.

## Qué escribe Otea en tu repo

| Qué | Lo escribe | Lo quita |
| --- | --- | --- |
| Un bloque en `AGENTS.md`, entre `<!-- otea:begin -->` y `<!-- otea:end -->`, que apunta a `otea board` | `otea connect`, `otea init --agents-md` | `otea uninstall` |
| El hook `pre-push` (en `.git/hooks`, o donde apunte `core.hooksPath`), marcado `# otea-hook` | `otea hook install --git` | `otea uninstall`, o `otea hook remove --git` |
| `.otea/` en el repo y una línea `.otea/` en `.git/info/exclude` | `otea init --local` | `otea uninstall --purge-data` borra `.otea/`; la línea de `.git/info/exclude` se queda (está dentro de `.git`, nunca se sube) |
| `.otea/worktrees/<id del ítem>` y `.otea/tmp/<id del ítem>/` | un agente de un tablero de código: su propio worktree de git y los archivos de trabajo que borra al entregar | `git worktree remove`; `otea uninstall --purge-data` borra `.otea/` |

`otea init` con el almacenamiento por omisión y la app de escritorio no escriben nada en el repo. Otea no escribe configuración de ningún harness: si agregaste su servidor MCP a la configuración de un agente, quítalo allí. [Proyectos](projects.md#archivos-que-otea-escribe-en-el-repositorio) tiene el detalle.

## Actualizar y quitar

**Actualizar.** `npm i -g @otea/cli` otra vez (`otea --version` dice la versión que ejecutas; `otea version` dice además desde dónde corre y si el `otea` de tu `PATH` es otra instalación: una más vieja primero en el `PATH` se detiene ante una base de datos que hizo un Otea más nuevo, y desde esta versión su error nombra las dos instalaciones. Una versión ya publicada no puede decirlo: ahí `where otea` (Windows) o `which -a otea` lista las instalaciones). El servidor en segundo plano sigue con la versión vieja hasta que lo reinicies: `otea serve stop` y luego `otea serve start`. La app de escritorio se actualiza sola en Windows y Linux (`.deb`); en macOS descargas cada versión. Cuando la app se actualizó, también lleva a la versión de la app un `otea` más viejo instalado con `npm i -g @otea/cli` (solo eso, nunca al revés; [el escritorio](desk.md) dice cómo, y tiene un interruptor para apagarlo). Tus proyectos, tableros e historial viven en la carpeta de Otea (`~/.otea`, o `$OTEA_HOME`), y actualizar no los toca. Una vez al día, en una terminal, `otea` pregunta al registro de npm si hay una versión nueva y, si la hay, imprime una línea; `OTEA_NO_UPDATE_CHECK=1` lo apaga ([cuándo nunca pregunta](security.md#qué-sale-del-equipo)).

**Quitar.** `otea uninstall --dry-run` lista cada repositorio y archivo que tocaría y no cambia nada; `otea uninstall` saca el hook y el bloque de `AGENTS.md` de Otea de cada repositorio y detiene el servidor en segundo plano, sin tocar tus datos. `--purge-data` borra además la carpeta de Otea y el `.otea/` del repo (todos los proyectos, tableros e ítems, sin vuelta atrás) después de que escribas `yes`. Borrar los datos lo ejecutas tú: a un agente o a una tarea programada se le niega, también con `--yes`. Luego quita el comando: `npm uninstall -g @otea/cli`, Configuración > Aplicaciones en Windows, arrastra Otea fuera de Aplicaciones en macOS, `sudo apt remove otea-desktop` en Linux. [Quitar Otea](security.md#quitar-otea) dice qué quita, línea por línea.

## Por qué Otea, y cuándo no

Un gestor de tareas o un `TODO.md` guarda qué hay que hacer. Otea guarda también cómo, y lo comprueba:

- **El tablero es el procedimiento.** El agente lee las instrucciones de cada paso en el tablero (`otea next`), no en un texto que repites en cada sesión.
- **Cada entrega trae su evidencia.** El diff, las capturas, el resultado de las pruebas o la grabación vienen con el ítem, y los revisas ahí.
- **Una puerta controla lo que un agente puede subir.** El hook de pre-push revisa cada push que pasa por él: una rama solo mientras el paso de su ítem lo permite, y una rama base que el tablero protege solo después de que apruebes. Un push que se salta el hook no se revisa ([qué frena Otea y qué no puede frenar](working-with-agents.md#qué-frena-otea-y-qué-no-puede-frenar)).
- **Local primero y neutral con el harness.** Los datos se quedan en tu proyecto (sin nube y sin cuentas), y cualquier agente con terminal puede usarlo. Cada cambio es un evento que solo se agrega, con quién lo hizo y por qué canal.

Cuándo no usarlo: trabajas en vivo con un solo agente y nunca te alejas (el chat ya es la entrega); necesitas sincronización en la nube o cuentas; necesitas un instalador firmado.

> Del verbo *otear*: mirar desde lo alto lo que pasa y lo que viene.

## Más información

Las demás páginas están en español, salvo *Desarrollo* y la definición del producto, que solo existen en inglés:

- [Trabajar con agentes](working-with-agents.md): el asistente, los agentes de cada tablero y el refinador, los comandos que ejecutan los agentes, las reservas, la entrega de decisiones, la espera y los eventos, los perfiles, qué pegar en el chat de un agente y qué debe permitir tu harness.
- [MCP](mcp.md): trabajar desde un cliente MCP, `otea connect`, las herramientas y dónde guarda cada harness su configuración.
- [El escritorio](desk.md): `otea serve`, la interfaz web, lo que solo hace el escritorio y su API.
- [Varios proyectos y un teléfono](phone.md): un servidor para todos los proyectos, el teléfono en la red local o por Tailscale, y los avisos.
- [Dictado](dictation.md): hablar en lugar de escribir en el escritorio o el teléfono, los modelos y dónde se ejecuta cada uno.
- [Turnos para tareas pesadas](turns.md): una sola cola para todo el equipo, para que los proyectos no se lo disputen; lo que está en uso y `otea run`.
- [Enviar comentarios](reports.md): para personas invitadas, lo que falla o lo que te gustaría, con una imagen que marcas, y exactamente qué se envía.
- [Proyectos](projects.md): dónde vive un proyecto, los archivos que Otea escribe en el repo, cómo conectar varios repositorios y cómo mover un proyecto local al almacenamiento común.
- [Tableros](boards.md): plantillas, la Matriz, tableros que se dividen en otros, un agente que redacta un tablero, archivar, y los movimientos y puertas de git de los agentes.
- [Evidencia](evidence.md): adjuntar archivos como prueba y cómo los dibuja la página del ítem.
- [Relaciones](relations.md): ítems principales y subítems, bloqueos y los demás vínculos entre ítems.
- [Seguridad y datos](security.md): dónde guarda Otea sus datos, qué escucha y dónde, qué sale del equipo, qué escribe en tus repositorios y cómo quitarlo.
- [Desarrollo](development.md): pruebas, `npm run dev:ui` y el presupuesto de tokens.
- [Definición del producto](otea-product-definition.md): el borrador de diseño original (v1), cuyas palabras son más antiguas que las del escritorio.
