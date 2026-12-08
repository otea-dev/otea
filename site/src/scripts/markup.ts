// Markup the page's own data holds (the captured screens, the scene's words), turned into nodes without ever
// being handed to `innerHTML`: a DOMParser document runs no script, and what it parses is adopted as it is.
export function nodesOf(html: string): Node[] {
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html');
  return [...doc.body.childNodes].map((node) => document.adoptNode(node));
}

// A path or a URL of this site, or nothing: a frame or a picture is never pointed anywhere else.
export function ownUrl(url: string): string {
  try {
    const parsed = new URL(url, location.href);
    return parsed.origin === location.origin ? parsed.pathname + parsed.search : '';
  } catch {
    return '';
  }
}
