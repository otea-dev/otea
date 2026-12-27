// Whether words ask for a diagram, or name one: one small list in Spanish and English, read where an
// item's own words are (title, request, the person's notes) and where a picture's name or caption
// is. Only what surely means a drawing of boxes and arrows: «esquema» is left out (a database
// schema is one too), and so is any word inside code, a URL or a path.
const WORDS = [
  'diagrama',
  'diagramas',
  'flujograma',
  'flujogramas',
  'organigrama',
  'organigramas',
  'mapa mental',
  'mapas mentales',
  'mapa conceptual',
  'mapas conceptuales',
  'diagram',
  'diagrams',
  'flowchart',
  'flowcharts',
  'flow chart',
  'flow charts',
  'mind map',
  'mind maps',
  'mindmap',
  'mindmaps',
  'org chart',
  'org charts',
  'orgchart',
  'sequence diagram',
  'sequence diagrams',
];

// These also name a screen or a section of a document, so they ask for a drawing only as «make me
// a timeline»: a verb that draws and «a», never «add», «the» or a title.
const DRAWN_ONLY = '(?:timeline|linea\\s+de(?:l)?\\s+tiempo|cuadro\\s+comparativo)';

const either = (words: readonly string[]) =>
  words.map((word) => word.replaceAll(' ', '\\s+')).join('|');
const ENDS = '(?![\\p{L}\\p{N}_\\-]|\\.[\\p{L}\\p{N}])';
const ALTERNATIVES = either(WORDS);
const WORD = `(?:${ALTERNATIVES})${ENDS}`;
// Of something that shows or handles diagrams, not one to draw.
const PART = `(?![\\s_\\-]+(?:view|viewer|preview|editor|canvas|component|panel|page|file|library|reader|layout|zoom|parser|renderer|button|code|tool|feature|mode|support)(?!\\p{L}))`;
// A name of a file: its words are split by anything that is no letter.
const IN_NAME = new RegExp(`(?<!\\p{L})(?:${ALTERNATIVES})(?!\\p{L})${PART}`, 'u');
// A whole word of prose: nothing that joins an identifier or a file name on either side (a full stop
// that ends a sentence is no join).
const IN_PROSE = new RegExp(`(?<![\\p{L}\\p{N}_\\-.])${WORD}${PART}`, 'u');

const AN = '(?:(?:un|una|unos|unas|a|an|one|two|three|dos|tres|\\d+)\\s+)';
const ADJECTIVE =
  '(?:(?:pequeno|simple|rapido|breve|claro|sencillo|nuevo|quick|simple|small|short|clear|new)\\s+)';
// What may follow the word when it is asked for: nothing, punctuation, or what it is to be of.
// Anything else («el diagrama más grande», «a diagram view») speaks of one that is there.
const THEN =
  '(?:\\s+(?:simple|sencillo|claro|rapido|breve|corto)(?!\\p{L}))?' +
  '(?=\\s*(?:$|[,:()"»?]|(?:of|de|del|con|with|que|showing|para|for|sobre|about|how|como|explaining|explicando|mostrando|and|y|so|to|in|en|please|por)(?!\\p{L})))';
const VERB =
  '(?:haz|hace|hacer|hacen|hagan|haga|hagas|hagamos|hazme|haceme|arma|armar|armame|armen|arme|crea|crear|creame|cree|dibuja|dibujar|dibujame|dibuje|prepara|preparar|preparame|prepare|genera|generar|generame|genere|quiero|queremos|necesito|necesitamos|quisiera|me\\s+gustaria|manda|mandame|enviame|pasame|dame|agrega|agregar|agregame|entrega|entregar|disena|disenar|falta|make|draw|create|produce|sketch|add|include|send|give|show|want|need|would\\s+like|design)';
// What may stand before the verb: it opens the clause, or asks.
const LEAD =
  '(?:^\\s*|(?:por\\s+favor|please|y|and|then|luego|despues|ademas|also|can\\s+you|could\\s+you|you|i|we|podes|puedes|podrias|me|nos|hay\\s+que|hace|quiero\\s+que|necesito\\s+que|i\\s+want\\s+you\\s+to|i\\s+need\\s+you\\s+to)\\s+)';
const REQUEST = new RegExp(
  `${LEAD}${VERB}(?:\\s+(?:me|nos|us))?\\s+(?:${AN}|(?:el|the)\\s+)?${ADJECTIVE}?${WORD}${PART}${THEN}`,
  'u',
);
// «Explain it with a diagram», «explicalo en un diagrama».
const WITH_ONE = new RegExp(
  `(?:explica|explicame|explicalo|muestra|mostra|mostrame|explain|show|lay\\s+out)(?!\\p{L}).*?(?<!\\p{L})(?:con|en|with|as|in)\\s+${AN}${ADJECTIVE}?${WORD}${PART}${THEN}`,
  'u',
);
const A = '(?:un|una|a|an)\\s+';
const DRAW_VERB =
  '(?:haz|hazme|haceme|hace|arma|armar|armame|armen|arme|dibuja|dibujar|dibujame|dibuje|prepara|preparame|prepare|draw|sketch|make)';
const DRAWN = new RegExp(
  `(?:${LEAD}${DRAW_VERB}(?:\\s+(?:me|nos|us))?|(?:explica|explicame|explicalo|explain)(?!\\p{L}).*?(?<!\\p{L})(?:con|en|with|as|in))\\s+${A}${ADJECTIVE}?${DRAWN_ONLY}${ENDS}${PART}${THEN}`,
  'u',
);
// A title that is the thing itself: «A diagram of the sync», «Mapa conceptual de la materia».
const TITLED = new RegExp(`^\\s*${AN}?${ADJECTIVE}?${WORD}${PART}${THEN}`, 'u');
const FAULT =
  /(?<!\p{L})(?:is|are|isn't|esta|estan|broken|wrong|roto|rota|fails|falla|fix|arregla\p{L}*|corregi\p{L}*)(?!\p{L})/u;
const REFUSED = /(?<!\p{L})(?:no|sin|ni|nunca|don't|not|never|without)(?!\p{L})/u;

// Accents and case aside.
const plain = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

const prose = (text: string) =>
  text
    .replace(/```[\s\S]*?(?:```|$)/g, ' ')
    .replace(/`[^`\n]*`/g, ' ')
    .replace(/\b[a-z][a-z0-9+.-]*:\/\/\S+/gi, ' ')
    .replace(/[^\s"'«»()]*[\\/][^\s"'«»()]*/g, ' ');

// A clear request to make one. A missed one costs less than a wrong one: the net on attaching a
// picture still catches it.
export function asksForDiagram(texts: readonly string[]): boolean {
  return texts.some((text) => {
    const said = plain(prose(text)).replaceAll('’', "'");
    // A title with a «no» in it says what is wrong, or that none is wanted.
    if (TITLED.test(said) && !FAULT.test(said) && !REFUSED.test(said)) return true;
    return said.split(/[.;,!?\n¿¡]+(?=\s|$)/).some((clause) => {
      const at = (REQUEST.exec(clause) ?? WITH_ONE.exec(clause) ?? DRAWN.exec(clause))?.[0];
      if (at === undefined) return false;
      return !REFUSED.test(clause.slice(0, clause.indexOf(at) + at.length));
    });
  });
}

// A picture that says it is a diagram: by its file name (without its extension) or its caption.
export function namesDiagram(filename: string, caption?: string | null): boolean {
  const stem = filename.replace(/\.[^.]*$/, '').replace(/[_\-.]+/g, ' ');
  return IN_NAME.test(plain(stem)) || IN_PROSE.test(plain(prose(caption ?? '')));
}
