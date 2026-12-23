// The guide as a page: only what the guide is written with (headings, paragraphs, lists, code blocks
// and code in a line). Anything else is shown as the text it is.

export const escaped = (text) =>
  text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

const inline = (text) => escaped(text).replace(/`([^`]+)`/g, '<code>$1</code>');

export function render(markdown) {
  const html = [];
  const headings = [];
  let title = '';
  let list = false;
  let code;
  const shut = () => {
    if (list) html.push('</ul>');
    list = false;
  };
  for (const line of markdown.replace(/\r\n?/g, '\n').split('\n')) {
    if (code) {
      if (line.startsWith('```')) {
        html.push(`<pre tabindex="0"><code>${escaped(code.join('\n'))}</code></pre>`);
        code = undefined;
      } else code.push(line);
      continue;
    }
    if (line.startsWith('```')) {
      shut();
      code = [];
    } else if (line.startsWith('# ')) title = line.slice(2);
    else if (line.startsWith('## ')) {
      shut();
      const id = `s${headings.length + 1}`;
      headings.push({ id, text: line.slice(3) });
      html.push(`<h2 id="${id}">${inline(line.slice(3))}</h2>`);
    } else if (line.startsWith('- ')) {
      if (!list) html.push('<ul>');
      list = true;
      html.push(`<li>${inline(line.slice(2))}</li>`);
    } else if (line.trim()) {
      shut();
      html.push(`<p>${inline(line)}</p>`);
    } else shut();
  }
  shut();
  return { title, headings, body: html.join('\n') };
}
