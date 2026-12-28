<!-- otea-es source=fefd02635ad6 sections=c11ee3,505a2a -->
# Trabajar desde un cliente MCP

`otea mcp` sirve los comandos de agente como herramientas de un servidor del [Model Context Protocol](https://modelcontextprotocol.io) por la entrada y la salida estándar, para que un agente pueda trabajar con Otea sin ejecutar comandos en una terminal. Otea funciona igual con cualquier harness, así que no escribe la configuración de ninguno: el agente agrega el servidor a la suya, a partir de una instrucción que imprime `otea connect`.

```sh
cd /path/to/your/project
otea connect --as claude-b --model claude-opus-5-5 --effort high   # o solo otea connect
otea connect --check --as claude-b                                 # ¿se le oyó por MCP?
```

- `otea connect` agrega (o actualiza) el bloque de Otea en el `AGENTS.md` de la raíz del checkout en el que corre (el propio de un worktree enlazado, para que lo lean los agentes que trabajan allí), la guía que leen la mayoría de los harness (el que no la lee la importa desde el archivo que sí lee), e imprime el servidor MCP que hay que agregar: llamado `otea`, un servidor stdio local que ejecuta `otea mcp --project <id>` cuando el `otea` de tu `PATH` es la misma instalación que la que ejecuta `connect` (por `cmd /c` en Windows, donde `otea` es el shim `.cmd` de npm), de modo que la configuración sobreviva a un checkout que se mueve. Cuando no hay ningún `otea` en el `PATH`, o el que hay es otra instalación, imprime en su lugar la forma absoluta del Otea que se está ejecutando, con una línea de advertencia que nombra el `otea` del `PATH` (`node --disable-warning=ExperimentalWarning /path/to/otea/src/cli/main.ts mcp --project my-app-k3x7qa` desde un checkout, `dist/cli/main.js` desde el paquete de npm, el Electron propio de la app de escritorio con `ELECTRON_RUN_AS_NODE=1` desde la app); con `OTEA_HOME` cuando definiste uno. Lo imprime como campos y como JSON, y `--json` lo da como `mcp`. El JSON tiene una sola forma (`command`, `args`, `env`): el agente la traduce al esquema de su harness, o usa el propio `mcp add` del harness, solo para este proyecto, nunca en su configuración de usuario o global, ya que el servidor está fijado al proyecto (Claude Code: `.mcp.json`, o `claude mcp add --scope local`; OpenCode: una entrada `mcp` en el `opencode.json` del proyecto, con `command` como un solo arreglo y `environment` para `env`; cualquier otro: su configuración MCP por proyecto), luego reinicia o recarga la sesión si el harness lo necesita, aprueba el servidor si se lo piden y ejecuta `otea connect --check`.
- El bloque de `AGENTS.md` no contiene copia de la guía: dice que la guía son las instrucciones del servidor, y que `otea board` (la herramienta `board` sin nombre) la imprime para un agente en la línea de comandos o cuyo cliente no muestra instrucciones.
- El servidor no nombra a ningún agente: cada sesión se nombra a sí misma en cada llamada (`as`), así que dos terminales en una misma carpeta nunca comparten un nombre. `--project <id>` lo fija al proyecto: desde la carpeta de otro proyecto se niega a escribir (salida 7, `forbidden`, nombrando a los dos), y si se inicia fuera de cualquier proyecto (una configuración de harness que se mantiene para todas las carpetas) sirve al proyecto fijado. `OTEA_PROJECT_ID` en el entorno fija la CLI del mismo modo. Un agente además pertenece al proyecto en el que trabaja, con o sin fijación: los proyectos se distinguen por carpeta y los ids de sus ítems se repiten (CAM-1 en dos de ellos), así que Otea registra en su carpeta en qué proyecto trabaja cada nombre de agente. Solo una escritura, una reserva o un connect del agente lo asocia (una lectura nunca), en un solo paso, de modo que dos primeras llamadas desde dos proyectos nunca entran ambas. Esa pertenencia dura una sesión: la mantiene cada una de esas llamadas, y caduca tras una hora de silencio (el intervalo después del cual un agente de la línea de comandos es una sesión nueva), cuando un proceso de harness nuevo (un servidor MCP con otro padre) pregunta desde otro proyecto, o cuando los datos o las carpetas del proyecto ya no están; unos pocos minutos de calma en un paso largo no son un límite. Hasta entonces, una escritura del agente desde una carpeta de otro proyecto se rechaza (salida 7, `forbidden`: dice en qué proyecto trabaja el agente y que la ejecute desde una carpeta de ese; `otea projects current` muestra dónde estás; no se escribe nada, y no se anota al agente como visto), y una lectura pasa con una advertencia de que muestra los ítems del otro proyecto. Donde Otea no puede leer su carpeta, una escritura se rechaza con un «inténtalo de nuevo», nunca se deja pasar. El escritorio de la persona actúa como la persona y nunca se ve afectado.
- Con `--as`, `connect` también declara el perfil con el que corre ese agente (`--model`, `--effort` y `--harness`; el que no se da queda como el agente lo declaró, y si no, `unknown`, que el agente reemplaza en su primera sesión; mira [El perfil con el que corre un agente](working-with-agents.md#el-perfil-con-el-que-corre-un-agente)) y anota que pidió MCP. Hasta que a ese agente se le oiga por el servidor MCP, el menú de agentes del escritorio lo marca **trabaja por comandos**: su harness rechazó el servidor (Claude Code, por ejemplo, pregunta antes de cargar el servidor de un proyecto) o nunca se agregó. Entretanto sigue funcionando con el comando `otea`.
- `otea connect --cli` (o `--no-mcp`) es para un agente que trabaja solo desde la línea de comandos: igual agrega el bloque de `AGENTS.md` y declara el perfil, pero no imprime ningún servidor MCP (unas pocas líneas, sin advertencia de PATH, nada en `--json` como `mcp`) y no anota que el agente pidió MCP, así que el escritorio nunca lo marca _trabaja por comandos_ (la nota del escritorio sobre un agente que pidió MCP y nunca cargó el servidor).
- `otea connect --check` dice si el agente que nombra `--as` (o, sin él, cualquier agente) fue oído por el servidor MCP, y cuándo, o si no, si su harness (cualquiera, sin `--as`) cargó el servidor, lo que también cuenta, ya que el agente puede seguir con el comando otea; sale con 11 (`not_connected`) cuando no hubo ninguno, diciendo qué hacer.
- Un `otea connect` anterior escribía en `.mcp.json` una entrada `otea` con `--as`, que le daba a todas las sesiones de ahí un solo nombre; `connect` la señala para que la quites.
- El nombre es un slug corto: como máximo 40 letras minúsculas, dígitos y guiones simples, que empiece con una letra y que no sea `you`, `human` ni `agent`. Cualquier otro falla con salida 6 (`invalid_agent_name`) y no escribe nada. La interfaz web muestra a cada agente con una marca derivada de su nombre, así que un nombre estable mantiene estable su marca.
- Un agente conserva un nombre entre sesiones: `otea whoami` (la herramienta `whoami`) le da a una sesión nueva el nombre con el que trabajó un agente del mismo harness desde la misma carpeta (o una dentro o alrededor de ella), mientras ninguna sesión trabaje ahora con él (una reserva mantiene ocupado un nombre solo mientras su sesión está viva: un proceso por el que escucha todavía late, o hizo una llamada de otea dentro de la ventana de escucha, 150 s; el nombre de una sesión que terminó reteniendo un ítem se devuelve junto con los ítems que retiene, para que la sesión nueva siga con ellos); si no hay ninguno, dice que elijas un nombre nuevo, nunca uno conectado ahora, para que una segunda terminal nunca tome el de otra. El nombre que da se le asigna a esa sesión por 5 minutos: a dos sesiones iniciadas juntas se les dan nombres distintos (la segunda recibe uno libre de la misma raíz, como `ana-2`), y a una sesión a la que se le rechazó un nombre (`name_in_use`) se le da uno libre de la misma manera. La CLI nombra su harness con `--harness` (escrito de cualquier forma: `Claude Code`, `claude-code` y `OpenCode 1.4` coinciden con `claude-code` y `opencode`); un cliente MCP nombra el suyo. Primero va un nombre cuyo perfil nombra el harness, luego uno con perfil, luego uno sin ninguno; un nombre declarado para `cli` (un nombre de prueba) nunca se le da a una sesión de otro harness. Un servidor iniciado con un nombre (`otea mcp --as ana`) es de ese agente: una llamada como otro agente se rechaza (salida 7, `forbidden`), y sus subagentes llaman como `ana-<role>`.
- Un harness que carga el servidor y nunca lo llama (un servicio en segundo plano, una sesión que nunca usa Otea) aparece como ningún agente: a un agente se le oye desde su primera llamada.
- Al inicializar, el servidor da la guía de agentes de Otea como sus `instructions`, que clientes como Claude Code ponen en el contexto del agente, con las palabras de las herramientas (`next { claim: true }`, no `otea next --claim`): el mismo texto que da la herramienta `board`, ya que un cliente que lee solo las instrucciones no tiene un shell donde ejecutar una línea de comandos.
- Herramientas: `board`, `board_draft`, `list`, `show`, `create`, `update`, `attach`, `detach`, `diagram`, `link`, `unlink`, `next`, `reply`, `merged`, `land_sync`, `reopen`, `tick`, `search`, `conversation`, `say`, `sort_older`, `pending`, `escalate`, `advise`, `notes`, `notes_take`, `notes_close`, `ask`, `answer`, `handoff`, `drop`, `approve`, `send_back`, `move`, `claim`, `profile`, `whoami`, `heartbeat`, `release`, `relay`, `events` y `wait`, una por cada comando de agente, con su nombre y las palabras unidas por guiones bajos (`otea send-back` es `send_back`, `otea board draft` es `board_draft`). Lo que responde una herramienta también nombra herramientas: `otea claim TAR-1` en un texto, o en el `hint` de `show`, se lee `claim { id: "TAR-1" }`. Cada una recibe los argumentos y opciones de ese comando por nombre (`{"id": "TAR-1", "note": "what changed"}`, `"field": ["Prioridad=Alta"]`, duraciones como `"90s"`, `"15m"`, `"1h"`, y el `timeout` de `wait` también como un número de segundos; el nombre de un parámetro es el de su opción con guiones bajos en lugar de guiones, como el `all_projects` de `search` (`search` lee los ítems para todos los agentes, y tu conversación solo para el asistente, igual que `conversation`) y el `reply_to` y el `new_topic` de `say` (la forma que tiene el asistente de agrupar la conversación por tema: `topic` reutiliza uno por su id, `new_topic` crea uno, `topic_name` renombra un nombre que puso él; los cambios de la persona en los temas son solo del escritorio, ninguna herramienta los hace) y el `topic` de `conversation` (la conversación de un tema) (el nombre antiguo con guion sigue funcionando; una clave que una herramienta no recibe se rechaza por su nombre, nunca se descarta); `attach` recibe `file` como una ruta que lee el servidor, relativa al directorio donde corre, y `module` por el nombre de la parte tal como lo lista `show` o por su tipo; `board_draft` recibe el JSON del tablero mismo como `definition`, un objeto o un string, ya que una llamada a una herramienta no tiene stdin por donde canalizarlo y no hace falta ningún archivo) y ejecuta el comando mismo, así que las reglas, las validaciones y los códigos de error son los de la CLI. Los comandos de configuración y los de la persona (`init`, `brief`, `stats` (cómo rinde cada modelo es una lectura de la persona), `projects`, `migrate`, `connect`, `prompt` (los textos que pegas en el chat de un agente; el asistente lo ejecuta desde un shell para darles los suyos a los agentes de trabajo y al refinador), `collection icon`, `board add`, `validate`, `check`, `hook`, `serve`, `open`, `devices`, `mcp`) se quedan en la CLI, y los movimientos `human-ui` se rechazan (`forbidden`), como en la CLI.
- Una herramienta devuelve el texto que imprime el comando, con las palabras de las herramientas, como su único contenido de texto (sin `structuredContent`, que algunos clientes ponen en el contexto junto al texto, de modo que los mismos campos costarían dos veces: de +34 % a +107 % en `show`, `next` y un ciclo de trabajo). `show` da los campos del ítem como una línea de un solo objeto JSON, `fields: {"Branch":"…","PR":"…"}`, que un modelo puede interpretar, en lugar de líneas `nombre: valor`, y `next` lo mismo bajo `Starts with`. Una escritura responde en una línea, como en la CLI, no con el ítem entero; `events` da un evento por línea, con su id primero. Un fallo es un error de herramienta cuyo texto es el mensaje de la CLI. El texto le cuesta a un agente muchos menos tokens que el ítem como JSON. Un programa que lee los datos inicia el servidor con `otea mcp --json`: cada herramienta devuelve entonces el JSON que imprime el comando con `--json`, `events` sus eventos como un solo arreglo, y un fallo el mismo `{"error":{"code","message"}}`.
- `heartbeat` acepta `doing` (unas pocas palabras, en una línea) junto con `ttl` (hasta `"2h"`): el agente avisa que un paso largo sigue, y el escritorio lo muestra como trabajo en curso durante ese tiempo. Cuando Otea no sabe nada de la sesión del agente, el aviso vale 35 minutos como máximo, y la respuesta lo dice. Sin `doing` solo extiende la reserva y termina cualquier aviso anterior.
- El texto de un solo tablero omite la guía de agentes de Otea, que las `instructions` del servidor ya dieron; el índice (`board` sin nombre) empieza con ella, para un cliente que no muestra instrucciones. La sesión a la que ya se la imprimió recibe en su lugar los tableros, lo que tiene y cuándo se la imprimió, hasta que el nombre vuelve a declarar su perfil; `full: true` da la guía.
- `wait` termina tras 5 minutos salvo que `timeout` diga otra cosa, y rechaza más de 15 minutos, ya que los clientes cortan las llamadas largas a herramientas. Rendirse es un resultado normal (`isError: false`, texto que empieza con `Nothing arrived (this is not an error)`; con `otea mcp --json`, `{"timedOut":true,"message":"…"}`), no un error: vuelve a llamarla para seguir esperando. La CLI mantiene la salida 13 (`timeout`). Una llamada cancelada deja de esperar. `events` no tiene `follow`: vuelve a llamarla con el último id de evento como `since`.
- Cada herramienta recibe `as`, el nombre del agente que hace la llamada, y lo exige (en el esquema de la herramienta) salvo que el servidor se haya iniciado con un nombre; `whoami` nunca lo necesita. Sin él, la llamada actúa como el agente con el que se inició el servidor (`otea mcp --as`, o `$OTEA_AGENT`). Un servidor iniciado con un nombre rechaza una llamada con ese nombre una vez que una sesión más nueva del mismo harness lo tomó (`name_in_use`). Un servidor nuevo toma un nombre con el que trabaja otro servidor abierto solo en su primera llamada con él, y solo cuando su harness ya no habla con el servidor viejo: el mismo proceso de harness inició a ambos, o el cliente nombra el mismo harness que el del agente, el servidor viejo no atendió ninguna llamada a una herramienta desde que se inició el nuevo, y no mantiene ninguna espera abierta (un harness que inicia cada servidor por un shell propio y deja corriendo el viejo cuando recarga su configuración). Cualquier otra segunda sesión con el nombre se rechaza y se le da uno libre. Los subagentes comparten el servidor de su padre, así que cada uno pasa su propio `as` en cada llamada: si no, firman con un solo nombre y se quitan las reservas unos a otros. Un servidor iniciado sin un nombre rechaza una llamada sin `as` (el esquema lo exige; `unnamed_agent` para un cliente que se salta el esquema). La regla del nombre es la de la CLI (`invalid_agent_name`). El proyecto se encuentra desde el directorio en el que el cliente inicia el servidor. Nada más que el protocolo va a stdout.

## Dónde guarda cada harness su configuración MCP

`otea connect` imprime el `command`, los `args` y, cuando lo hay, el `env` exactos que se deben usar: cópialos como se imprimen, nunca los vuelvas a escribir. Lo que imprime depende de cómo corre Otea:

- Cuando el `otea` de tu `PATH` es la misma instalación que la que ejecuta `connect`: `command` es `otea` y `args` son `mcp --project <id>`; en Windows, donde el shim de npm es un `.cmd`, `command` es `cmd` y `args` empiezan con `/c`, `otea`.
- Si no, la forma absoluta del Otea que corre: `command` es `node` (un checkout o el paquete de npm) y `args` son `--disable-warning=ExperimentalWarning`, la ruta de su `main` y `mcp --project <id>`; para la app de escritorio, `command` es el Electron propio de la app, `args` empiezan con los mismos dos argumentos iniciales (`--disable-warning=ExperimentalWarning` y `main`), y `env` lleva `ELECTRON_RUN_AS_NODE=1` (sin él, la app abre su ventana en lugar del servidor). Una línea de advertencia dice qué `otea` hay en el `PATH`.
- `env` lleva también `OTEA_HOME` cuando definiste uno.

Los seis ejemplos de abajo muestran `command` y `args` como `<command>` y `["<main>", "mcp", "--project", "<project-id>"]`: pon antes de `<main>` cualquier otro argumento inicial que haya impreso `connect` (`--disable-warning=ExperimentalWarning`, `/c`, `otea`), y agrega un objeto `env` (en el TOML de Codex, una tabla `[mcp_servers.otea.env]`) solo cuando `connect` imprima uno. En Windows escribe las rutas con `/` o con `\\` doble dentro del JSON (y dentro de una cadena básica de TOML). Luego recarga el harness y ejecuta `otea connect --check`.

- Cursor, en `.cursor/mcp.json` del proyecto:

  ```json
  {
    "mcpServers": {
      "otea": {
        "command": "<command>",
        "args": ["<main>", "mcp", "--project", "<project-id>"]
      }
    }
  }
  ```

- VS Code, en `.vscode/mcp.json` del proyecto:

  ```json
  {
    "servers": {
      "otea": {
        "type": "stdio",
        "command": "<command>",
        "args": ["<main>", "mcp", "--project", "<project-id>"]
      }
    }
  }
  ```

- Antigravity, en `.agents/mcp_config.json` del espacio de trabajo (sus [documentos de MCP](https://antigravity.google/docs/mcp/)); el `~/.gemini/config/mcp_config.json` global se aplica a todos los proyectos, así que el servidor ahí apuntaría a un solo proyecto. El IDE abre el archivo desde su configuración de MCP, View raw config.

  ```json
  {
    "mcpServers": {
      "otea": {
        "command": "<command>",
        "args": ["<main>", "mcp", "--project", "<project-id>"]
      }
    }
  }
  ```

- OpenCode, en `opencode.json` (u `opencode.jsonc`) en la carpeta del proyecto o en su carpeta `.opencode`; `~/.config/opencode/opencode.json` es el global (sus [documentos de MCP](https://opencode.ai/docs/mcp-servers/)). `command` es un solo arreglo con el programa primero y luego sus argumentos, y `type` es obligatorio:

  ```json
  {
    "$schema": "https://opencode.ai/config.json",
    "mcp": {
      "servers": {
        "otea": {
          "type": "local",
          "command": ["<command>", "<main>", "mcp", "--project", "<project-id>"]
        }
      }
    }
  }
  ```

  Donde `connect` imprime `env`, la clave aquí es `"environment"`, con el mismo nombre y valor.

- Codex, en `.codex/config.toml` del proyecto (solo se lee una vez que confías en el proyecto), o en `~/.codex/config.toml` para todos los proyectos (sus [documentos de MCP](https://developers.openai.com/codex/mcp)). Es TOML, no JSON:

  ```toml
  [mcp_servers.otea]
  command = "<command>"
  args = ["<main>", "mcp", "--project", "<project-id>"]
  ```

- Gemini CLI, en `.gemini/settings.json` del proyecto, o en `~/.gemini/settings.json` para todos los proyectos (sus [documentos de MCP](https://github.com/google-gemini/gemini-cli/blob/main/docs/tools/mcp-server.md)):

  ```json
  {
    "mcpServers": {
      "otea": {
        "command": "<command>",
        "args": ["<main>", "mcp", "--project", "<project-id>"]
      }
    }
  }
  ```

Un asistente necesita un shell además del servidor: ejecuta `otea prompt` para los textos que da a los agentes de trabajo y al refinador (`prompt` no tiene herramienta) y, conectado a mano, mantiene `otea wait --assistant` escuchando en segundo plano, algo que una llamada a una herramienta que termina no puede hacer. Un agente de trabajo o un agente único puede trabajar solo con MCP: no necesita terminal.
