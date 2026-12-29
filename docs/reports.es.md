<!-- otea-es source=d51ae30a55f0 sections=6a987d,124686,948466,8a0403,a719fe,c12462,28abeb,37d553,04b43e -->
# Enviar comentarios

Las personas que el autor de Otea invitó pueden enviar desde dentro de Otea lo que falla o lo que les gustaría, con una imagen que marcan. Cada comentario llega a un repositorio privado que solo lee el autor. Sin invitación no hay botón y no se envía nada.

## Quién tiene el botón

**Enviar comentario** está en el menú lateral del escritorio, encima de Preferencias, y en un teléfono emparejado es una fila de la hoja **Panel**. Una página que no se pudo dibujar también lo ofrece. Aparece solo mientras este equipo tiene una invitación que funciona, y solo en un Otea que tiene un servicio al que enviar.

## Cómo aceptar una invitación

El autor te da un código. En tu equipo, abre **Preferencias**, busca **Invitación**, presiona **Tengo una invitación**, pega el código y presiona **Aceptar**. Los guiones, los espacios y las minúsculas no importan. Otea le pregunta al servicio si el código funciona antes de guardarlo, y luego dice para quién es.

Solo el escritorio con sesión iniciada de tu equipo guarda o quita una invitación: un teléfono emparejado, un comando o una herramienta de un agente no pueden. La invitación se guarda para este equipo, así que sigue después de una actualización y un teléfono emparejado también tiene el botón.

## La imagen

Un comentario puede llevar hasta tres imágenes, o ninguna.

- **En la app de escritorio**, al presionar el botón primero se toma una imagen de la ventana de Otea, nunca de tu pantalla ni de otros programas.
- **En un navegador**, **Capturar la pantalla** te pide compartir una pestaña del navegador, toma una sola imagen de ella y deja de compartir. Mientras tanto se oculta la ventana del comentario de Otea. Una pantalla completa u otra ventana no se toman.
- **En cualquier caso**, puedes elegir una imagen tuya. En un equipo también puedes arrastrarla o pegarla. Un teléfono no captura: adjunta una imagen.

**Marcar o tapar** abre la imagen. Una marca señala algo, con una nota; hasta 20 en cada imagen. Tapar pinta encima de lo que no quieres que se vea: queda pintado en la imagen que sale, así que lo de abajo no se envía. Cada imagen se dibuja de nuevo antes de salir, lo que quita los datos de la cámara y el lugar donde se tomó, y se achica si hace falta. **Usar otra imagen** reemplaza la que tienes.

## Qué se envía

Antes de **Enviar**, la ventana muestra **Esto es lo que se envía**, y solo se envía lo que está ahí:

- qué es: un error, una sugerencia, una duda (algo que no te queda claro) o un comentario;
- tu mensaje;
- tus imágenes, tal como van a salir, y las notas de tus marcas como texto;
- el nombre para el que es tu invitación;
- desde dónde lo envías: la app de escritorio, un navegador o un teléfono, y el nombre de su sistema (Windows, Mac, Linux, Android, iPhone o iPad). Si Otea no puede saber el sistema, una lista te deja decirlo, o dejarlo sin indicar;
- solo para un error, los datos internos, que puedes desmarcar.

| Dato interno | Qué es |
| --- | --- |
| Versión | la versión de Otea |
| Sistema | el sistema del equipo y su número de versión, y desde un teléfono si es Android o iOS |
| Ventana | app de escritorio, navegador o teléfono, y el tamaño de la ventana |
| Pantalla | el nombre de la vista en la que estabas, y si había un ítem abierto, nunca cuál |
| Errores | los últimos errores de Otea, 10 como máximo, como los guarda su [registro de errores](security.md#dónde-viven-los-datos) |

Lo envía el servidor de Otea de tu equipo a un servicio pequeño del autor, que crea un issue en un repositorio privado de GitHub. Ese servicio ve tu dirección IP y tu código. Mira [Qué sale del equipo](security.md#qué-sale-del-equipo).

## Qué no se envía nunca

Los datos internos no llevan el título ni el texto de un ítem, ninguna conversación, ningún archivo, código, carpeta ni nombre de usuario. No se lee ni se agrega nada más.

Lo que escribes y lo que muestran tus imágenes es otra cosa: una captura de Otea muestra los títulos y las palabras que estaban en pantalla. Míralo y tapa lo que no quieras enviar.

El texto y las imágenes que llegan al repositorio quedan en su historial, aunque luego se borre el issue. Pídele al autor si necesitas que quite algo.

## Si no se puede enviar

Otea lo dice y guarda lo que escribiste. Sin conexión, o si el servicio lo rechaza o falla, el comentario queda en tu equipo y presionas **Enviar** de nuevo cuando quieras: después no se envía nada solo. Enviar el mismo comentario otra vez no crea un segundo. Cuando vuelves a presionar el botón, Otea dice que tienes un comentario sin enviar, con **Seguir con él** y **Descartarlo**.

El comentario guardado necesita un mensaje: las imágenes sin palabras quedan solo mientras la página está abierta. El servicio recibe una cantidad limitada de reportes al día por invitación y dice cuándo volver a probar. Si un teléfono no llega a tu equipo, lo que escribiste queda en esa página.

## Mis reportes y el aviso

Cuando ya enviaste algo, la ventana ofrece **Mis reportes**: tus propios reportes, cada uno con su primera línea y cómo va: **Recibido**, **En curso** (con la versión para la que está previsto, si ya la tiene), **Listo** (con la versión, cuando se sabe) o **No se hará**. Si el autor te escribió una respuesta, como por qué algo no se hará, aparece debajo. Si no se pueden leer, Otea muestra cómo estaban la última vez y dice cuándo.

Cuando la versión que usas trae algo que reportaste, Otea dice **Esta versión incluye algo que reportaste** en Te toca y en la vista del asistente (después de una actualización, como aviso en otro lugar). Se dice una vez por versión, y solo de reportes cerrados como hechos en esa versión o en una anterior. No suma en ningún contador ni insignia.

Para saberlo, el servidor de tu Otea lee tu lista del servicio: cuando abres la ventana, la primera vez que corre una versión, y después como mucho cada pocas horas. Nunca lo hace sin una invitación, ni en CI.

## Cómo quitar la invitación

En **Preferencias > Invitación**, presiona **Quitar**. El código, tu lista de reportes y un comentario que no hayas enviado se borran de este equipo, y el botón desaparece. Lo que ya enviaste queda donde se envió.

Si el autor revoca un código, Otea dice que tu invitación ya no funciona y el botón desaparece hasta que guardes uno nuevo. Un comentario que no enviaste se guarda para una invitación nueva con el mismo nombre; una con otro nombre lo borra.
