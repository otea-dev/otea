// The words of the privacy and contact page, in both languages. Every line is checked against what the built site does
// (Truth first): it is static files on Cloudflare; it sets no cookies (the Cloudflare Web Analytics beacon included), loads
// no tracker, font, image or script from another origin except that beacon (src/analytics.ts, production builds only), and
// has no form; the only things it keeps in the browser are the light/dark choice (localStorage, key
// starlight-theme), the playground's drawing and that it was opened (localStorage, diagrams/playground/app) and,
// in sessionStorage, the docs' sidebar state and scroll (Starlight's sl-sidebar-state, sl-sidebar-scroll); none is
// sent anywhere. Its links go out to GitHub, npm and the sites
// the docs name. If the site ever gains another analytics, a form or another third-party request, this page changes in the same commit.
import type { Lang } from './i18n';

export const contactEmail = 'a.federicodaniel@gmail.com';

export const paths: Record<Lang, string> = { es: '/privacidad/', en: '/en/privacy/' };

type Section = { title: string; body: string[] };

export type Privacy = {
  title: string;
  description: string;
  lede: string;
  sections: Section[];
  emailLabel: string;
};

export const privacy: Record<Lang, Privacy> = {
  es: {
    title: 'Privacidad y contacto · Otea',
    description:
      'Qué recoge este sitio (un conteo de visitas de Cloudflare Web Analytics, más lo que Cloudflare registra al servirlo) y cómo escribirme.',
    lede: 'Este sitio es una página estática: presenta Otea y su documentación.',
    sections: [
      {
        title: 'Qué recoge',
        body: [
          'No usa cookies, ni formularios, ni publicidad, ni rastreadores que te sigan entre sitios. Cuenta las visitas con Cloudflare Web Analytics: un pequeño script de Cloudflare (static.cloudflareinsights.com) informa de cada página que abres, del sitio del que vienes, de tu navegador, dispositivo y país, y de lo rápido que cargó. Cloudflare afirma que este servicio no sigue a cada visitante entre sitios. Aparte de ese script, no carga scripts, tipografías ni imágenes de otros sitios: todo sale de este mismo dominio.',
          'Solo guarda en tu navegador, y nada de eso sale de él: si prefieres el tema claro o el oscuro; en Diagramas, el dibujo que estás haciendo y que ya abriste la página (en el almacenamiento local); y, mientras la pestaña sigue abierta, cómo dejaste el menú lateral de la documentación (en el almacenamiento de sesión), para devolverte ahí si recargas.',
        ],
      },
      {
        title: 'Quién lo sirve',
        body: [
          'El sitio está alojado en Cloudflare. Como proveedor de infraestructura, Cloudflare procesa los registros de las peticiones (por ejemplo, tu dirección IP y el navegador) para servir y proteger el sitio. Yo no los uso para nada más.',
        ],
      },
      {
        title: 'A dónde llevan los enlaces',
        body: [
          'Los enlaces salen a GitHub, a npm y a las páginas que nombra la documentación. Esos sitios tienen sus propias políticas.',
          'Otea, la aplicación, es local: sus tableros y su historial quedan en tu computadora y no necesita ninguna cuenta. Lo que sale de ella está en la documentación de seguridad.',
        ],
      },
      {
        title: 'Contacto',
        body: [
          'Para una duda, un problema o un aviso de seguridad, escríbeme a este correo. Respondo en español o en inglés.',
        ],
      },
    ],
    emailLabel: 'Correo',
  },
  en: {
    title: 'Privacy and contact · Otea',
    description:
      'What this site collects (a visit count from Cloudflare Web Analytics, plus what Cloudflare logs when it serves it) and how to reach me.',
    lede: 'This site is a static page: it introduces Otea and its documentation.',
    sections: [
      {
        title: 'What it collects',
        body: [
          'It uses no cookies, no forms, no ads and no trackers that follow you between sites. It counts visits with Cloudflare Web Analytics: a small script from Cloudflare (static.cloudflareinsights.com) reports each page you open, the site you came from, your browser, device and country, and how fast the page loaded. Cloudflare says this service does not track individual visitors across sites. Apart from that script, it loads no scripts, fonts or images from other sites: everything comes from this same domain.',
          'It keeps only this in your browser, and none of it leaves it: whether you prefer the light or the dark theme; on Diagrams, the drawing you are making and that you have opened the page (in local storage); and, while the tab stays open, how you left the docs’ side menu (in session storage), to put you back there if you reload.',
        ],
      },
      {
        title: 'Who serves it',
        body: [
          'The site is hosted on Cloudflare. As the infrastructure provider, Cloudflare processes request logs (for example, your IP address and browser) to serve and protect the site. I use them for nothing else.',
        ],
      },
      {
        title: 'Where the links go',
        body: [
          'Links go out to GitHub, npm and the pages the documentation names. Those sites have their own policies.',
          'Otea, the app, is local: its boards and history stay on your computer and it needs no account. What leaves it is described in the security docs.',
        ],
      },
      {
        title: 'Contact',
        body: [
          'For a question, a problem or a security report, write to this address. I answer in Spanish or English.',
        ],
      },
    ],
    emailLabel: 'Email',
  },
};
