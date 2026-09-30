// Reading a web page's HTML without a DOM: its start tags and their
// attributes, entities decoded. Shared by the website check (the files a page
// uses, worker/src/website.js) and the page check (worker/src/site-audit.js).
// A small scanner rather than the Workers HTMLRewriter, so the same code runs
// in the smoke test under Node.
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
export const decodeEntities = (s) => String(s).replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
  if (e[0] === '#') {
    const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m;
  }
  return ENTITIES[e.toLowerCase()] ?? m;
});

const TAG_RE = /<([a-zA-Z][a-zA-Z0-9:-]*)((?:\s+[^\s=>/]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>"']+))?)*)\s*\/?>/g;
const ATTR_RE = /([^\s=>/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>"']+)))?/g;

/** Every start tag in the page, with its attributes (names in lower case). */
export function tagsOf(html) {
  // Comments, scripts and styles hold no tags of the page's own.
  const text = String(html).replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style|template)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '');
  const tags = [];
  for (const m of text.matchAll(TAG_RE)) {
    const attrs = {};
    for (const a of (m[2] || '').matchAll(ATTR_RE)) attrs[a[1].toLowerCase()] = decodeEntities(a[2] ?? a[3] ?? a[4] ?? '');
    tags.push({ name: m[1].toLowerCase(), attrs });
  }
  return tags;
}
