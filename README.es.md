<h1 align="center">
<picture>
<source media="(prefers-color-scheme: dark)" srcset="docs/images/otea-logo-dark.svg">
<img src="docs/images/otea-logo-light.svg" alt="Otea · inicio rápido" width="116" height="161">
</picture><ruby><rp>Otea · inicio rápido</rp></ruby>
<br>
<a href="https://www.npmjs.com/package/@otea/cli"><img src="https://img.shields.io/npm/v/@otea/cli?label=npm&color=2d54d3" alt="versión en npm"></a>
<a href="https://github.com/otea-dev/otea/releases/latest"><img src="https://img.shields.io/github/v/release/otea-dev/otea?label=descargar&color=2d54d3" alt="Última versión"></a>
<a href="https://github.com/otea-dev/otea/actions/workflows/ci.yml"><img src="https://github.com/otea-dev/otea/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI"></a>
<a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0-blue" alt="Licencia: AGPL-3.0"></a>
<a href="https://nodejs.org/"><img src="https://img.shields.io/badge/node-%3E%3D22.18-339933" alt="Node &gt;=22.18"></a>
</h1>

**Otea es un tablero local donde tus agentes de IA te entregan su trabajo y tú les devuelves decisiones, sin mantener abiertas sus sesiones.**

Hablas con un solo agente, tu asistente: convierte lo que le pides en trabajo y mantiene ocupados a tus otros agentes.
Tú solo revisas y decides, en el escritorio o en el teléfono, y nada sale de tu computadora.

