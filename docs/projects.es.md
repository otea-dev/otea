<!-- otea-es source=8ce21a5fab78 sections=68dd20,0fe4c2,026274,866086 -->
# Proyectos

`otea init` crea el proyecto del directorio raíz del repositorio (o de la carpeta misma, fuera de git) en el almacenamiento común: sus datos van a `$OTEA_HOME/data/<id>/` (`OTEA_HOME` es `~/.otea` por omisión), el registro del usuario vincula la raíz con él y `init` en sí no escribe nada en el repositorio. Tres comandos sí escriben, cuando se les pide: `otea init --agents-md` y `otea connect` agregan un bloque marcado a `AGENTS.md`, y `otea hook install --git` escribe el hook de pre-push (mira [Archivos que Otea escribe en el repositorio](#archivos-que-otea-escribe-en-el-repositorio)); `otea uninstall` los quita todos. `otea init --local` guarda los datos en `.otea/`, en la raíz, y los excluye de git mediante `.git/info/exclude`. Todos los comandos encuentran el proyecto desde cualquier subcarpeta o worktree de git de ese repositorio: la carpeta registrada más cercana que contenga el directorio de trabajo o la raíz del repositorio principal, o si no, la carpeta más cercana por encima de la raíz del repositorio principal que tenga `.otea/otea.db`. Así, un proyecto también puede vivir en la carpeta de un producto que esté sobre varios repositorios (la carpeta no tiene que ser un repositorio): ejecuta `otea init` allí, y los comandos que corran dentro de cualquiera de esos repositorios lo usarán. `otea init` dentro de un repositorio que un proyecto así ya cubre se rechaza; `otea init --here` crea un proyecto aparte en el repositorio, que desde entonces tiene prioridad para él. `OTEA_PROJECT=<ruta>` omite la búsqueda y nombra directamente la carpeta del proyecto (o una carpeta registrada, o el id de un proyecto). El servidor MCP y `otea serve` encuentran el proyecto de la misma manera (`otea serve` abre entonces la página de ese proyecto en el único servidor del equipo).

Cada proyecto tiene una identidad guardada en su base de datos: un nombre (el de su carpeta) y un id, que es el nombre como slug más seis caracteres base32 aleatorios (`my-app-k3x7qa`). `otea init --json` imprime ambos junto a `root`, `path` (la carpeta de datos) y `storage`, y `GET /api/project` los devuelve. Una base de datos creada antes de que existieran las identidades recibe una la primera vez que se abre.

## Archivos que Otea escribe en el repositorio

El almacenamiento común guarda cada ítem, tablero y evento fuera del repositorio. Dentro de él, Otea escribe solo cuando un comando se lo pide, y mantiene fuera de git, mediante `.git/info/exclude` (nunca `.gitignore`, que git rastrea), cada archivo que nombra a este equipo:

| Archivo | Lo escribe | En git |
| --- | --- | --- |
| `.otea/` | `otea init --local` | excluido: los datos del proyecto |
| el hook `pre-push` (`.git/hooks`, o donde apunte `core.hooksPath`) | `otea hook install --git` | nunca entra en un commit, estando en `.git/hooks` |
| `AGENTS.md` | `otea connect`, `otea init --agents-md` | tuyo: puedes hacerle commit; le dice a cada agente que use Otea |
| `.otea/worktrees/<id del ítem>` y `.otea/tmp/<id del ítem>/` | un agente de trabajo en un tablero de código (su `git worktree add` y sus archivos de trabajo, que borra al entregar) | el agente agrega `.otea/` a `.git/info/exclude` cuando `git status` lo lista; `git worktree remove` quita un worktree |

El bloque de `AGENTS.md` es el texto entre `<!-- otea:begin -->` y `<!-- otea:end -->`. Apunta a `otea board` y no guarda ninguna copia de la guía del agente, así que no se desactualiza; el resto del archivo es tuyo y nunca se toca. `otea connect` avisa cada vez que escribe o actualiza el bloque, y nombra el archivo (con `--json`, `agentsMd` trae su `path` y su `action`: `created`, `added`, `updated` o `unchanged`).

`otea uninstall` quita todo eso, y solo lo que lleva la marca de Otea: el hook (un hook de pre-push que no sea de Otea se queda), el bloque y el archivo, cuando no hay nada más en él. Recorre el repositorio donde lo ejecutas y cada repositorio o carpeta que el registro vincula con un proyecto (una carpeta vinculada que ya no existe se omite y se nombra), y `--dry-run` lista primero cada repositorio y archivo que tocaría. Nunca borra `.otea/` ni la carpeta de Otea a menos que lo pidas con `--purge-data` y lo confirmes. Mira [Quitar Otea](security.md#quitar-otea).

Otea no escribe configuración de ningún harness (ni `.mcp.json`, ni `opencode.json`, ni otra): cada agente agrega el servidor MCP de Otea a su propio harness, como se lo indica `otea connect` (mira [Trabajar desde un cliente MCP](mcp.md#trabajar-desde-un-cliente-mcp)).

## Vincular varios repositorios a un proyecto

Un producto dividido en repositorios separados (no anidados en una carpeta) puede compartir un proyecto, porque el almacenamiento común lo guarda en la carpeta de Otea (`OTEA_HOME`, `~/.otea` por omisión) y no en ningún repositorio:

```sh
cd ~/code/api && otea init               # crea el proyecto e imprime su carpeta de datos
otea projects current                    # api-k3x7qa  api  common, luego la raíz y la carpeta de datos
cd ~/code/web && otea init --join api-k3x7qa   # o el nombre del proyecto, cuando es único
otea projects add ~/notes/api --to api-k3x7qa  # cualquier otra carpeta
otea projects list                       # cada proyecto registrado con sus carpetas enlazadas
otea projects relink ~/code/web ~/src/web     # el repositorio se movió
otea projects forget ~/notes/api         # desenlaza una carpeta; el proyecto y sus ítems quedan
otea repos list                          # los repositorios que nombran sus ítems: api  remote:github.com/acme/api
otea repos add ~/code/web --name web     # agrega un repositorio (o renombra uno); cada clon suyo es web
```

Un remote que se agrega a un repositorio después de `otea init` cambia con qué se conoce al repositorio (su origin, ya no su primer commit). Otea no da por hecho que es el mismo repositorio, porque todos los forks comparten ese commit: hasta que la persona lo confirme, se rechaza cada push desde él. `otea next` y `otea claim` se lo dicen al agente de ese checkout, que le pregunta a la persona; la palabra de la persona es `otea repos add --name <repo>`, ejecutado una vez en el checkout.

Los comandos, el servidor MCP y `otea serve` en cualquier carpeta vinculada (y en sus subcarpetas y worktrees) usan entonces ese proyecto: un ítem creado desde `api` aparece en la lista desde `web`. El almacenamiento común no escribe datos en el repositorio, ni siquiera `.otea/` (solo `otea init --agents-md`, `otea connect` y `otea hook install` escriben archivos allí, cuando se les pide, y `otea uninstall` los quita). El registro del usuario (`$OTEA_HOME/registry.db`) anota qué carpetas llevan a qué proyecto: una carpeta pertenece a un solo proyecto, una carpeta con su propio proyecto `.otea/` no se puede vincular, y cuando tanto una carpeta vinculada como un proyecto local contienen el directorio de trabajo, gana el más cercano. Un proyecto local (`otea init --local`) no se puede compartir así.

Cuando un repositorio se mueve, `otea projects relink <anterior> <nueva>` apunta su vínculo a la carpeta nueva, pero solo si la carpeta nueva es el mismo repositorio: la misma URL de origin (sin contar un `.git` o un `/` al final) o el mismo commit raíz, comparado con la carpeta anterior si todavía existe y, si no, con lo que se anotó al vincularla. Otro repositorio se rechaza (código de salida 17, `different_repo`) a menos que uses `--force`; cuando no se puede comprobar ninguna de las dos cosas (carpetas simples, un repositorio sin remote y sin commits), se revincula con una advertencia. `otea projects forget <ruta>` quita un vínculo y nunca los datos: un proyecto que se queda sin carpetas vinculadas sigue registrado con sus ítems, nada lleva a él, y `otea init --join` u `otea projects add` vuelven a vincularle una carpeta. Un proyecto conoce sus repositorios por la URL de su origin (sus formas https, ssh y `git@host:ruta` son una sola; sin origin, por el commit raíz), con el nombre que guarda el campo `repo` de una tarea de repositorio: los repositorios de sus carpetas se agregan con el nombre de la carpeta cuando se crea el proyecto o se vincula una carpeta, así que un clon o un worktree en cualquier otra carpeta sigue conociéndose por el nombre del repositorio, y una revisión de la puerta (`--repo` sin nombre) en un repositorio que el proyecto no conoce se rechaza hasta que `otea repos add` lo nombre. Un comando ejecutado donde ningún proyecto se resuelve lo dice (código de salida 3); cuando hay proyectos registrados, también sugiere `otea init --join <id>` y `otea projects list`. `otea projects list` marca con `(missing)` las carpetas vinculadas que ya no existen.

## Mover un proyecto local al almacenamiento común

Un proyecto creado en `.otea/` (con `otea init --local`, o antes de que el almacenamiento común fuera el predeterminado) se queda allí hasta que lo muevas; Otea nunca migra por su cuenta. `otea migrate --to common`, ejecutado desde el proyecto:

1. copia la base de datos a `$OTEA_HOME/data/<id>/` con `VACUUM INTO` y comprueba la copia (`PRAGMA integrity_check`, y la misma cantidad de filas y el mismo último id de fila en cada tabla);
2. copia `evidence/` y `presets/`, registra el proyecto (con el mismo id) y vincula su carpeta;
3. renombra `.otea/` a `.otea.migrated-<fecha>-<hora>/`, un respaldo que Otea nunca borra (excluido de git igual que `.otea/`);
4. imprime lo que hizo y cómo deshacerlo: `otea projects forget <carpeta>`, volver a nombrar el respaldo como `.otea` y borrar la carpeta de datos copiada cuando ya no haga falta.

Se rechaza (código de salida 18, `in_use`) mientras corra el `otea serve` de este equipo (mantiene abierta la base de datos del proyecto), y cuando otro proceso mantiene abierta o escribe la base de datos durante el movimiento; en ambos casos todo queda como estaba. Ejecutarlo de nuevo en un proyecto ya migrado no hace nada; si una ejecución se detuvo después de registrar el proyecto, la siguiente solo aparta la carpeta anterior, una vez que su contenido coincide con la copia.
