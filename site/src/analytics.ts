// Cloudflare Web Analytics, the same one as every lartweib.com subdomain: one site per zone, and the beacon accepts any host
// that ends with the zone's name, so visits are told apart by the host of the page (`requestHost`), not by a token per site.
// The token is public: it is in every page that carries the beacon. Only a production build carries it (`astro dev` does
// not), and only the pages people read: the landing, the privacy page and the docs, never the demo frames (/scene/...) that
// the landing embeds, which would count each visit twice. It is a plain external script, so the CSP names its origin
// (public/_headers): static.cloudflareinsights.com in script-src and cloudflareinsights.com in connect-src.
export const beacon = {
  src: 'https://static.cloudflareinsights.com/beacon.min.js',
  data: JSON.stringify({ token: '30b6dce34dbf485391e3b0b13cdfcf10' }),
};
