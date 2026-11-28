export type Representation = 'html' | 'markdown';

const MEDIA_TYPES: Record<Representation, string> = { html: 'text/html', markdown: 'text/markdown' };

interface Range {
  type: string;
  subtype: string;
  q: number;
}

function parseAccept(header: string): Range[] {
  return header.split(',').flatMap((part) => {
    const [range = '', ...params] = part.trim().toLowerCase().split(';');
    const [type, subtype] = range.trim().split('/');
    if (!type || !subtype) return [];
    const qParam = params.map((p) => p.trim()).find((p) => p.startsWith('q='));
    const q = qParam === undefined ? 1 : Number(qParam.slice(2));
    return Number.isFinite(q) ? [{ type, subtype, q: Math.min(Math.max(q, 0), 1) }] : [];
  });
}

/** The q-value the header gives a media type, and how specific the matching range is (2 exact, 0 `*\/*`). */
function score(ranges: Range[], mediaType: string): { q: number; specificity: number } {
  const [type, subtype] = mediaType.split('/');
  let best = { q: 0, specificity: -1 };
  for (const range of ranges) {
    const specificity =
      range.type === type && range.subtype === subtype ? 2 : range.type === type && range.subtype === '*' ? 1 : range.type === '*' && range.subtype === '*' ? 0 : -1;
    if (specificity > best.specificity) best = { q: range.q, specificity };
  }
  return best;
}

/**
 * Markdown only when the request prefers it: a higher q-value than HTML, or the same q-value from
 * a more specific range (`text/markdown, *\/*`). Everything else, a missing header included, gets HTML.
 */
export function representationFor(accept: string | null): Representation {
  if (!accept) return 'html';
  const ranges = parseAccept(accept);
  const markdown = score(ranges, MEDIA_TYPES.markdown);
  const html = score(ranges, MEDIA_TYPES.html);
  if (markdown.q === 0) return 'html';
  if (markdown.q > html.q) return 'markdown';
  return markdown.q === html.q && markdown.specificity > html.specificity ? 'markdown' : 'html';
}
