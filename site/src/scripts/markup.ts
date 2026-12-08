// Markup the page's own data holds (the captured screens, the scene's words), turned into nodes without ever
// being handed to `innerHTML`: a DOMParser document runs no script, and what it parses is adopted as it is.
export function nodesOf(html: string): Node[] {
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html');
  return [...doc.body.childNodes].map((node) => document.adoptNode(node));
}

// What the page's own components wrote for their scripts (the scene's words and screens, the intro's lines): the build puts
// each in an inline script that sets `window.otea[key]`, so no script reads its data back out of the page's text.
export function pageData<T>(key: string): T {
  const all = (window as unknown as { otea?: Record<string, unknown> }).otea;
  return (all?.[key] ?? {}) as T;
}
