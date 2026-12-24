<h1 align="center">
<picture>
<source media="(prefers-color-scheme: dark)" srcset="docs/images/otea-logo-dark.svg">
<img src="docs/images/otea-logo-light.svg" alt="Otea" width="116" height="161">
</picture><ruby><rp>Otea</rp></ruby>
</h1>

<p align="center">
<a href="https://www.npmjs.com/package/@otea/cli"><img src="https://img.shields.io/npm/v/@otea/cli?label=npm&color=2d54d3" alt="versión en npm"></a>
<a href="https://github.com/otea-dev/otea/releases/latest"><img src="https://img.shields.io/github/v/release/otea-dev/otea?label=descargar&color=2d54d3" alt="Última versión"></a>
<a href="https://github.com/otea-dev/otea/actions/workflows/ci.yml"><img src="https://github.com/otea-dev/otea/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI"></a>
<a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0-blue" alt="Licencia: AGPL-3.0"></a>
<a href="https://nodejs.org/"><img src="https://img.shields.io/badge/node-%3E%3D22.18-339933" alt="Node &gt;=22.18"></a>
</p>

<p align="center">
<a href="https://otea.lartweib.com/">Sitio web</a> ·
<a href="https://otea.lartweib.com/docs/">Documentación</a> ·
<a href="README.md">English</a>
</p>

**Un tablero local donde tus agentes de IA te entregan su trabajo y tú les devuelves decisiones, sin mantener abiertas sus sesiones.**

Un agente que termina suele quedarse en su terminal con la sesión abierta, esperándote, y con varios pierdes la cuenta de cuál era. En Otea deja el diff o las capturas que pedía su paso en un tablero de tu computadora, y su sesión puede cerrarse. Cuando vuelves, lo encuentras esperando en **Te toca**, en el escritorio o en el teléfono, y lo apruebas o lo devuelves con una nota. Hablas con uno de tus agentes, el asistente, que convierte lo que le pides en trabajo para los demás.

<p align="center">
<a href="https://otea.lartweib.com/">
<picture>
  <source media="(prefers-reduced-motion: reduce) and (prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/otea-dev/otea/main/.github/images/otea-still-es-dark.webp">
  <source media="(prefers-reduced-motion: reduce)" srcset="https://raw.githubusercontent.com/otea-dev/otea/main/.github/images/otea-still-es-light.webp">
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/otea-dev/otea/main/.github/images/otea-loop-es-dark.webp">
  <img src="https://raw.githubusercontent.com/otea-dev/otea/main/.github/images/otea-loop-es-light.webp" width="960" alt="Pides un arreglo con tus palabras, el asistente crea las tareas, la entrega llega con sus capturas, su código y su diagrama, comparas el antes y el después, dejas una nota y apruebas en el escritorio y en el teléfono">
</picture>
</a>
</p>

## Instalar

