<!-- otea-es source=2cdca74250c8 sections=29c3cd,805173,eee46f,7b4c7d,9c4a03,87cd7c,3ff186,75e2ee,c99c51,b0d7d3 -->
# Turnos para tareas pesadas

Varios proyectos trabajando a la vez se disputan el mismo equipo. Con los turnos, una tarea pesada pide lugar antes, espera su turno y se ejecuta cuando hay lugar, y tú ves cuánto se usa de cada cosa. Es un solo interruptor y una sola cola para todo el equipo, entre todos tus proyectos, y viene apagado hasta que lo prendes.

## Cómo prenderlos

En tu equipo, abre **Configuración**, busca **Recursos del equipo** y prende **Turnos para tareas pesadas**. Solo tú lo prendes o lo apagas, desde el escritorio con sesión iniciada: ningún comando ni herramienta de un agente puede, y un teléfono emparejado tampoco.

A partir de ahí, `otea next` le dice al agente que toma trabajo que ejecute sus tareas pesadas con [`otea run`](#otea-run), y el texto de tu asistente dice lo mismo sobre las suyas. Apagar el interruptor quita esas palabras, y lo que estaba esperando se ejecuta enseguida.

## La línea del menú

Mientras los turnos están prendidos, el menú tiene **Recursos** justo encima de Preferencias: cuántas tareas esperan, y una fila de puntos y un porcentaje para la CPU, la RAM y la GPU. El azul es lo que usan los agentes y el gris es lo demás. Al tocarla se abre la página. En un teléfono es la fila **Recursos del equipo** en Panel.

## La página

- **El modo**: cuánto pueden tomar los turnos (abajo).
- **Uso**: el procesador, la memoria y la placa de video, cada uno con su porcentaje, cuánto de eso es de agentes y cuánto de lo demás, y sus últimos 10 minutos. La línea punteada es hasta donde llegan los turnos.
- **Trabajando**: las tareas que tienen un turno, cada una con su proyecto, lo que pidió y hace cuánto empezó.
- **Esperan lugar**: las tareas en la cola, en el orden en que pidieron, cada una con el motivo por el que espera.

Un valor que Otea no puede leer dice «sin lectura», nunca cero, y un momento que nadie midió es un hueco en la curva. Mide el servidor del escritorio, cada 5 segundos: sin ningún servidor en marcha, la cola sigue funcionando a partir de los totales del equipo. «Agentes» es lo que corre bajo un turno o bajo una sesión de agente que Otea conoce; todo el resto es «lo demás». Un programa que empieza y termina entre dos mediciones no aparece en ninguna, así que su uso queda en «lo demás» aunque lo haya arrancado un turno: unas pruebas que abren muchos programas breves muestran menos para los agentes de lo que usaron. El total siempre es correcto.

## Los dos modos

| Modo | Qué dejan libre los turnos |
| --- | --- |
| **Estoy usando el equipo** (con el que empiezas) | una cuarta parte de los núcleos del procesador y de la memoria, y nunca menos de un núcleo y 2 GB; lo que ya usas cuenta dentro de eso |
| **Usa todo** | un núcleo y 2 GB (menos en un equipo muy chico) |

El modo se cambia en la página, en el equipo o en un teléfono emparejado. Cambiarlo no detiene ninguna tarea en marcha.

## Qué espera y por qué

Una tarea empieza cuando lo que pide entra tanto en lo que los turnos en marcha no reservaron como en lo que de verdad está libre. La placa de video es para una tarea a la vez. Una tarea más chica puede pasar a una más grande que no entra; cuando una lleva 10 minutos esperando, se le guarda lugar.

Un tamaño, o ninguno, es una estimación, no una necesidad del comando. Cuando no hay ningún turno en marcha, así que ninguno va a devolver lugar, esa tarea empieza con lo que de verdad está libre, nunca menos que una chica (1 núcleo y 1 GB), y la página y `otea run` dicen los números que recibió. Los números que das con `--cpu` y `--ram` son exactos: la tarea espera a que estén libres.

La página dice de cada una qué la frena: la placa, el procesador, la memoria, otros programas (no hay ningún turno en marcha y solo ellos pueden liberarlo), el modo (empieza solo si eliges **Usa todo**), una tarea que pidió antes o que se guarda lugar para una tarea que espera hace más.

## Liberar un turno

El turno se devuelve cuando la tarea termina. Si quien lo pidió ya no está y sus programas siguen corriendo, la página lo dice y ofrece **Liberar el turno**, en el equipo o en un teléfono emparejado: los programas siguen corriendo y Otea deja de guardarles lugar. Un turno cuyo dueño sigue ahí no se puede liberar.

## `otea run`

```sh
otea run [--cpu <cores>] [--ram <GB>] [--gpu] [--size small|medium|large] [--label "<what>"] -- <command> [args...]
```

Es para lo pesado: todas las pruebas, una compilación, pruebas de punta a punta, un render, un modelo, cualquier cosa que use la placa de video. Los comandos rápidos no lo necesitan. Con los turnos prendidos, espera lugar, ejecuta el comando con prioridad por debajo de lo normal y devuelve el turno cuando termina. El comando se ejecuta tal cual, sin shell, en la misma carpeta y con el mismo entorno, entrada y salida; para una línea con `&&` o tuberías, pasa tu shell: `-- bash -c "a && b"`.

| Opción | Qué pide |
| --- | --- |
| `--size small` | 1 núcleo y 1 GB |
| `--size medium` | 4 núcleos y 4 GB |
| `--size large` | la mitad del equipo |
| `--cpu <cores>`, `--ram <GB>` | exactamente eso |
| `--gpu` | la placa de video, una tarea a la vez |
| `--label "<what>"` | el nombre de la tarea en la página (hasta 80 caracteres) |
| `--as <name>` | el nombre del agente (o `OTEA_AGENT`): mientras la tarea espera o corre, lo que su sesión tiene tomado sigue siendo suyo |

Sin tamaño ni números pide 4 núcleos y 4 GB, y nunca más de una cuarta parte del equipo. Un tamaño se ajusta a lo que deja **Estoy usando el equipo**. Un pedido que el equipo no puede dar nunca (más que todos sus núcleos menos uno, o toda su memoria menos 2 GB) se rechaza enseguida, con los números (código 2). Del comando, Otea guarda el nombre del programa y tu etiqueta, no sus argumentos.

**Espera.** Dice por stderr por qué espera, y lo repite cuando el motivo cambia. La espera puede ser larga: un agente la ejecuta en segundo plano cuando su entorno le avisa que un comando terminó; si no, en primer plano. Si el comando se detiene mientras espera, sale de la cola y no ejecuta nada; ejecuta el mismo comando en la misma carpeta otra vez y, dentro de los 3 minutos, recupera su lugar.

**Final.** `otea run` sale con el código del propio comando (127: no se encontró, 126: no pudo arrancar). Si se lo detiene mientras tiene un turno, el comando tiene 10 segundos para terminar solo; después se terminan él y todo lo que inició. Un comando que ya está dentro de un turno arranca enseguida, sin un segundo turno (`--gpu` ahí necesita que el de afuera tenga la placa).

**PowerShell** quita el `--` de lo que le pasa a `otea.ps1`, así que el comando empieza en la primera palabra que no es una de las opciones de arriba:

```powershell
otea run --size large --label "All tests" npm test
```

**Las pruebas que ejecuta Otea.** En un proyecto donde Otea ejecuta las pruebas al entregar, también toman turno, y no se entrega nada mientras no haya lugar. Las pruebas que corren mientras Otea integra lo que aprobaste no toman turno: integrar nunca espera.

## Lo que no hace

- Limita solo lo que pasa por `otea run`. No detiene a nadie: lo que no pidió turno corre como siempre y se ve en el uso.
- No administra servicios que quedan en marcha, como contenedores de Docker o un servidor de desarrollo que dejas corriendo.
- El uso de la placa de video se lee en Windows para cualquier placa, y en Linux solo para placas NVIDIA, con `nvidia-smi`; en un Mac se ve «sin lectura». La regla de una tarea a la vez para la placa vale igual.
- La medición en Linux y macOS no se probó en un equipo real.

## Con los turnos apagados

No hay cola, ni medidor, ni medición, no se agrega nada a lo que leen los agentes y `otea run` solo ejecuta el comando. La guía en pantalla puede contarte una vez que el interruptor existe, cuando hay agentes trabajando en dos proyectos o más.
