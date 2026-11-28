import { micromark } from 'micromark';

/**
 * micromark's CommonMark reference HTML, rewritten by the deviations manifest-html/1 declares.
 * The corpus tests compare against this so expected HTML comes from an implementation other
 * than the compiler under test. Heading ids are not derivable here and are stripped from both
 * sides before comparing.
 *
 * Declared deviations:
 * 1. No line feed between block tags.
 * 2. Void elements have no trailing solidus, and a hard break keeps no following line feed.
 * 3. Images carry data-asset with the bare hash instead of src="asset:...".
 * 4. A code language is data-language="x" instead of class="language-x".
 * 5. Every line ending is LF.
 */
const BLOCK_OPEN = /\n(?=<(?:ul|ol|li|p|blockquote|pre|h[1-6]|hr)[ >])|\n(?=<\/(?:li|ul|ol|blockquote)>)/g;
const BLOCK_CLOSE = /(<\/(?:p|h[1-6]|li|ul|ol|blockquote|pre)>|<hr>|<(?:ul|ol(?: start="\d+")?|blockquote)>)\n/g;

export function referenceHtml(markdown: string): string {
  return micromark(markdown, { allowDangerousProtocol: true })
    .replace(/\r\n?/g, '\n')
    .replace(/<br \/>\n/g, '<br>')
    .replace(/<hr \/>/g, '<hr>')
    .replace(/<img src="asset:([^"]*)" alt="([^"]*)" \/>/g, '<img data-asset="$1" alt="$2">')
    .replace(/<code class="language-([^"]*)">/g, '<code data-language="$1">')
    .replace(BLOCK_CLOSE, '$1')
    .replace(BLOCK_OPEN, '');
}

export const withoutHeadingIds = (html: string) => html.replace(/<(h[1-6]) id="[^"]*">/g, '<$1>');
