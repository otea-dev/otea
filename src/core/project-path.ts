// The address of a picture in what an agent writes, as the page and the command read it: one rule, so
// the advice the command gives is of what the page will draw.

export function decodeName(text: string): string {
  try {
    return decodeURIComponent(text.replace(/&amp;/g, '&'));
  } catch {
    return text;
  }
}

// A path inside the project: no scheme (nor a drive letter), not from a root, never up.
export function projectPath(address: string): string | undefined {
  const path = decodeName(address);
  if (path === '' || /^[a-z][a-z0-9+.-]*:/i.test(path) || /^[/\\#?]/.test(path)) return undefined;
  return path.split(/[/\\]/).includes('..') ? undefined : path;
}
