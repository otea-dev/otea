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

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/desk-your-turn-dark.png">
  <img src="docs/images/desk-your-turn-light.png" alt="La página Te toca del escritorio en un proyecto de demostración: un ítem atascado, dos preguntas, un cambio por revisar, un error por clasificar y un cambio en el que trabaja un agente (la captura está en inglés)">
</picture>

## Instalar

**La app de escritorio**, si prefieres no usar una terminal. Descarga el instalador de tu sistema desde la [última versión](https://github.com/otea-dev/otea/releases/latest). Los instaladores todavía no están firmados, así que tu sistema te avisa la primera vez; [cómo pasar el aviso](docs/getting-started.es.md#instalar). Abre Otea, elige la carpeta de tu proyecto y luego un tablero (**Cambios** para un repositorio de git, **Pendientes** para lo demás), revísalo y publícalo. En macOS, haz clic en el ícono de Otea en la barra de menús y elige **Instalar el comando otea**, para que tu agente pueda ejecutar `otea` (Windows y el `.deb` de Linux lo hacen al instalar).

**Desde npm**, con [Node.js](https://nodejs.org/) 22.18 o posterior:

```sh
npm i -g @otea/cli
cd /ruta/a/tu/proyecto
otea start
```

`otea start` crea el proyecto, te ofrece un primer tablero, deja el escritorio en marcha y lo abre en tu navegador.

## Tu primer asistente

1. En el escritorio, entra en **Asistente** (un proyecto sin tableros propios y sin asistente abre ahí) y haz clic en **Copiar el texto** (desde otra vista, **Conectar asistente** abre los mismos pasos; en una terminal, `otea prompt --role assistant` lo imprime).
2. Abre una sesión nueva de tu agente de programación (Claude Code, Codex, OpenCode o cualquier otro con terminal) en esa misma carpeta del proyecto, pega el texto y envíalo. Si pide permiso, concédele `otea`. En un proyecto nuevo, [Otea prepara la copia de cada agente e integra lo que apruebas](docs/working-with-agents.es.md#cuando-otea-prepara-prueba-e-integra), así que para eso basta `otea`. Concede `git worktree add` y `git push` solo donde los agentes hacen ese trabajo ellos mismos (un proyecto que ya tenías, hasta que lo cambies en Configuración), en tableros que trabajan con ramas o suben código (**Cambios** y **Bugs** lo hacen), o el agente se detiene a mitad de camino, y déjalos fuera si [el git lo manejas tú](docs/working-with-agents.es.md#si-el-git-lo-manejas-tú).
3. Dale uno o dos minutos, porque lee el proyecto antes de responder por primera vez. Si aún no hay tableros, después te pregunta cómo trabajas y los arma contigo, para que los publiques. Desde ahí pides las cosas en **Asistente** y decides en **Te toca**.

**Los tableros se amoldan a tu forma de trabajar, no al revés.** Las plantillas son un punto de partida. Cuéntale al asistente cómo trabajas y arma los tableros para eso: qué pasos hay, qué necesitas ver antes de aprobar, si usa ramas, quién hace los commits y los push, y qué no debe pasar nunca sin ti. Cuanto más detalle le des, más cerca queda el primer borrador. Nada se usa hasta que lo publicas, y puedes cambiar un tablero después. Para que el asistente diseñe el primero contigo, elige `3` (ningún tablero por ahora) cuando `otea start` pregunte; si ya tienes un tablero, pídele otro al asistente.

**Otea sirve también para planificar, no solo para las tareas que ya tienes.** Para definir un proyecto (una idea, o un plan escrito en otro sitio), díselo a tu asistente: [Para definir un proyecto](docs/getting-started.es.md#para-definir-un-proyecto).

Otea no arranca agentes: el asistente y los agentes que él pida son sesiones de tu propio agente.

## Para quién es

Te sirve si:

- dejas agentes trabajando y te vas a hacer otra cosa;
- ya perdiste la cuenta de qué terminal te estaba esperando;
- quieres ver el diff o las capturas antes de aprobar.

Descártalo si:

- trabajas con un solo agente y lo acompañas todo el tiempo, porque con el chat te alcanza;
- necesitas cuentas o sincronización en la nube;
- solo puedes instalar aplicaciones firmadas;
- tienes que contener a un agente por completo. Otea puede frenar a un agente que hace mal uso de sus comandos, pero no a un proceso que corre con tu usuario, así que usa un entorno aislado u otra cuenta ([qué frena Otea y qué no puede frenar](docs/working-with-agents.md#what-otea-stops-and-what-it-cannot), en inglés).

## Qué sale de tu computadora

Los tableros, el historial y la evidencia se quedan en tu computadora, por omisión en `~/.otea`. No hay cuenta ni nube, y Otea no envía telemetría. Sí busca actualizaciones (la app de escritorio al abrirse y cada cuatro horas, el comando `otea` como máximo una vez al día, algo que `OTEA_NO_UPDATE_CHECK=1` apaga), Tailscale y los avisos al teléfono usan la red solo si los activas, y tus agentes siguen hablando con sus propios proveedores de modelos. [Seguridad y datos](docs/security.md#what-leaves-the-machine) (en inglés) lista cada llamada.

## Documentación

El [sitio web](https://otea.lartweib.com/docs/) las tiene todas, y son los archivos de [`docs/`](docs/). Salvo el inicio rápido, están en inglés.

- [Inicio rápido](docs/getting-started.es.md): la instalación completa, los comandos, lo que Otea escribe en tu repo, actualizar y quitar.
- [Working with agents](docs/working-with-agents.md): el asistente, los agentes de cada tablero, lo que debe permitir tu agente y lo que Otea frena.
- [The desk](docs/desk.md) y [phone](docs/phone.md): la interfaz web, varios proyectos, Tailscale y los avisos.
- [MCP](docs/mcp.md): trabajar desde un cliente MCP.
- [Projects](docs/projects.md), [boards](docs/boards.md) y [security and data](docs/security.md).

## Estado y ayuda

Otea es joven y cambia rápido, pero ya se puede usar. El [registro de cambios](https://github.com/otea-dev/otea/blob/main/CHANGELOG.md) (en inglés) dice qué cambió en cada versión. Las preguntas y los errores van a [GitHub Issues](https://github.com/otea-dev/otea/issues); un problema de seguridad se informa en privado, como indica [SECURITY.md](SECURITY.md).

## Licencia

Otea es software libre bajo la [GNU Affero General Public License v3.0](LICENSE). Usarla en las computadoras de tu propio equipo, para tu propio trabajo, no te exige nada. Si distribuyes una versión modificada, o dejas que otras personas la usen por red, debes publicar su código fuente bajo la misma licencia ([uso dentro de una empresa](SECURITY.md#using-otea-inside-a-company-the-agpl), en inglés).

Si la AGPL no te sirve para tu uso, por ejemplo integrar Otea en un producto cerrado, hay una licencia comercial: abre un issue o escribe a Federico Daniel Ara ([@Lartweib](https://github.com/Lartweib)). «Otea» y su logo identifican este proyecto, así que un fork necesita otro nombre. Las contribuciones se aceptan bajo el [Acuerdo de Licencia de Colaborador](https://github.com/otea-dev/otea/blob/main/CLA.md) (CLA, en inglés); mira [CONTRIBUTING.md](https://github.com/otea-dev/otea/blob/main/CONTRIBUTING.md).
