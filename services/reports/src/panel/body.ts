// Reads back the issue bodyOf() wrote. The person's words stand inside fences longer than any run
// of backticks in them, so a line of theirs that looks like a heading or a picture is told apart.
// An issue whose body was rewritten by hand gives back the whole of it as its text.

export interface Written {
  text: string;
  errors: string;
  pictures: { path: string; marks: string }[];
  // The rows of the table, by their label.
  table: Record<string, string>;
}

// The only paths the service writes a picture to.
export const PICTURE_PATH =
  /^pictures\/\d{4}\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}-[1-3]\.(png|jpg|webp)$/;

export function readBody(body: string): Written {
  const written: Written = { text: '', errors: '', pictures: [], table: {} };
  let fence = '';
  let block: string[] = [];
  let under: 'text' | 'errors' | 'marks' | undefined;
  let found = false;
  for (const line of body.replaceAll('\r\n', '\n').split('\n')) {
    if (fence) {
      if (line !== fence) {
        block.push(line);
        continue;
      }
      const all = block.join('\n');
      const picture = written.pictures.at(-1);
      if (under === 'text') {
        written.text = all;
        found = true;
      } else if (under === 'errors') written.errors = all;
      else if (under === 'marks' && picture) picture.marks = all;
      fence = '';
      block = [];
      under = undefined;
      continue;
    }
    const opening = /^(`{3,})text$/.exec(line)?.[1];
    if (opening) {
      fence = opening;
      continue;
    }
    if (line === '## Lo que escribió') under = 'text';
    else if (line === '### Últimos errores') under = 'errors';
    const address = /^!\[Imagen \d+: toca para verla\]\((\S+)\?raw=true\)$/.exec(line)?.[1];
    const path = address?.slice(address.indexOf('/pictures/') + 1);
    if (path && PICTURE_PATH.test(path)) {
      written.pictures.push({ path, marks: '' });
      under = 'marks';
    }
    const row = /^\| ([^|]+) \| (.*) \|$/.exec(line);
    if (row && !found) {
      const [, label = '', value = ''] = row;
      written.table[label] = value.replace(/^(`+) ?(.*?) ?\1$/, '$2');
    }
  }
  return found ? written : { ...written, text: body };
}
