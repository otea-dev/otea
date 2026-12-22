<!-- otea-es source=c89449c5b4a7 sections=e5a2a4,d49ab6,4426a7,0e2ed8,0585c1,e1b9d9 -->
# Dictado

Hablas y Otea escribe las palabras donde estás escribiendo. El modelo de voz funciona en tu propio dispositivo: ahí se convierte el audio en texto, sin enviarse ni guardarse.

## Dónde está

Hay un micrófono junto a:

- la caja donde le escribes a tu asistente, en el escritorio y en el teléfono;
- en el teléfono, la nota rápida, la respuesta a la pregunta de un agente, la nota con la que devuelves un ítem y la nota para el agente que está trabajando.

El navegador da el micrófono solo a una página segura. Lo son el escritorio en tu equipo (`127.0.0.1`), la app de escritorio y un teléfono conectado [por Tailscale](phone.md) (HTTPS). Por la red de casa (HTTP sin cifrar) el teléfono no tiene botón de micrófono.

## La primera vez

Al tocar el micrófono, Otea dice qué se va a descargar y cuánto pesa, y pregunta. No se descarga nada antes de que digas que sí.

El modelo viene de su repositorio público en Hugging Face, en una versión fija. Cada parte se comprueba con su SHA-256 al llegar y se guarda en el navegador. Una descarga que se corta sigue donde quedó. Cuando ya está descargado, el siguiente toque escucha.

## Dictar

Toca el micrófono y habla. Las palabras aparecen mientras hablas:

- Las palabras **provisionales**, los últimos segundos oídos, van en cursiva con un subrayado punteado. Pueden cambiar.
- Las palabras **firmes**, después de una pausa, son texto normal.

**Listo** (o un segundo toque en el micrófono) pone las palabras donde estaba tu cursor, y puedes editarlas. **Cancelar** (o Esc) deja lo que habías escrito como estaba. Nada se envía hasta que lo envíes.

Si sales de la página, el micrófono se cierra y lo que se oyó queda escrito en la caja. Tras unos minutos sin uso, o medio minuto después de que la página deja de verse, el modelo se quita de la memoria.

## Los modelos

Elige uno en **Preferencias › Dictado**, que también dice qué hay en el dispositivo y lo borra.

| Modelo | Descarga | Qué esperar | Licencia |
| --- | --- | --- | --- |
| Parakeet v3 (el predeterminado) | 670 MB | Más preciso. Reconoce 25 idiomas por sí solo. Necesita más memoria: unos 2 GB en un navegador de escritorio mientras está cargado. | [CC-BY-4.0](https://creativecommons.org/licenses/by/4.0/), de NVIDIA |
| Whisper base (ligero) | 78 MB | Se descarga y funciona más rápido, con más errores. Escribe en el idioma de la interfaz (inglés o español). | [MIT](https://github.com/openai/whisper/blob/main/LICENSE), de OpenAI |

Un modelo que no responde se detiene solo, y también uno para el que el dispositivo no tiene memoria. Entonces Otea ofrece el ligero.

## Sin conexión

Un modelo descargado no necesita internet. En el teléfono, la app instalada también dicta con el equipo apagado; lo que escribes entonces se guarda como cualquier nota rápida (mira [el teléfono](phone.md)).
