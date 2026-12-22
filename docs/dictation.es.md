<!-- otea-es source=0e7e90abf8b8 sections=63daf9,d49ab6,317df1,b14f19,e163d7,734348,302cd2,4e797f -->
# Dictado

Hablas y Otea escribe las palabras donde estás escribiendo. Tu equipo, el que ejecuta Otea, convierte el audio en texto: desde un teléfono emparejado el audio va a tu equipo y a ningún otro lado. Está en memoria solo mientras se convierte en texto: Otea no lo escribe, no lo anota en un registro ni lo envía a otro lado (tu sistema igual puede pasar memoria a disco por su cuenta, al usar el archivo de intercambio o al hibernar). Si lo prefieres, un dispositivo puede ejecutar el modelo él mismo (abajo).

## Dónde está

Hay un micrófono junto a:

- la caja donde le escribes a tu asistente, en el escritorio y en el teléfono;
- en el teléfono, la nota rápida, la respuesta a la pregunta de un agente, la nota con la que devuelves un ítem y la nota para el agente que está trabajando.

El navegador da el micrófono solo a una página segura. Lo son el escritorio en tu equipo (`127.0.0.1`), la app de escritorio y un teléfono conectado [por Tailscale](phone.md) (HTTPS). Por la red de casa (HTTP sin cifrar) el teléfono no tiene botón de micrófono.

## La primera vez

Al tocar el micrófono se abre junto a él una ventana pequeña (una hoja en el teléfono) con los modelos para elegir: el recomendado marcado, cada uno con una línea sobre él y su tamaño, y un botón que descarga el elegido. No se descarga nada antes de que digas que sí, desde el escritorio o desde el teléfono. Mientras descarga, un anillo alrededor del micrófono se va llenando, una segunda caja sobre la del mensaje dice cuánto lleva, y puedes seguir escribiendo. Cuando termina dice que está listo; no empieza a escuchar solo.

El modelo viene de su repositorio público en Hugging Face, en una versión fija. Cada parte se comprueba con su SHA-256 al llegar y se guarda en el directorio de Otea (`~/.otea/voice`), una sola copia para el escritorio y todos los teléfonos. Una descarga que se corta sigue donde quedó. Cuando ya está descargado, el siguiente toque escucha.

## Dictar

Toca el micrófono y habla. Las palabras se escriben directamente en la caja, donde está tu cursor (sobre lo que tenías seleccionado), mientras se oyen. Los últimos segundos, que todavía pueden cambiar, van subrayados con puntos; después de una pausa quedan firmes y el subrayado desaparece. Mientras tanto el micrófono toma tu color, y sobre la caja donde escribes, que no cambia, se alza una segunda caja que dice que está escuchando, desde hace cuánto, con un botón para parar. Toca el micrófono, o ese botón, para terminar. Esc también termina, y conserva las palabras.

Puedes seguir escribiendo, mover el cursor, borrar y pegar en cualquier lugar mientras escucha: nada de lo que hagas se deshace ni se sobrescribe, y las palabras que llegan siguen donde iba el dictado. Si tocas las palabras subrayadas pasan a ser tuyas: no se vuelven a cambiar.

**Enviar** (o Enter) mientras escucha termina la escucha y espera como mucho unos segundos las últimas palabras, diciéndolo en el botón. La conversación entonces envía lo que ves; las palabras que llegan después de esa espera quedan en su caja, sin enviar. Una caja que se cierra al enviar (una nota, una respuesta, una captura) no envía mientras falten palabras: queda abierta, Otea dice que todavía se están escribiendo, y vuelves a enviar cuando aparezcan. Una caja que cerraste y volviste a abrir es la misma caja: tampoco pasa por encima de sus palabras. Si las últimas palabras no se pueden escribir (el dictado falla mientras espera, o tu equipo no responde cuando termina la espera), no se envía nada desde ninguna caja: queda como está y Otea dice por qué. Si cancelas mientras espera, no se envía nada; tampoco si sales de la caja, y Otea lo dice. Nada se envía hasta que lo envíes.

En un equipo, Ctrl+Z (Cmd+Z) deshace el dictado frase por frase, como deshace lo que tecleas. Si escribiste justo después de una frase, tus palabras se deshacen con ella. Una caja que dejaste para escribir en otro lado mientras escuchaba no se puede deshacer.

## Si se corta la conexión

La página guarda en memoria el audio que todavía no quedó escrito en firme, y lo vuelve a mandar cuando el equipo responde. Un equipo que se reinició a mitad de camino recibe ese audio otra vez. Si no se puede llegar al equipo durante unos 20 segundos, el dictado termina y lo dice. Las palabras oídas hasta ahí quedan en la caja, también las provisionales, y la página conserva el audio que no quedó escrito en firme. **Reintentar**, o el micrófono, se lo da al equipo cuando responde, y sus palabras ocupan el lugar de las provisionales. Un envío que esperaba esas palabras no sale sin ellas. El audio se conserva igual cuando el equipo está atendiendo otros dictados, o cuando otra ventana del dispositivo tomó este: son cosas que un intento posterior puede superar. Está solo en la memoria de la página, diez minutos como mucho (pasado eso se suelta lo más viejo, y Otea dice que solo queda lo último): cerrar o recargar la página lo descarta, y las palabras ya escritas quedan. Con el equipo fuera de alcance el dictado no empieza, como tampoco se pueden enviar mensajes.

