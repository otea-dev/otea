// What agents are told of the turns of the computer, only while the person's switch is on. It names
// no harness, and it promises nothing beyond what goes through `otea run`. The detail is in
// `otea run --help`. Pure and browser-safe.
import type { Lang } from './board/template-words.ts';

// What `otea next` adds when it gives work to do. The name is in the command: it is what lets
// `otea run` keep what the agent holds while it waits.
const NEXT = {
  en: (name: string) => [
    `Turns for this computer are on. Before something heavy (a full test run, a build, end-to-end tests, a render, a model, anything with the video card), run it as \`otea run --as ${name} [--size small|medium|large] [--gpu] --label "<what>" -- <command>\`.`,
    'It waits for room by itself and may take long: run it in the background where your environment tells you when it ends, else in the foreground; if it is cut short, run it again. Quick commands go as always.',
  ],
  es: (name: string) => [
    `Los turnos de esta computadora están activados. Antes de algo pesado (todas las pruebas, una compilación, pruebas de punta a punta, un render, un modelo, cualquier cosa que use la placa de video), ejecútalo así: \`otea run --as ${name} [--size small|medium|large] [--gpu] --label "<qué>" -- <comando>\`.`,
    'Espera solo a que haya lugar y puede tardar: ejecútalo en segundo plano si tu entorno te avisa cuando termina; si no, en primer plano; si se corta, ejecútalo de nuevo. Los comandos rápidos, como siempre.',
  ],
} as const;

export const nextTurnsLines = (lang: Lang, name: string): string => NEXT[lang](name).join('\n');

// What the assistant's rule about keeping the work running ends with.
export const ASSISTANT_TURNS = {
  en: ' Turns for this computer are on: your workers read how from `otea next`. Heavy work of your own (full tests, a build, a render, a model, the video card) goes through `otea run --label "<what>" -- <command>`, in the background where your environment tells you when it ends. This changes nothing about how many agents work.',
  es: ' Los turnos de esta computadora están activados: tus trabajadores leen cómo en `otea next`. El trabajo pesado que hagas tú (todas las pruebas, una compilación, un render, un modelo, la placa de video) va por `otea run --label "<qué>" -- <comando>`, en segundo plano si tu entorno te avisa cuando termina. Esto no cambia cuántos agentes trabajan.',
} as const;