**La app de escritorio**, si prefieres no usar una terminal. Descarga el instalador de tu sistema desde la [última versión](https://github.com/otea-dev/otea/releases/latest). Los instaladores todavía no están firmados, así que tu sistema te avisa la primera vez; [cómo pasar el aviso](docs/getting-started.es.md#instalar). Abre Otea y elige la carpeta de tu proyecto: un proyecto nuevo se abre en **Asistente**, donde [conectas tu agente](#tu-primer-asistente). En macOS, haz clic en el ícono de Otea en la barra de menús y elige **Instalar el comando otea**, para que tu agente pueda ejecutar `otea` (Windows y el `.deb` de Linux lo hacen al instalar).

**Desde npm**, con [Node.js](https://nodejs.org/) 22.18 o posterior:

```sh
npm i -g @otea/cli
cd /ruta/a/tu/proyecto
otea start
```

`otea start` crea el proyecto, te ofrece un primer tablero, deja el escritorio en marcha y lo abre en tu navegador.

**Qué te da cada una.** Las dos son el mismo Otea, con los mismos tableros, asistente, agentes y teléfono. Cambia cómo vive en tu computadora:

| | npm, en cualquier sistema | App en Windows | App en macOS | App en Linux |
| --- | --- | --- | --- | --- |
| Qué instalas | `npm i -g @otea/cli` | `.exe` | `.dmg`, Apple silicon e Intel | `.deb` o AppImage |
| Necesita Node.js | 22.18 o posterior | No | No | No |
| Dónde se abre | Una pestaña de tu navegador | Su propia ventana | Su propia ventana | Su propia ventana |
| Ícono que muestra lo que te espera | — | ✅ Área de notificaciones | ✅ Barra de menús | ✅ Donde tu escritorio muestre estos íconos |
| Número en el ícono | — | ✅ Barra de tareas | ✅ Dock | — |
| Avisos en la computadora | Los del navegador, con una pestaña de Otea abierta | ✅ Los del sistema | ✅ Los del sistema | ✅ Los del sistema |
| Versiones nuevas | Te avisa y te da el comando | ✅ Se actualiza sola | Te avisa y la descargas tú | ✅ Se actualiza sola (el `.deb` te pide tu contraseña) |
| `otea` en tu terminal | ✅ | ✅ | ✅ Un clic en la barra de menús | ✅ `.deb` · — AppImage |

## Tu primer asistente

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/desk-your-turn-dark.png">
  <img src="docs/images/desk-your-turn-light.png" alt="La página Te toca del escritorio en un proyecto de demostración: un ítem atascado, dos preguntas, un cambio por revisar, un error por clasificar y, al pie, el comienzo de lo que está en camino con los agentes (la captura está en inglés)">
</picture>

1. En el escritorio, entra en **Asistente** (un proyecto sin tableros propios y sin asistente abre ahí; desde otra vista, **Conectar asistente** te lleva), elige tu agente de programación (Claude Code, Codex, Antigravity, OpenCode o cualquier otro que hable ACP) y haz clic en **Conectar**. Otea inicia el que tienes instalado, con tu propia cuenta y tu plan, y le escribes ahí mismo.
2. Escríbele. Lee el proyecto antes de responder por primera vez; si aún no hay tableros, te pregunta cómo trabajas y los arma contigo, para que los publiques. Desde ahí pides las cosas en **Asistente** y decides en **Te toca**.

¿Prefieres abrir el agente tú, o el tuyo no está en la lista? Conéctalo **a mano**: haz clic en **Copiar el texto** (en una terminal, `otea prompt --role assistant` lo imprime) y pégalo en una sesión de tu agente en esa misma carpeta. Puedes pasar de una forma a la otra en **Configuración**, y la conversación sigue ([las dos formas](docs/working-with-agents.es.md#cómo-se-conecta-el-asistente)).

**Los tableros se amoldan a tu forma de trabajar, no al revés.** Las plantillas son un punto de partida. Cuéntale al asistente cómo trabajas y arma los tableros para eso: qué pasos hay, qué necesitas ver antes de aprobar, si usa ramas, quién hace los commits y los push, y qué no debe pasar nunca sin ti. Cuanto más detalle le des, más cerca queda el primer borrador. Nada se usa hasta que lo publicas, y puedes cambiar un tablero después. Para que el asistente diseñe el primero contigo, elige `3` (ningún tablero por ahora) cuando `otea start` pregunte; si ya tienes un tablero, pídele otro al asistente.

**Otea sirve también para planificar, no solo para las tareas que ya tienes.** Para definir un proyecto (una idea, o un plan escrito en otro sitio), díselo a tu asistente: [Para definir un proyecto](docs/getting-started.es.md#para-definir-un-proyecto).

Todo funciona con el agente que ya tienes, con tu cuenta: Otea inicia tu asistente solo después de que lo conectas, y el asistente lanza los agentes de trabajo que necesita, hasta el límite que pongas.

## Para quién es

Te sirve si:

- dejas agentes trabajando y te vas a hacer otra cosa;
- ya perdiste la cuenta de qué terminal te estaba esperando;
- quieres ver el diff o las capturas antes de aprobar.

Descártalo si:

- trabajas con un solo agente y lo acompañas todo el tiempo, porque con el chat te alcanza;
- necesitas cuentas o sincronización en la nube;
- solo puedes instalar aplicaciones firmadas;
- tienes que contener a un agente por completo. Otea puede frenar a un agente que hace mal uso de sus comandos, pero no a un proceso que corre con tu usuario, así que usa un entorno aislado u otra cuenta ([qué frena Otea y qué no puede frenar](docs/working-with-agents.es.md#qué-frena-otea-y-qué-no-puede-frenar)).

## Qué sale de tu computadora

Los tableros, el historial y la evidencia se quedan en tu computadora, por omisión en `~/.otea`. No hay cuenta ni nube, y Otea no envía telemetría. Sí busca actualizaciones (la app de escritorio al abrirse y cada cuatro horas, el comando `otea` como máximo una vez al día, algo que `OTEA_NO_UPDATE_CHECK=1` apaga), Tailscale y los avisos al teléfono usan la red solo si los activas, y tus agentes siguen hablando con sus propios proveedores de modelos. [Seguridad y datos](docs/security.es.md#qué-sale-del-equipo) lista cada llamada.

## Documentación

El [sitio web](https://otea.lartweib.com/docs/) las tiene todas, y son los archivos de [`docs/`](docs/).

- [Inicio rápido](docs/getting-started.es.md): la instalación completa, los comandos, lo que Otea escribe en tu repo, actualizar y quitar.
- [Trabajar con agentes](docs/working-with-agents.es.md): el asistente, los agentes de cada tablero, lo que debe permitir tu agente y lo que Otea frena.
- [El escritorio](docs/desk.es.md) y [el teléfono](docs/phone.es.md): la interfaz web, varios proyectos, Tailscale y los avisos.
- [MCP](docs/mcp.es.md): trabajar desde un cliente MCP.
- [Proyectos](docs/projects.es.md), [tableros](docs/boards.es.md) y [seguridad y datos](docs/security.es.md).

## Estado y ayuda

Otea es joven y cambia rápido, pero ya se puede usar. El [registro de cambios](https://github.com/otea-dev/otea/blob/main/CHANGELOG.md) (en inglés) dice qué cambió en cada versión. Las preguntas y los errores van a [GitHub Issues](https://github.com/otea-dev/otea/issues); un problema de seguridad se informa en privado, como indica [SECURITY.md](SECURITY.md).

## Licencia

Otea es software libre bajo la [GNU Affero General Public License v3.0](LICENSE). Usarla en las computadoras de tu propio equipo, para tu propio trabajo, no te exige nada. Si distribuyes una versión modificada, o dejas que otras personas la usen por red, debes publicar su código fuente bajo la misma licencia ([uso dentro de una empresa](SECURITY.md#using-otea-inside-a-company-the-agpl), en inglés).

Si la AGPL no te sirve para tu uso, por ejemplo integrar Otea en un producto cerrado, hay una licencia comercial: abre un issue o escribe a Federico Daniel Ara ([@Lartweib](https://github.com/Lartweib)). «Otea» y su logo identifican este proyecto, así que un fork necesita otro nombre. Las contribuciones se aceptan bajo el [Acuerdo de Licencia de Colaborador](https://github.com/otea-dev/otea/blob/main/CLA.md) (CLA, en inglés); mira [CONTRIBUTING.md](https://github.com/otea-dev/otea/blob/main/CONTRIBUTING.md).