Esta es la versión en español del [README en inglés](README.md), con las mismas secciones, y mantiene los nombres que ves en la interfaz en español. Los detalles de cada parte están en la sección [Más información](#más-información), en inglés.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/desk-talk-dark.png">
  <img src="docs/images/desk-talk-light.png" alt="Hablar, la primera página del escritorio: una conversación corta con el asistente, cuya marca viva está junto al título. Un pedido se volvió un cambio que espera tu revisión, una pregunta trae opciones para tocar, y Historial y Notas están en la columna de la derecha (la captura está en inglés)">
</picture>

## Empieza en 2 minutos

Elige el camino que te sirva; los dos terminan en los mismos tres pasos de abajo.

**Con terminal.** Necesitas [Node.js](https://nodejs.org/) 22.18 o posterior.

```sh
npm i -g @otea/cli
cd /ruta/a/tu/proyecto     # normalmente un repositorio
otea start
```

`otea start` crea el proyecto y un primer tablero (**Cambios** en un repositorio de git, **Pendientes** en una carpeta sin git), deja el escritorio andando y lo abre en tu navegador. También imprime los tres pasos de abajo.

**Sin terminal.** Usa la app de escritorio: sin Node y sin npm.

1. **Descarga el instalador** de tu sistema desde la [última versión](https://github.com/otea-dev/otea/releases/latest) y ábrelo ([cómo pasar el aviso de «sin firmar»](#instalar)).
2. **Abre Otea y elige una carpeta**: la de tu proyecto, o una nueva y vacía. Un proyecto vacío se abre en **Te toca**: haz clic en **Elegir un tablero** (**Pendientes** si no programas, **Cambios** para un repositorio), revísalo y **Publícalo**: un tablero empieza como borrador que nadie ve hasta que lo publicas. Los tableros siguientes están en el menú del engranaje, al pie de la barra lateral, en **Studio**.
3. **En macOS**, haz clic en el ícono de Otea en la barra de menús y elige **Instalar el comando otea**, para que tu agente pueda ejecutar `otea`. Windows y el `.deb` de Linux lo hacen al instalar.

**Después, igual para los dos:**

1. En el escritorio entra en **Hablar** y haz clic en **Copiar el texto del asistente** (en una terminal, `otea prompt --role assistant` imprime el mismo texto).
2. Abre una sesión nueva de tu agente de programación (Claude Code, OpenCode, Codex o cualquier otro con terminal) **en esa misma carpeta del proyecto**, pega el texto y envíalo. Si el agente pide permiso para `otea` (y, en un repositorio de git, para `git worktree add` y `git push`), concédelo: si no, se detiene a mitad de camino.
3. Espera 1-2 minutos: el asistente se configura y lee el proyecto antes de responder. Desde ahí pides las cosas en **Hablar** y decides en **Te toca**.

Otea no arranca un agente por ti: el asistente, los agentes de cada tablero y el refinador son sesiones de tu propio agente. Sin asistente, un agente puede trabajar solo: [`otea prompt`](docs/working-with-agents.md#what-to-paste-into-an-agents-chat) imprime el texto para él.

## Qué hace tu asistente y qué nunca hace

**Tus decisiones siguen siendo tuyas.** Solo tu toque aprueba, devuelve, descarta o responde, en el escritorio o en el teléfono.

Lo que hace el asistente:

- Convierte lo que le pides en Hablar en ítems de tus tableros (un pedido) o en una respuesta (una consulta), y te dice cuál de las dos hizo.
- Mantiene en marcha un agente por tablero que tenga trabajo y un refinador para tus Notas: los lanza cada uno con su texto, o te dice cuántas sesiones abrir cuando tu harness no puede lanzar agentes en segundo plano.
- Te avisa en Hablar cuando algo llega a tu revisión o se atasca, con un enlace, y responde «¿qué me espera?» con lo que cuenta Otea, nunca de memoria.
- Te ofrece una tarjeta de un toque cuando cambias de idea sobre algo que ya está en revisión: tu toque lo devuelve con tu nota.

Lo que nunca hace:

- Hacer un ítem él mismo, ni tomarlo, reclamarlo o entregarlo: ese es el trabajo de los agentes.
- Aprobar, devolver, descartar o responder por ti. Un agente puede transmitir tus palabras, y el escritorio las muestra como transmitidas, nunca como un acto tuyo; una decisión que integra código o cierra un ítem nunca se transmite. La historia registra como `human (ui)` solo tu toque.

## El escritorio y el teléfono

- **Hablar** es la conversación con tu asistente, cuya marca viva muestra si escucha, piensa o está ausente. **Historial** (una columna en una ventana ancha, una pestaña en una angosta) lista lo que salió de Hablar: una tarjeta por pedido y por consulta. **Notas** guarda tus ideas sueltas (**Nuevo ítem › Nota rápida**, o **Panel › Nuevo ítem › Nota rápida** en un teléfono): el refinador convierte cada una en un ítem y te pregunta con botones lo que falte.
- **Te toca** es lo que te espera: preguntas, revisiones, tus propios pasos y lo que está en **Atasco**. **Revisar de a uno**, al final, muestra las revisiones una tarjeta a la vez.
- **Pídele algo**, un botón en todas las páginas menos Hablar (**Ctrl+J**, **⌘J** en Mac), abre al asistente en un panel. Una etiqueta sobre su caja dice qué estás mirando y viaja con tu mensaje.
- En un teléfono, la barra de abajo es **Te toca** · **Asistente** (la marca viva, abre Hablar) · **Panel**.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/desk-your-turn-dark.png">
  <img src="docs/images/desk-your-turn-light.png" alt="La página Te toca del escritorio en un proyecto de demostración: un ítem atascado, dos preguntas, un cambio por revisar, un error por clasificar y un cambio en el que trabaja un agente (la captura está en inglés)">
</picture>

**Te toca**: lo que te espera, y en qué están los agentes.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/desk-review-dark.png">
  <img src="docs/images/desk-review-light.png" alt="Un cambio en revisión en el escritorio: el diff del agente y sus capturas de antes y después, lado a lado (la captura está en inglés)">
</picture>

Un cambio en revisión, con la evidencia que pedía su paso: el diff y capturas de antes y después.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/phone-review-dark.png">
  <img src="docs/images/phone-review-light.png" alt="El mismo cambio en un teléfono: la nota de entrega del agente y sus capturas, con Devolver y Aprobar (la captura está en inglés)" width="300">
</picture>

El mismo cambio en un teléfono, con la nota del agente y tus dos movimientos.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/demo-agent-loop-dark.gif">
  <img src="docs/images/demo-agent-loop-light.gif" alt="La página de un cambio en el escritorio: el agente tilda la lista (rama, diff, capturas), la ruta pasa de su carril al tuyo y la persona pulsa Aprobar. Leyenda en inglés: The agent does the steps. You only review.">
</picture>

**El agente hace los pasos; tú solo revisas.** Tilda la lista que pide el tablero, la ruta pasa de su carril al tuyo y a ti solo te queda aprobar. La entrega vive en el ítem, no en la sesión: la evidencia, el historial y el siguiente paso se guardan con él, así que un agente puede entregarlo y su sesión puede cerrarse.

## Tu teléfono y los avisos

**Configuración › Teléfono** tiene tres opciones, y puedes cambiar cuando quieras: solo esta computadora (la predeterminada), tu teléfono en la misma red Wi-Fi de casa (HTTP simple), o desde cualquier lugar con Tailscale (HTTPS en tu propia red; su plan Personal es gratis para uso no comercial). **Emparejar un teléfono** muestra un código QR y un código que sirve una vez, durante 10 minutos. Sin conexión, la app instalada en el teléfono es de solo lectura salvo **Nuevo**: una captura espera en una cola del teléfono y se envía cuando vuelve la conexión.

Los avisos no necesitan configuración en la app de escritorio, que usa los del sistema y muestra lo que te espera en el área de notificaciones o la barra de menús. Un teléfono los recibe como Web Push, que los navegadores solo dan a páginas HTTPS: eso significa Tailscale. Actívalos en **Preferencias › Avisos**; incluyen las respuestas de tu asistente y un aviso de que se desconectó con mensajes esperando. [Varios proyectos y un teléfono](docs/phone.md) (en inglés) tiene los pasos.

## Qué frena Otea y qué no puede frenar

Otea frena a un agente que hace mal uso de sus propias interfaces, la línea de comandos y MCP: sujeta a cada agente a su rol, une un nombre a la sesión que lo declaró, mantiene quietos el pedido y los campos de un ítem mientras espera tu revisión, y rechaza una aprobación que no venga de tu toque.

No puede frenar un proceso que corre como tú en esta computadora: uno puede leer `~/.otea/ui-token`, editar `otea.db` directamente o saltarse los hooks de git. Guarda para ti los enlaces de inicio de sesión y, si quieres un límite firme, corre los agentes en un entorno aislado o con otra cuenta. [What Otea stops, and what it cannot](docs/working-with-agents.md#what-otea-stops-and-what-it-cannot) y [Seguridad y datos](docs/security.md) (en inglés) lo explican.

## Instalar

La **app de escritorio** y el **comando `otea` desde npm** son el mismo Otea, con los mismos tableros, el mismo teléfono y los mismos agentes. **Windows**: la app de escritorio (un clic, se actualiza sola y deja `otea` en tu terminal). **macOS**: la app de escritorio, para tener su propia ventana y avisos (cada versión nueva la descargas tú), o npm si ya usas Node. **Linux**: el `.deb` en Debian o Ubuntu, el AppImage en otras distribuciones, o npm.

<details>
<summary><strong>Qué te da cada una</strong> (una tabla, si quieres comparar)</summary>

| | App de escritorio | npm (`npm i -g @otea/cli`) |
| --- | --- | --- |
| Cómo abres Otea | Su propia ventana, desde el ícono de la app | Una pestaña del navegador, después de `otea serve` en una terminal |
| Ícono en el área de notificaciones o la barra de menús | ✅ Muestra lo que te espera; al cerrar la ventana sigue corriendo | ❌ |
| Número en la barra de tareas o el Dock | ✅ Windows y macOS · ❌ Linux | ❌ |
| Avisos en esta computadora | ✅ Los del sistema | Los del navegador, solo mientras haya una pestaña de Otea abierta (se activan en Preferencias) |
| Actualizaciones | ✅ Windows · ✅ Linux (el `.deb` te pide tu contraseña) · macOS: te avisa y la descargas tú | A mano: `npm i -g @otea/cli` otra vez |
| `otea` en tu terminal | ✅ Windows y `.deb` · macOS: un clic en la barra de menús · ❌ AppImage | ✅ |
| Necesita Node.js | ❌ Trae el suyo | ✅ Node.js 22.18 o posterior |

</details>

**La app de escritorio.** Descarga desde la [última versión](https://github.com/otea-dev/otea/releases/latest): `Otea-Setup-<versión>.exe` (Windows), `Otea-<versión>-mac.dmg` (macOS, Apple silicon e Intel), `Otea-<versión>-amd64.deb` (Debian, Ubuntu) u `Otea-<versión>-x86_64.AppImage` (cualquier otro Linux). Los instaladores todavía no están firmados, así que tu sistema te avisa la primera vez:

- **Windows.** Tu navegador puede avisarte de la descarga: en **Edge** haz clic en la flecha junto a **Eliminar** y luego en **Conservar** (después, **Mostrar más** y **Conservar de todos modos**); en **Chrome** abre el menú de la descarga y elige **Conservar**. Abre el `.exe`; si una ventana azul dice «Windows protegió su PC», haz clic en **Más información** y luego en **Ejecutar de todos modos**. Se instala solo para ti, sin administrador.
- **macOS.** Abre el `.dmg`, arrastra Otea a Aplicaciones y ábrelo. Cuando macOS diga que no puede comprobarlo, haz clic en **Listo**, abre **Configuración del Sistema › Privacidad y seguridad** y haz clic en **Abrir igualmente** junto al mensaje sobre Otea. Para tener `otea` en tu terminal, haz clic en el ícono de Otea en la barra de menús y elige **Instalar el comando otea**.
- **Linux.** `.deb`: `sudo apt install ./Otea-*.deb` (Otea en el menú de aplicaciones y `otea` en tu terminal). AppImage: `chmod +x Otea-*.AppImage && ./Otea-*.AppImage`.

Cada versión trae un `SHA256SUMS.txt`: compáralo con `Get-FileHash .\Otea-Setup-*.exe` (PowerShell en Windows), `shasum -a 256 Otea-*-mac.dmg` (macOS) o `sha256sum -c --ignore-missing SHA256SUMS.txt` (Linux).

**El comando `otea`.** Node.js 22.18 o posterior (se recomienda Node 24), luego `npm i -g @otea/cli` y `otea --version`. Si falla con un error de permisos (EACCES), no uses `sudo`: instala en una carpeta tuya, `npm i -g --prefix "$HOME/.otea-npm" @otea/cli`, y agrega su subcarpeta `bin` al `PATH` (en Windows, la carpeta misma: `npm i -g --prefix "$HOME\.otea-npm" @otea/cli`; para actualizar y quitar usa el mismo `--prefix`). En Windows, la terminal de un agente que no sea Git Bash puede no encontrar `otea` o rechazar `otea.ps1`: ejecuta `otea.cmd`, o permite scripts una vez con `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`. En Git Bash, define `MSYS_NO_PATHCONV=1` para un comando cuyo argumento empiece con `/`.

**Desde el código**, para trabajar en Otea o ejecutar lo que aún no se publicó (Git y Node.js 22.18 o posterior): `git clone https://github.com/otea-dev/otea.git` y, dentro, `npm ci`, `npm run build:ui` y `npm link`. Para armar la app de escritorio, mira [`desktop/README.md`](https://github.com/otea-dev/otea/blob/main/desktop/README.md) (en inglés).

## Conecta tu agente por MCP

Un agente también puede trabajar con Otea como herramientas MCP, en lugar de la línea de comandos (el asistente igualmente necesita una terminal). Ejecuta `otea connect` en el proyecto: agrega un bloque corto a `AGENTS.md` e imprime el `command`, los `args` y, si lo hay, el `env` exactos del servidor que se agrega a la configuración propia de tu harness, solo para este proyecto. Cópialos tal como se imprimen: la app de escritorio, Windows y un checkout imprimen cada uno una forma distinta. [MCP](docs/mcp.md) (en inglés) dice dónde guardan esa configuración Cursor, VS Code, Antigravity, OpenCode, Codex y Gemini CLI, y `otea connect --check` dice si se oyó al agente.

## Comandos de cada día

| Tú ejecutas | Qué hace |
| --- | --- |
| `otea start` | los primeros minutos en un comando: el proyecto, un primer tablero, el escritorio en segundo plano y los pasos hacia tu asistente; si lo repites, informa lo que ya existe |
| `otea init` | crea el proyecto de esta carpeta |
| `otea serve` | abre el escritorio en tu navegador |
| `otea prompt` | imprime el texto para pegar en el chat de un agente; `otea prompt --role assistant`, el de la sesión con la que hablas en Hablar |
| `otea pending` | lo que te espera, contado como lo cuenta el escritorio |
| `otea connect` | agrega el bloque de `AGENTS.md` e imprime el servidor MCP para la configuración de un agente |
| `otea board add <nombre> --template <clave>` | agrega un tablero desde una plantilla, publicado de inmediato |
| `otea projects lang en\|es` | cambia el idioma de los tableros y textos del proyecto |
| `otea projects check` | muestra el comando que Otea ejecuta sobre una fusión de main en lo que aprobaste; solo tú lo defines, en Configuración del escritorio (nunca desde una línea de comandos): corre en el servidor del escritorio, en una copia limpia aparte, nunca en tu carpeta, e instala lo que necesita y luego prueba: `npm ci && npm test`. Si lo que aprobaste no cambió y el comando pasa, tu aprobación sigue en pie tras la fusión y no la revisas otra vez; sin comando, o si falla, la revisas como antes |
| `otea devices list` | lista los teléfonos emparejados; `otea devices revoke <id>` desempareja uno |
| `otea hook install --git` | en un repositorio: un hook de pre-push que revisa cada push contra los tableros |
| `otea uninstall --dry-run` | lista lo que tocaría quitar Otea de tus repositorios y de esta computadora |

| Los agentes ejecutan | Qué hace |
| --- | --- |
| `otea next` | dice qué ítem tomar ahora y qué pide su paso |
| `otea claim <id>` | reserva el ítem para este paso, para que ningún otro agente lo escriba |
| `otea handoff <id>` | entrega el paso; se rechaza hasta que lleve lo que el paso pide |
| `otea wait --turn agent --unclaimed` | espera hasta que haya trabajo; luego otra vez `otea next` |
| `otea wait --assistant` | el asistente escucha tus mensajes, tus notas y lo que llega a tu revisión; con `otea conversation` te lee y con `otea say` te responde |
| `otea notes take --next --wait` | el refinador toma la siguiente nota de tus Notas (`otea notes` las lista, `otea create --from-note` archiva una como ítem y `otea notes close` cierra una que no necesita ítem) |

`otea help` lista todos los comandos, y `otea <comando> --help` sus opciones; los [documentos](#más-información) explican cada parte.

## Qué escribe Otea en tu repo

| Qué | Lo escribe | Lo quita |
| --- | --- | --- |
| Un bloque en `AGENTS.md`, entre `<!-- otea:begin -->` y `<!-- otea:end -->`, que apunta a `otea board` | `otea connect`, `otea init --agents-md` | `otea uninstall` |
| El hook `pre-push` (en `.git/hooks`, o donde apunte `core.hooksPath`), marcado `# otea-hook` | `otea hook install --git` | `otea uninstall`, o `otea hook remove --git` |
| `.otea/` en el repo y una línea `.otea/` en `.git/info/exclude` | `otea init --local` | `otea uninstall --purge-data` borra `.otea/`; la línea de `.git/info/exclude` se queda (está dentro de `.git`, nunca se sube) |
| `.otea/worktrees/<id del ítem>` y `.otea/tmp/<id del ítem>/` | un agente de un tablero de código: su propio worktree de git y los archivos de trabajo que borra al entregar | `git worktree remove`; `otea uninstall --purge-data` borra `.otea/` |

`otea init` con el almacenamiento por omisión y la app de escritorio no escriben nada en el repo. Otea no escribe configuración de ningún harness: si agregaste su servidor MCP a la configuración de un agente, quítalo allí. [Proyectos](docs/projects.md#files-otea-writes-in-the-repo) (en inglés) tiene el detalle.

## Actualizar y quitar

**Actualizar.** `npm i -g @otea/cli` otra vez (`otea --version` dice la versión que ejecutas). El servidor en segundo plano sigue con la versión vieja hasta que lo reinicies: `otea serve stop` y luego `otea serve start`. La app de escritorio se actualiza sola en Windows y Linux (`.deb`); en macOS descargas cada versión. Tus proyectos, tableros e historial viven en la carpeta de Otea (`~/.otea`, o `$OTEA_HOME`), y actualizar no los toca. Una vez al día, en una terminal, `otea` pregunta al registro de npm si hay una versión nueva y, si la hay, imprime una línea; `OTEA_NO_UPDATE_CHECK=1` lo apaga ([cuándo nunca pregunta](docs/security.md#what-leaves-the-machine)).

**Quitar.** `otea uninstall --dry-run` lista cada repositorio y archivo que tocaría y no cambia nada; `otea uninstall` saca el hook y el bloque de `AGENTS.md` de Otea de cada repositorio y detiene el servidor en segundo plano, sin tocar tus datos. `--purge-data` borra además la carpeta de Otea y el `.otea/` del repo (todos los proyectos, tableros e ítems, sin vuelta atrás) después de que escribas `yes`. Luego quita el comando: `npm uninstall -g @otea/cli`, Configuración > Aplicaciones en Windows, arrastra Otea fuera de Aplicaciones en macOS, `sudo apt remove otea-desktop` en Linux. [Removing Otea](docs/security.md#removing-otea) (en inglés) dice qué quita, línea por línea.

## Por qué Otea, y cuándo no

Un gestor de tareas o un `TODO.md` guarda qué hay que hacer. Otea guarda también cómo, y lo comprueba:

- **El tablero es el procedimiento.** El agente lee las instrucciones de cada paso en el tablero (`otea next`), no en un texto que repites en cada sesión.
- **Cada entrega trae su evidencia.** El diff, las capturas, el resultado de las pruebas o la grabación vienen con el ítem, y los revisas ahí.
- **Una puerta controla lo que un agente puede subir.** El hook de git deja pasar una rama solo mientras el paso de su ítem lo permite, y una rama base que el tablero protege solo después de que apruebes.
- **Local primero y neutral con el harness.** Los datos se quedan en tu proyecto (sin nube y sin cuentas), y cualquier agente con terminal puede usarlo. Cada cambio es un evento que solo se agrega, con quién lo hizo y por qué canal.

Cuándo no usarlo: trabajas en vivo con un solo agente y nunca te alejas (el chat ya es la entrega); necesitas sincronización en la nube o cuentas; necesitas un instalador firmado.

> Del verbo *otear*: mirar desde lo alto lo que pasa y lo que viene.

## Estado

Otea es temprana y cambia rápido, pero ya se puede usar. El [registro de cambios](https://github.com/otea-dev/otea/blob/main/CHANGELOG.md) (en inglés) dice qué cambió en cada versión.

## Ayuda

Las preguntas y los errores van a [GitHub Issues](https://github.com/otea-dev/otea/issues). Un problema de seguridad se informa en privado, como indica [SECURITY.md](SECURITY.md).

## Licencia

Otea es software libre bajo la [GNU Affero General Public License v3.0](LICENSE) (AGPL-3.0). Puedes usarlo, estudiarlo, modificarlo y compartirlo. Si distribuyes una versión modificada, o dejas que otras personas la usen por red, debes publicar su código fuente bajo la misma licencia y conservar los avisos de copyright.

**Uso dentro de una empresa.** Usar Otea, sin cambios o modificado, en las computadoras de tu propio equipo de trabajo y para tu propio trabajo no te exige nada, siempre que no lo distribuyas ni lo ofrezcas como servicio de red a personas ajenas a tu organización. Las obligaciones de la AGPL empiezan cuando entregas copias a otros, o dejas que otros usen por red tu versión modificada. Es una lectura sencilla de la licencia, no asesoría legal: [SECURITY.md](SECURITY.md#using-otea-inside-a-company-the-agpl) (en inglés) tiene el detalle, y rige el texto de la [licencia](LICENSE).

**Licencia comercial.** Si la AGPL no te sirve para tu uso (por ejemplo, integrar Otea en un producto cerrado), hay una licencia comercial. Abre un issue o escribe a Federico Daniel Ara ([@Lartweib](https://github.com/Lartweib)).

**Nombre.** «Otea» y su logo identifican este proyecto. Los forks son bienvenidos bajo la AGPL, pero deben usar otro nombre.

Las contribuciones se aceptan bajo el [Acuerdo de Licencia de Colaborador](https://github.com/otea-dev/otea/blob/main/CLA.md) (CLA, en inglés); mira [CONTRIBUTING.md](https://github.com/otea-dev/otea/blob/main/CONTRIBUTING.md).

## Más información

Estos documentos están en inglés:

- [Trabajar con agentes](docs/working-with-agents.md): el asistente, los agentes de cada tablero y el refinador, los comandos que ejecutan los agentes, las reservas, la entrega de decisiones, la espera y los eventos, los perfiles, qué pegar en el chat de un agente y qué debe permitir tu harness.
- [MCP](docs/mcp.md): trabajar desde un cliente MCP, `otea connect`, las herramientas y dónde guarda cada harness su configuración.
- [El escritorio](docs/desk.md): `otea serve`, la interfaz web, lo que solo hace el escritorio y su API.
- [Varios proyectos y un teléfono](docs/phone.md): un servidor para todos los proyectos, el teléfono en la red local o por Tailscale, y los avisos.
- [Proyectos](docs/projects.md): dónde vive un proyecto, los archivos que Otea escribe en el repo, cómo conectar varios repositorios y cómo mover un proyecto local al almacenamiento común.
- [Tableros](docs/boards.md): plantillas, la Matriz, tableros que se dividen en otros, un agente que redacta un tablero, archivar, y los movimientos y puertas de git de los agentes.
- [Evidencia](docs/evidence.md): adjuntar archivos como prueba y cómo los dibuja la página del ítem.
- [Relaciones](docs/relations.md): padres, bloqueos y los demás vínculos entre ítems.
- [Temas](docs/topics.md): las preguntas al margen que los agentes guardan como conversaciones cortas.
- [Seguridad y datos](docs/security.md): dónde guarda Otea sus datos, qué escucha y dónde, qué sale de la computadora, qué escribe en tus repositorios y cómo quitarlo.
- [Desarrollo](docs/development.md): pruebas, `npm run dev:ui` y el presupuesto de tokens.
- [Definición del producto](docs/otea-product-definition.md): el borrador de diseño original (v1), cuyas palabras son más antiguas que las del escritorio.