Cerrar la caja, salir de su vista o abrir otro tema no descarta ese audio: Otea entonces dice que lo último aún no está escrito, con **Reintentar** y **Descartar**, y lo que un intento escribe espera a su caja. **Descartar**, cerrar el aviso del dictado o cancelar la caja lo suelta. También elegir otro modelo u otro lugar donde ejecutarlo, o quitar el modelo, y Otea lo dice. Mientras el audio está guardado, una caja que se cierra al enviar no envía: reintenta, o cierra o descarta el aviso para enviar sin esas palabras. La conversación envía lo que ves, y un intento escribe entonces solo lo que vino después.

Cuando al equipo le falta memoria para el modelo, o el modelo deja de responder o falla, volver a intentarlo terminaría igual: el dictado termina y lo dice, las palabras oídas hasta ahí quedan en la caja, el audio que no quedó escrito se descarta y Otea dice que puede que parte de lo último que dijiste no haya quedado escrito. Si estaba en uso el modelo grande, Otea ofrece entonces el ligero. Un modelo que aparece dañado o que falta también hace que ese audio se descarte.

El equipo da por terminado un dictado del que no llega nada en 15 segundos (un teléfono que se durmió o se cerró) y tira su audio. Tocar el micrófono en otra ventana del mismo dispositivo toma el dictado: la primera termina, conserva lo que había oído y dice que el dictado sigue en la otra.

## Si algo te saca de ahí

Desde el toque hasta que el micrófono está abierto, la caja de arriba dice que se está preparando. Si entonces cierras o dejas la caja, abres otro tema, cambias de app o vuelves a tocar, el micrófono no llega a abrirse.

Cuando ya está escuchando, Otea escucha solo mientras esa caja está en pantalla. Que se vaya de la vista al desplazarte no lo termina: mientras tanto queda un botón **Parar** en pantalla. Cuando la caja se va, por cualquier otra razón, el micrófono se cierra, y lo que se había oído queda con esa caja:

- Si cambias de app o de pestaña, o bloqueas el teléfono, queda escrito en la caja en el momento.
- Si abres otro tema u otra vista, o cierras el panel donde está la caja, está ahí cuando vuelves a abrir esa caja: en el tema donde empezaste, nunca en otro. Un tema unido a otro se lo lleva.
- Mientras la caja no está, Otea muestra **Lo que dictaste**, con **Copiar** y **Descartar**. Así no se pierde nada cuando una caja no vuelve (una pregunta ya respondida, un ítem que avanzó).
- Si el micrófono se desconecta, se bloquea o lo toma otra app, el dictado termina, lo dice y escribe lo que había oído.

Cerrar o recargar la página mientras escucha pierde lo que todavía no se había escrito.

## Los modelos

Elige uno en **Preferencias › Dictado**, que también dice qué tiene tu equipo. Un modelo del equipo se borra en el equipo: un teléfono emparejado puede pedir la descarga, no borrarlo.

| Modelo | Descarga | Qué esperar | Licencia |
| --- | --- | --- | --- |
| Parakeet v3 (el predeterminado) | 670 MB | Más preciso. Reconoce 25 idiomas por sí solo. Necesita unos 2 GB de memoria en tu equipo mientras está cargado. | [CC-BY-4.0](https://creativecommons.org/licenses/by/4.0/), de NVIDIA |
| Whisper base (ligero) | 78 MB | Se descarga y se carga más rápido, con unos 0,5 GB de memoria y más errores. Escribe en el idioma de la interfaz (inglés o español). | [MIT](https://github.com/openai/whisper/blob/main/LICENSE), de OpenAI |

En tu equipo el modelo funciona en la CPU, en un proceso aparte de prioridad baja, con la mitad de sus núcleos (ocho como máximo). Unos minutos después del último dictado el proceso termina y devuelve la memoria. El equipo atiende un dictado por dispositivo y dos a la vez, con un modelo en memoria: mientras un dispositivo dicta, el segundo usa ese modelo, haya elegido el que haya elegido. Un modelo que no responde se detiene solo, y también uno para el que no hay memoria. Entonces Otea ofrece el ligero. El modelo también se comprueba cada vez que se carga: una parte dañada se descarta y solo esa parte se descarga de nuevo. Un procesador muy antiguo, sin las instrucciones vectoriales de WebAssembly (SIMD), no puede ejecutar los modelos: Otea lo dice antes de descargar nada.

## En el dispositivo

**Preferencias › Dictado › Este dispositivo** ejecuta el modelo en el navegador de ese dispositivo: descarga ahí su propia copia, el audio no sale del dispositivo y no necesita el equipo. En un teléfono no es la mejor opción: Parakeet muchas veces no cabe en su memoria o va más lento que el habla, y Whisper se equivoca en más palabras.

Un modelo descargado en un dispositivo no necesita internet. En el teléfono, la app instalada que dicta en el dispositivo también dicta con el equipo apagado; lo que escribes entonces se guarda como cualquier nota rápida (mira [el teléfono](phone.md)).
