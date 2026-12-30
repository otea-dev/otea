import { board } from './es/board.ts';
import { boardReview } from './es/board-review.ts';
import { boardStudio } from './es/board-studio.ts';
import { catalog } from './es/catalog.ts';
import { common } from './es/common.ts';
import { computer } from './es/computer.ts';
import { detail } from './es/detail.ts';
import { guide } from './es/guide.ts';
import { hablar } from './es/hablar.ts';
import { itemV2 } from './es/item-v2.ts';
import { landing } from './es/landing.ts';
import { link } from './es/link.ts';
import { live } from './es/live.ts';
import { phone } from './es/phone.ts';
import { projects } from './es/projects.ts';
import { reports } from './es/reports.ts';
import { rules } from './es/rules.ts';
import { shell } from './es/shell.ts';
import { studioEditor } from './es/studio-editor.ts';
import { studioHome } from './es/studio-home.ts';
import { studioPreview } from './es/studio-preview.ts';
import { surfaces } from './es/surfaces.ts';
import { toca } from './es/toca.ts';
import { topics } from './es/topics.ts';
import { voice } from './es/voice.ts';
import type { Catalog } from './i18n.ts';

// La interfaz en español: neutro, profesional, de tú. Las palabras de la interfaz son las del diseño
// (Otea next). Los nombres que define una plantilla (estados, campos, tipos) salen como los escribió,
// o con sus etiquetas en español si las trae; los identificadores (roles, módulos, comandos) no se
// traducen. Cada área vive en es/<área>.ts; este archivo solo las junta.
//
// Español neutro, también frente a modismos: ni «pulsa» ni «vale» ni «apunta» (de España), ni «armar»,
// «de a uno» ni «recién» (del Río de la Plata). Se dice «toca», «elige» o «presiona», «sirve»,
// «anota», «preparar», «uno por uno».
//
// Glosario
//   item              ítem (nunca «elemento»)
//   board             tablero
//   step / state      paso
//   steps             Pasos
//   list              Lista
//   table             Tabla
//   round             ronda
//   turn              turno
//   Your turn         Te toca
//   Assistant (view)  Asistente (la vista de la conversación; antes «Hablar», que ya no se dice;
//                     «en Asistente», «abre Asistente»; el agente de la sesión es «el asistente»)
//   Stuck             Atasco
//   Done              Hecho
//   Discarded         Descartado
//   send back         Devolver (solo lo que devuelve la persona)
//   hand over         entregar (los agentes «entregan», nunca «devolvió»)
//   approve           aprobar
//   handoff           traspaso
//   lease             reserva (vencida se dice «se acabó su tiempo» o «sin noticias»; nunca «venció»)
//   no word          «sin noticias» = sin palabra del agente pasado su tiempo (rojo, cuenta); «sin novedades» = calla
//                    pero su reserva sigue viva (calmo); «atascado» = el nombre de lo que cuenta, nunca «sin señales»
//   session          sesión abierta / cerrada / no se sabe: solo lo que Otea sabe, nunca que el agente trabaja
//   notice           «dijo que tardaría 45 min»: lo que el agente anunció de un paso largo, con sus palabras
//   evidence          evidencia
//   triage            Revisar uno por uno
//   land              integrar (la rama llega a la base)
//   merge main in     fusionar main (la fusión; nunca «unión», «juntar» ni «incorporar»)
//   conflict          conflicto (nunca «choque»)
//   child / parent    subítem / ítem principal
//   computer / phone  equipo / teléfono (nunca «máquina», «celular», «móvil»)
//   paste             pegar (solo para el texto copiado: «pega en ella», nunca «pégale»)
//   add               agregar (no «añadir»)
//   brief             encargo
//   template          plantilla
//   agent status      trabajando, escuchando, conectado, sin novedades, ausente (las del servidor; ninguna otra)
//   On the way        En camino
//   Closed            Cerrados
//   Questions for you Preguntas para ti
//   Reviews           Revisiones
//   Your own steps    Tus propios pasos
//   Expand / Reduce   Ampliar / Reducir
//   Undo              Deshacer
export const es: Catalog = {
  ...common,
  ...shell,
  ...toca,
  ...board,
  ...detail,
  ...surfaces,
  ...catalog,
  ...boardStudio,
  ...studioHome,
  ...studioEditor,
  ...studioPreview,
  ...phone,
  ...boardReview,
  ...hablar,
  ...landing,
  ...projects,
  ...topics,
  ...guide,
  ...voice,
  ...itemV2,
  ...link,
  ...live,
  ...computer,
  ...reports,
  ...rules,
};
