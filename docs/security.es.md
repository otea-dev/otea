<!-- otea-es source=04034b4d423f sections=bcdf86,133ebf,df32e3,090ff3,0a9d27,073ba8,4628d0,493f52,fce0e1 -->
# Seguridad y datos

Qué guarda Otea en tu equipo, en qué escucha, qué envía, qué escribe en tus repositorios y cómo quitarlo. Todo lo que dice esta página se leyó del código; si encuentras una línea que ya no coincide con lo que hace Otea, es un error que vale la pena reportar (mira [SECURITY.md](../SECURITY.md)).

## En resumen

- Otea corre en tu equipo. La CLI y el servidor MCP leen y escriben archivos locales y no hacen ninguna llamada de red propia, salvo la revisión diaria de versión del comando `otea` y las llamadas a git y GitHub que tú pides. `otea serve` y la app de escritorio ejecutan un pequeño servidor web para el escritorio.
- Ese servidor escucha solo en `127.0.0.1`, a menos que abras la red local para un teléfono. Incluso en `127.0.0.1` responde solo a un navegador que inició sesión con la clave de `ui-token`, o a un dispositivo emparejado.
- Otea no tiene cuentas, ni servicio en la nube, ni telemetría. Sus pocas llamadas de red, dos de ellas revisiones de actualizaciones que corren por defecto, están listadas en [Qué sale del equipo](#qué-sale-del-equipo).
- Otea escribe en un repositorio solo cuando se lo pides: [Qué escribe Otea en tus repositorios](#qué-escribe-otea-en-tus-repositorios).
- Las reglas de Otea (quién revisa, qué solo apruebas tú en el escritorio, qué llega a main por el hook de pre-push de Otea) se sostienen frente a los errores y excesos de un agente a través de `otea` y su servidor MCP. No detienen a un agente que se propone actuar como tú: uno que corre con tu cuenta de usuario y tiene un shell puede leer la carpeta de Otea (la clave es el archivo `ui-token`) o editar la base de datos directamente. Otea mismo nunca le da a un agente una vía de entrada: `otea open`, `otea serve` y el `--no-open` de `otea serve start` y de `otea start`, que imprimen un enlace de inicio de sesión, rechazan a un agente (uno que da un nombre, o cuyo comando corre bajo el harness de un agente; mira [Qué frena Otea](working-with-agents.md#qué-frena-otea-y-qué-no-puede-frenar)). Guarda para ti un enlace que pidas. Si necesitas un límite firme, corre al agente en un entorno aislado o con otra cuenta que no tenga acceso a la carpeta de Otea.

## Dónde viven los datos

Todo está bajo la carpeta de Otea: `$OTEA_HOME`, que por defecto es `~/.otea` (en todos los sistemas, así que `C:\Users\<tú>\.otea` en Windows).

| Qué | Dónde | Notas |
| --- | --- | --- |
| Los ítems, notas, eventos, tableros y agentes de cada proyecto | `<home>/data/<project id>/otea.db` (SQLite) | Una base de datos por proyecto. Un proyecto hecho con `otea init --local` la guarda en cambio en `.otea/otea.db`, en la raíz del repositorio. |
| Archivos de evidencia (capturas, logs, cualquier cosa adjunta a un ítem) | `<home>/data/<project id>/evidence/<sha256>` | Se guarda una vez por hash de contenido. Una copia con el nombre con que se adjuntó queda enlazada en `files/<number>/<name>` a su lado, para que los agentes la abran. Cada archivo tiene un tope de 50 MB. |
| Qué carpetas pertenecen a qué proyecto | `<home>/registry.db` | |
| Dispositivos emparejados, ajustes del teléfono, destinos de los avisos, los proyectos locales que sirve el servidor | `<home>/machine.db` | El token de un dispositivo se guarda solo como un hash. |
| La clave de inicio de sesión | `<home>/ui-token` | 32 bytes aleatorios, en base64url. Se crea en el primer `otea serve` y se reutiliza. |
| Las claves de Web Push del servidor | `<home>/push-keys.json` | Se usan para enviar avisos a los teléfonos emparejados. |
| Dónde corre el servidor | `<home>/serve.json` | El puerto y el id del proceso, nada secreto. |
| El puerto en el que corrió por última vez | `<home>/serve-port` | Lo escribe el servidor en segundo plano (`otea serve start`, no para `--port 0`) y se conserva cuando se detiene, para que el próximo inicio vuelva a él. Nada secreto. |
| Enlaces de inicio de sesión de un solo uso | `<home>/signin-links/` | Lo que `serve --no-open`, `serve start --no-open`, `start --no-open` y `open --no-open` imprimen para la persona, en lugar de la clave (a un agente se le rechazan): un archivo por enlace, nombrado con el hash de su token, que guarda cuándo termina (10 minutos). Se elimina al usarse; los que ya terminaron se van cuando se crea el siguiente enlace. Una transcripción que conserve un enlace impreso no contiene nada que inicie sesión después de un uso o pasados 10 minutos. Canjear un enlace pone la cookie de sesión del navegador, que lleva la clave misma (la misma cookie que pone `otea open`), así que el enlace limita lo que filtra una transcripción, no lo que guarda un navegador con la sesión iniciada. |
| Lo que imprime el servidor en segundo plano | `<home>/serve.log` | Lo escribe `otea serve start`. No contiene ningún enlace de inicio de sesión, y se vacía en el siguiente inicio una vez que pasa de 256 KB. |
| Las preferencias de la app de escritorio y los proyectos recientes | La carpeta de datos de usuario de Electron para `Otea` | `settings.json`, `recent-projects.json` e íconos en caché. |

Otea restringe `ui-token`, `push-keys.json` y `serve.log` a tu usuario (modo `0600`; en Windows, que ignora el modo, una ACL solo para tu cuenta). No cambia los permisos de las bases de datos ni de los archivos de evidencia: tienen los permisos de la carpeta en la que están, que para una carpeta personal suele ser solo la de tu usuario. Las bases de datos no están cifradas. Si tu disco necesita protección en reposo, usa el cifrado de disco de tu sistema operativo.

Otea no saca nada de esto del equipo por su cuenta. Respaldar la carpeta de Otea (o el `data/<id>/` de un proyecto) es una simple copia de esos archivos.

## Qué escucha, y dónde

| Qué | Escucha en | Cuándo |
| --- | --- | --- |
| `otea serve`, `otea serve start`, la app de escritorio | `127.0.0.1`, puerto 4400 (`--port` lo cambia) | Mientras corre. Corre un servidor por carpeta de Otea. |
| El mismo servidor, en las direcciones de tu red privada | cada dirección privada de este equipo (`10.x`, `172.16-31.x`, `192.168.x`, el `100.64-127.x` de Tailscale, link-local), en el mismo puerto | Solo después de que abras la red local: Configuración › Teléfono, `otea phone lan --open` u `otea serve --lan`. `otea serve start` nunca la abre. Cerrarla detiene esos listeners. |
| `otea mcp` | nada: habla con el agente por la entrada y la salida estándar | Mientras el agente lo ejecuta. |
| La CLI | nada | |

La red local es HTTP simple y está cerrada por defecto. Un teléfono entra solo después de emparejarse: lees un código en el escritorio (válido por 10 minutos, invalidado tras 5 intentos fallidos, 10 intentos por minuto por dirección) y el teléfono lo devuelve; el servidor responde con un token de dispositivo que el teléfono guarda en una cookie. `otea devices revoke` o Configuración › Teléfono termina un emparejamiento de inmediato. Por la red local, una solicitud también debe nombrar una de las direcciones privadas propias de este equipo o su nombre `.local`; cualquier otro nombre se rechaza. Por Tailscale, Otea ejecuta `tailscale serve` (HTTPS en tu tailnet, reenviando a `127.0.0.1`) solo después de que confirmes el comando exacto que se muestra en Configuración › Teléfono.

### Leer desde este equipo también necesita la clave

Llegar a `127.0.0.1:4400` no basta para leer el escritorio. El servidor responde a su API (ítems, notas, evidencia, eventos, flujos en vivo, ajustes) solo a:

- un navegador con la sesión iniciada con `otea open` (o `otea serve`, o la app de escritorio), que tiene la cookie de sesión `otea_session_<port>` (HttpOnly, `SameSite=Strict`); o
- un dispositivo emparejado, que tiene su propia cookie.

Todo lo demás recibe `401 unauthorized`. Eso incluye a otros programas de este equipo, a otros usuarios de un equipo compartido y a páginas web que apuntan un navegador a `localhost`. Dos llamadas quedan abiertas sin sesión: `GET .../api/session`, que solo dice que quien llama no puede actuar, y las llamadas de emparejamiento, que tienen su propia verificación de código. La página estática misma (sus scripts y estilos) no lleva datos de ningún proyecto y se sirve a cualquiera que pueda llegar al puerto, y `/` redirige a la página del primer proyecto, así que su id (un nombre y seis caracteres aleatorios) es visible. El inicio de sesión en `/auth` también está abierto, pero solo acepta la clave.

La clave es el archivo `<home>/ui-token`. `otea open` la pone en un enlace de un solo uso hacia tu propio navegador (enviado con `Referrer-Policy: no-referrer`) y el servidor responde con la cookie de sesión; `otea phone` y la app de escritorio leen el archivo y envían la misma cookie. Cualquier cosa que pueda leer tu carpeta personal como tú puede leer la clave, y también podría leer las bases de datos directamente: la clave protege contra otros usuarios y contra páginas en tu navegador, no contra código que corre como tú. Para obtener una clave nueva, detén el servidor, borra `ui-token` y vuelve a iniciarlo; entonces todos los navegadores inician sesión otra vez con `otea open`.

Las escrituras necesitan todavía más: el navegador con la sesión iniciada, el origen propio de la página (verificado en cada escritura) y, para lo que cambia la configuración de un proyecto, el navegador propio del escritorio y no un teléfono emparejado.

### DNS rebinding

Una página de internet puede intentar que tu navegador hable con `localhost` con un nombre propio. Otea rechaza una solicitud cuyo encabezado `Host` no sea `127.0.0.1:<port>` ni `localhost:<port>` (o, por la red local, una de las direcciones privadas propias de este equipo o su nombre `.local`), y rechaza toda solicitud que haya reenviado un proxy (`X-Forwarded-For`) salvo que haya llegado por la puerta de Tailscale que configuraste. La cookie de sesión es `SameSite=Strict`, así que una página de otro sitio tampoco la envía nunca. Sin embargo, las cookies se limitan por host, no por puerto: otro servidor web en `127.0.0.1` o `localhost` que visite tu navegador también recibe la cookie, así que ejecuta solo servidores locales de confianza en el navegador con el que inicias sesión.

## Qué sale del equipo

Otea no tiene un servidor propio al que enviar nada, y no envía datos de uso. Hace las llamadas de red de abajo y ninguna otra. Dos corren por defecto, la revisión de actualizaciones de la app de escritorio y la revisión de versión del comando `otea`; el resto depende de algo que hiciste tú.

- **Las actualizaciones de la app de escritorio.** Una app de escritorio instalada (no `otea` de npm) revisa los GitHub Releases del proyecto en busca de una versión más nueva al iniciarse y cada cuatro horas, y la descarga en segundo plano cuando hay una (una compilación de macOS sin firmar solo te avisa que existe una más nueva). Cuando encuentra una, lee también el `whats-new.json` de esa versión (un texto breve para personas, de a lo sumo 12 kB, que se lee como dato con una forma fija y nunca como HTML) para mostrar qué hay de nuevo, desde el mismo GitHub Release; sin cookie y sin identificador.
- **La revisión de versión del comando `otea`.** Como máximo una vez al día, cuando ejecutas `otea` en una terminal, envía un `GET` al registro de npm (`https://registry.npmjs.org/@otea%2Fcli/latest`, sin cookie, sin identificador, sin cuerpo) e imprime una línea si existe un `@otea/cli` más nuevo. El registro ve tu dirección IP y esa solicitud, como en cualquier llamada de `npm`. La respuesta se guarda en `update-check.json` en la carpeta de Otea, y un intento fallido o lento (espera como máximo cerca de un segundo) se reintenta en una hora. Nunca corre en CI (con `CI` definido), con `--json`, cuando la salida se canaliza, para un agente (`--as`, o con `OTEA_AGENT` definido), para `otea mcp`, `check`, `serve`, `wait`, `events` o `uninstall`, ni en la app de escritorio. `OTEA_NO_UPDATE_CHECK=1` lo apaga.
- **El aviso de versión nueva en el escritorio (solo el paquete de npm).** El escritorio que sirve `otea` desde npm (no la app de escritorio, que tiene su propia revisión arriba, ni un checkout) te avisa en el navegador, solo en el escritorio con sesión de este equipo (nunca en un teléfono vinculado), de que existe un `@otea/cli` más nuevo. Usa la revisión del propio comando y su respuesta guardada (`update-check.json`): un día tiene una sola petición al registro sin importar cuántos comandos o pestañas pregunten, un servidor que se deja abierto días vuelve a mirar una vez al día, y `OTEA_NO_UPDATE_CHECK=1` apaga las dos. La respuesta se lee como dato (un x.y.z simple que sea más nuevo, o nada; un fallo no dice nada). Cuando abres la ventana «Qué hay de nuevo», el servidor lee el `whats-new.json` de esa versión desde su GitHub Release (`https://github.com/otea-dev/otea/releases/download/v<versión>/whats-new.json`: como mucho 12 kB, de forma fija, nunca HTML, sin cookie ni identificador); tu navegador no le pide nada a ninguna otra dirección, así que la política de seguridad de contenido de la página no cambia. Lo que se dijo se guarda en `desk-update.json` en la carpeta de Otea. Nunca instala nada: la ventana da el comando `npm i -g @otea/cli` para que lo ejecutes tú.
- **La app de escritorio actualizando el `otea` de tu terminal.** Cuando el `otea` que encuentra tu terminal es el paquete global de npm `@otea/cli` (comprobado con sus archivos y con que su `repository` sea el de Otea) y es más viejo que la app, la app ejecuta npm en tu equipo, sola y sin preguntar: al arrancar y cuando abres la ventana «Qué hay de nuevo» (y otra vez a los 15 minutos, a la hora y a las 4 horas cuando el registro aún no tiene la versión o un archivo estaba en uso), para instalar exactamente la versión de la app en la misma carpeta. npm se ejecuta como `node npm-cli.js install --global --prefix <esa carpeta> @otea/cli@<versión> --registry=https://registry.npmjs.org/ --@otea:registry=https://registry.npmjs.org/ --ignore-scripts`, sin shell, desde una carpeta propia de la app, nunca con permisos de administrador y sin las variables `npm_config_*` del entorno de la app (tu `.npmrc`, con su proxy y sus certificados, sigue valiendo). npm contacta el registro público (ve tu dirección IP y la petición del paquete, como en cualquier `npm i`); antes de decirte que una versión aún no está en npm, la app le pregunta al registro mismo (`GET https://registry.npmjs.org/@otea%2Fcli/<versión>`, sin cookie ni identificador). Antes de ejecutar npm la app escribe una marca pequeña en su carpeta de datos (`installing.json`: las dos versiones y la carpeta) y la quita cuando `otea --version` confirmó el resultado; si la app se corta a la mitad, su próximo arranque lee la marca (creyéndola solo hasta donde los archivos coinciden) y termina la instalación o devuelve la versión anterior. Solo corre una instalación a la vez por carpeta de npm, entre todas las copias de la app del equipo: un archivo de bloqueo pequeño en `locks/` de tu carpeta de Otea (`~/.otea`, o `$OTEA_HOME`; la carpeta nunca se crea para esto: si no hay, en la carpeta de datos de la propia app), escrito entero y por eso nunca sin su dueño, que se reconoce por su id de proceso y su hora de inicio y muere como mucho a los 20 minutos; no hace ninguna llamada de red. Un interruptor de la ventana «Qué hay de nuevo» (`updateTerminal` en `settings.json`) apaga todo esto, y actualizar npm nunca toca la app.
- **Git y GitHub, en tus repositorios.** Cuando un tablero protege una rama, `otea check` y el escritorio le preguntan al remoto propio del repositorio qué contiene (`git ls-remote`, y `git fetch` de esa rama) para compararlo con lo aprobado. Ese es el remoto que ya configuraste, con tus credenciales de git. `otea hook install --forge` ejecuta la CLI `gh`, con tu sesión, para poner un ruleset de GitHub en las ramas protegidas. Otea no envía nada a ningún otro servidor.
- **Avisos a un teléfono emparejado.** Si suscribes un teléfono a los avisos (esto necesita el HTTPS de Tailscale), el servidor envía un mensaje Web Push cifrado al servicio push que nombró el navegador de tu teléfono (su dirección está en la suscripción). El servicio push ve el tamaño y el momento del mensaje, no su texto.
- **Comprobaciones de estado del teléfono.** `otea phone status` y Configuración › Teléfono piden `/manifest.webmanifest` a las URL del teléfono (el nombre `.local` de este equipo y sus direcciones privadas, o el nombre de host de tu Tailscale) para saber si Otea responde ahí. Son solicitudes a tu propio equipo o al nombre de tu propia tailnet, nada más.
- **Tailscale.** Si lo eliges, tu teléfono llega al escritorio por la red de Tailscale, tal como trabaja ese servicio. Otea solo ejecuta el comando `tailscale` en tu equipo.

Aparte de la lista de arriba, Otea no envía datos de uso y no hace ninguna otra solicitud de red. Si eso cambia, esta página cambia con ello.

**Lo que envían tus agentes no está en esta lista.** Un agente que lee un ítem, una nota o un archivo adjunto a través de `otea` o de MCP los tiene en su sesión, y su harness los envía al proveedor de modelos que elegiste para él, como hace con todo lo demás que lee. Otea no controla ni ve ese tráfico.

La página web que sirve el servidor carga sus fuentes y scripts desde el servidor mismo, no desde una CDN.

## Qué escribe Otea en tus repositorios

El almacenamiento común (el predeterminado de `otea init`) no escribe nada en el repositorio. Otea escribe ahí solo cuando un comando se lo pide:

| Archivo | Lo escribe | Notas |
| --- | --- | --- |
| `AGENTS.md` | `otea init --agents-md`, `otea connect` | Un bloque corto entre `<!-- otea:begin -->` y `<!-- otea:end -->` que les dice a los agentes que lean `otea board` y ejecuten `otea next`. Es tuyo: puedes hacerle commit. |
| `.git/hooks/pre-push` (o donde apunte `core.hooksPath`) | `otea hook install --git` | Ejecuta `otea check` antes de un push y rechaza un push que un tablero protege. Nunca sobrescribe otro hook de pre-push. Nunca entra en un commit cuando está bajo `.git`. |
| un ruleset de GitHub en el repositorio | `otea hook install --forge` | Se pone con `gh`, solo cuando lo ejecutas. |
| `.otea/` y una línea `.otea/` en `.git/info/exclude` | `otea init --local` | Los datos del proyecto, fuera de git. |

Otea no escribe configuración de agentes: ningún `.mcp.json`, ningún archivo de `.claude/`. `otea connect` imprime la entrada del servidor MCP, y cada agente la agrega a su propio harness. Las versiones anteriores podían escribir hooks de Claude Code en `.claude/settings.local.json`; Otea ya no lo hace, y `otea hook remove --claude` quita lo que escribieron.

Más sobre estos archivos en [Proyectos](projects.md#archivos-que-otea-escribe-en-el-repositorio).

## Borrar un proyecto

Borrar un proyecto elimina carpetas, así que es solo de la persona: las rutas del escritorio exigen el navegador con sesión de este equipo (un teléfono emparejado recibe un rechazo, `desk_only`), y `otea projects delete` y `restore` rechazan a un agente por su nombre, por su arnés o por un proceso padre desprendido, como `otea open`. El código que elimina una carpeta solo trabaja dentro de la carpeta de Otea: el `data/<id>` y el `trash/<id>` del proyecto, siendo el id un slug en minúsculas (nunca vacío, una ruta, `..` o una unidad), sin ningún vínculo en el camino y con la carpeta de datos del registro igual a esa; cualquier otra cosa se rechaza y no se elimina nada. Agregar un proyecto desde el escritorio lee el disco solo hasta donde llega la carpeta escrita: si existe, si es una carpeta, si se puede escribir, qué proyecto la cubre y la raíz de su repositorio; no lista nada. Ver [Proyectos](projects.md#borrar-un-proyecto).

## Quitar Otea

La forma corta: `otea uninstall --dry-run` lista lo que haría, y `otea uninstall` lo hace en cada repositorio que conoce el registro (el hook de pre-push y el bloque de `AGENTS.md`, solo cuando son exactamente lo que escribió Otea) y detiene el servidor; `--purge-data` también borra la carpeta de Otea después de que lo confirmes. Qué hace exactamente `otea uninstall`: recorre el repositorio en el que estás y cada repositorio o carpeta que el registro enlaza a un proyecto (`otea projects list`), y deja cada uno como estaba antes de `otea init`. Quita solo lo que es exactamente de Otea: un hook de pre-push que es, línea por línea, uno de los hooks que Otea ha escrito, y un bloque de `AGENTS.md` que es el que escribe Otea, una vez, entre sus marcadores (cuando `AGENTS.md` es un enlace, el bloque se saca del archivo al que apunta, y un enlace a un archivo que quedaría vacío se queda). Si no puede leer el registro, lo dice y solo limpia el repositorio en el que estás. Un hook que editaste o al que agregaste algo, otro hook de pre-push, marcadores repetidos o con texto tuyo adentro, y todas las demás líneas de `AGENTS.md` se quedan, y lo dice; `AGENTS.md` se borra solo cuando no queda nada más en él. Dice qué quitó, qué carpeta registrada ya no existe y cualquier carpeta que no pudo limpiar (sigue con las demás, y sale con 1). Detiene el servidor en segundo plano de esta carpeta de Otea por su id de proceso. `--only repos` o `--only machine` hace una sola mitad. No toca tus datos: `--purge-data` también borra la carpeta de Otea y el `.otea/` del repositorio (todos los proyectos, tableros e ítems que contienen, sin vuelta atrás) después de que escribas `yes` (`--yes` responde por un script). Detiene primero el servidor en segundo plano, diga lo que diga `--only`, se niega si no puede, y borra solo una carpeta que contiene el registro de Otea y que no es la raíz de un sistema de archivos, una carpeta que contiene tu carpeta personal o desde la que lo ejecutas, ni una carpeta que contiene un repositorio o una carpeta registrados en un proyecto. Un ruleset de GitHub de `otea hook install --forge` se va con `otea hook remove --forge`, antes de desinstalar el comando.

Los pasos a mano:

1. Detén el servidor: `otea serve stop` (y cierra la app de escritorio).
2. En cada repositorio donde la usaste, quita lo que escribió: `otea hook remove --git`, `otea hook remove --forge` y, si una versión anterior los escribió, `otea hook remove --claude`; borra el bloque entre `<!-- otea:begin -->` y `<!-- otea:end -->` en `AGENTS.md`; borra `.otea/` y cualquier carpeta `.otea.migrated-*` de un proyecto local, y la línea `.otea/` en `.git/info/exclude`.
3. Quita el servidor MCP de Otea de la configuración de cada agente (la entrada llamada `otea`).
4. Si configuraste Tailscale para un teléfono: `tailscale serve --https=443 off`.
5. Desinstala el programa: `npm uninstall -g @otea/cli`, o desinstala la app de escritorio como se hace normalmente en tu sistema (el instalador de Windows se lleva su entrada del `PATH`; en macOS borra `/usr/local/bin/otea` si lo agregaste).
6. Borra la carpeta de Otea, `~/.otea` o la que nombre `$OTEA_HOME`. Son los datos de todos los proyectos, los archivos de evidencia y las claves, y no se puede deshacer. Exporta o copia antes lo que quieras conservar.
7. Borra la carpeta de datos de usuario de la app de escritorio (`Otea` en la carpeta de datos de aplicaciones de tu sistema), si la usaste.

## Reportar un problema

Mira [SECURITY.md](../SECURITY.md).
